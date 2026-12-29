import * as XLSX from 'xlsx'
import type { ValidationShiftNumber, ValidationTrxRow } from './api'

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000
const WHOLE_WORD_RE = /(^|[^a-z])re([^a-z]|$)/i

const TAGCOLS: Record<ValidationShiftNumber, [number, number, number]> = {
  1: [0, 1, 2],
  2: [6, 7, 8],
  3: [11, 12, 13],
}

const HARI_OFF: Record<string, number> = {
  SABTU: 0,
  JUMAT: 1,
  KAMIS: 2,
  RABU: 3,
  SELASA: 4,
  SENIN: 5,
  MINGGU: 6,
}

const SHIFT_OF: Record<string, 1 | 3> = {
  PAGI: 1,
  MALAM: 3,
}

const TALLY_COLS: Array<{ pi: number; qi: number; ki: number; label: 'Kiri' | 'Kanan' }> = [
  { pi: 3, qi: 7, ki: 8, label: 'Kiri' },
  { pi: 13, qi: 17, ki: 18, label: 'Kanan' },
]

// ─── Shared Helpers ──────────────────────────────────────────────────────────

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatNumberId(n: number): string {
  return Number(n).toLocaleString('id-ID')
}

export function normPart(v: unknown): string {
  return String(v == null ? '' : v).trim().toUpperCase()
}

/** Strips trailing 4-digit MD suffix from transaction part numbers (e.g. "HLW03-JA11 0112" -> "HLW03-JA11"). */
export function normPartTrx(v: unknown): string {
  return normPart(v).replace(/\s+\d{4}$/, '').trim()
}

export function extractMdSuffix(v: unknown): string {
  const m = normPart(v).match(/\s+(\d{4})$/)
  return m ? m[1] : ''
}

export function toQty(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (v == null) return null
  const s = String(v).trim()
  if (!s) return null
  const n = Number(s.replace(/[,\s]/g, ''))
  return Number.isFinite(n) ? n : null
}

function parseYmdUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function toIsoDateUtc(date: Date): string {
  return (
    date.getUTCFullYear() +
    '-' +
    pad2(date.getUTCMonth() + 1) +
    '-' +
    pad2(date.getUTCDate())
  )
}

export function shiftDateMinusOne(dateStr: string): string {
  const d = parseYmdUtc(dateStr)
  d.setUTCDate(d.getUTCDate() - 1)
  return toIsoDateUtc(d)
}

export function formatDdMm(dateStr: string): string {
  const [, m, d] = dateStr.split('-')
  return `${d}${m}`
}

export function formatDateIdShort(dateStr: string): string {
  const [y, m, d] = dateStr.split('-')
  return `${d}-${m}-${y}`
}

export function formatWibTime(isoOrMs: string | number): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : new Date(isoOrMs).getTime()
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms + WIB_OFFSET_MS)
  return (
    d.getUTCFullYear() +
    '-' +
    pad2(d.getUTCMonth() + 1) +
    '-' +
    pad2(d.getUTCDate()) +
    ' ' +
    pad2(d.getUTCHours()) +
    ':' +
    pad2(d.getUTCMinutes()) +
    ':' +
    pad2(d.getUTCSeconds())
  )
}

export function getCurrentOperationalContext(now: Date = new Date()): {
  date: string
  shift: ValidationShiftNumber
} {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS)
  const h = wib.getUTCHours()
  const shift: ValidationShiftNumber = h >= 7 && h < 15 ? 1 : h >= 15 && h < 23 ? 2 : 3
  if (h < 7) {
    wib.setUTCDate(wib.getUTCDate() - 1)
  }
  return {
    date: toIsoDateUtc(wib),
    shift,
  }
}

export function getWeekEndingSaturday(dateStr: string, shift: ValidationShiftNumber): string {
  const d = parseYmdUtc(dateStr)
  const w = d.getUTCDay()
  const add = w === 0 ? (shift >= 2 ? 6 : -1) : 6 - w
  d.setUTCDate(d.getUTCDate() + add)
  return toIsoDateUtc(d)
}

export function formatWibHourMinute(iso: string): string {
  const ms = new Date(iso).getTime()
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms + WIB_OFFSET_MS)
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

export function niceTop(max: number): { step: number; top: number } {
  if (max <= 0) return { step: 1, top: 4 }
  const raw = max / 4
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const m = raw / p
  const step = Math.max(1, (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p)
  return { step, top: step * Math.ceil(max / step) }
}

const isNumSheet = (n: string) => /^\s*\d+\s*$/.test(n)
const isMC = (k: string) => /^MC(?![A-Z0-9])/i.test(k)

// ─── Excel Parsers ───────────────────────────────────────────────────────────

export interface ParsedTabIn {
  set: Set<string>
  count: number
}

export function parseTabInWorkbook(buffer: ArrayBuffer): ParsedTabIn {
  const wb = XLSX.read(buffer, { type: 'array' })
  let nm = wb.SheetNames.find((n) => n.trim().toLowerCase() === 'tab_in')
  if (!nm && wb.SheetNames.length === 1) nm = wb.SheetNames[0]
  if (!nm) {
    throw new Error(
      `Sheet "TAB_IN" tidak ada di file (sheet yang ada: ${wb.SheetNames.join(', ')})`
    )
  }
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nm], {
    header: 1,
    raw: true,
    defval: null,
  })
  const col = aoa.map((r) => r[0])
  if (col.length && /^part$/i.test(String(col[0] == null ? '' : col[0]).trim())) {
    col.shift()
  }
  const set = new Set<string>()
  for (const p of col) {
    const v = normPart(p)
    if (v) set.add(v)
  }
  if (!set.size) {
    throw new Error('Kolom A sheet "TAB_IN" kosong')
  }
  return { set, count: set.size }
}

export interface ParsedTagWorkbook {
  wb: XLSX.WorkBook
  sheetNames: string[]
}

export function parseTagWorkbook(buffer: ArrayBuffer): ParsedTagWorkbook {
  const wb = XLSX.read(buffer, { type: 'array' })
  const sheetNames = wb.SheetNames.filter(isNumSheet)
  if (!sheetNames.length) {
    throw new Error(
      `Tidak ada sheet yang namanya angka saja. Sheet ada: ${wb.SheetNames.join(', ')}`
    )
  }
  return { wb, sheetNames }
}

export interface TagRow {
  row: number
  item: string
  qty: number | null
  ket: string
}

export function parseTagSheet(
  wb: XLSX.WorkBook,
  sheetName: string,
  shift: ValidationShiftNumber,
  skip?: Set<string>
): { rows: TagRow[]; noQty: number; mc: number; tabin: TagRow[] } {
  const ws = wb.Sheets[sheetName]
  if (!ws || !ws['!ref']) return { rows: [], noQty: 0, mc: 0, tabin: [] }
  const rg = XLSX.utils.decode_range(ws['!ref'])
  const [ci, cq, ck] = TAGCOLS[shift]
  const val = (r: number, c: number) => {
    const x = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined
    return !x || x.t === 'e' ? null : x.v
  }
  const rows: TagRow[] = []
  const tabin: TagRow[] = []
  let noQty = 0
  let mc = 0

  for (let r = rg.s.r; r <= rg.e.r; r++) {
    const it = val(r, ci)
    if (it == null) continue
    const item = normPart(it)
    if (!item || item === 'ITEM') continue
    const k = val(r, ck)
    const ket = k == null ? '' : String(k).trim()
    if (isMC(ket)) {
      mc++
      continue
    }
    const qty = toQty(val(r, cq))
    if (skip && skip.has(item)) {
      tabin.push({ row: r + 1, item, qty, ket })
      continue
    }
    if (qty == null) noQty++
    rows.push({ row: r + 1, item, qty, ket })
  }
  return { rows, noQty, mc, tabin }
}

export interface TallySheetMeta {
  name: string
  day: string
  shift: 1 | 3
  weKey: string
  key: string // YYYY-MM-DD of actual tally date (WE - day offset)
}

export function tallyMeta(name: string): TallySheetMeta | null {
  const s = String(name ?? '').trim().replace(/\s+/g, ' ').toUpperCase()
  const m = s.match(
    /^(MINGGU|SENIN|SELASA|RABU|KAMIS|JUMAT|SABTU)\s+(PAGI|MALAM)\s+(\d{1,2})\s*[._\-\/ ]?\s*(\d{1,2})\s*[._\-\/ ]?\s*(\d{4})$/
  )
  if (!m) return null
  const dd = Number(m[3])
  const mm = Number(m[4])
  const yyyy = Number(m[5])
  const we = new Date(Date.UTC(yyyy, mm - 1, dd))
  if (
    we.getUTCFullYear() !== yyyy ||
    we.getUTCMonth() !== mm - 1 ||
    we.getUTCDate() !== dd
  ) {
    return null
  }
  const actual = new Date(Date.UTC(yyyy, mm - 1, dd - HARI_OFF[m[1]]))
  return {
    name,
    day: m[1],
    shift: SHIFT_OF[m[2]],
    weKey: toIsoDateUtc(we),
    key: toIsoDateUtc(actual),
  }
}

export interface ParsedTallyWorkbook {
  wb: XLSX.WorkBook
  sheets: TallySheetMeta[]
  byName: Map<string, TallySheetMeta>
}

export function parseTallyWorkbook(buffer: ArrayBuffer, fileName = ''): ParsedTallyWorkbook {
  const wb = XLSX.read(buffer, { type: 'array' })
  const sheets = wb.SheetNames.map(tallyMeta)
    .filter((m): m is TallySheetMeta => m !== null)
    .sort((a, b) => a.key.localeCompare(b.key) || a.shift - b.shift)
  if (!sheets.length) {
    throw new Error(
      `${fileName ? `File "${fileName}": ` : ''}Tidak ada sheet Tally berformat "HARI PAGI/MALAM DD MM YYYY" (contoh: "SENIN PAGI 07 11 2026"). Sheet ada: ${wb.SheetNames.join(', ')}`
    )
  }
  return {
    wb,
    sheets,
    byName: new Map(sheets.map((m) => [m.name, m])),
  }
}

export interface TallyRow {
  blok: 'Kiri' | 'Kanan'
  part: string
  qty: number
  ket: string
  po: string
  page: number
  bi: number
  r: number
}

export function parseTallySheet(
  wb: XLSX.WorkBook,
  name: string
): { rows: TallyRow[]; noQty: number } {
  const ws = wb.Sheets[name]
  if (!ws || !ws['!ref']) return { rows: [], noQty: 0 }
  const rg = XLSX.utils.decode_range(ws['!ref'])
  const val = (r: number, c: number) => {
    const x = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined
    return !x || x.t === 'e' ? null : x.v
  }
  const isHdr = (p: string) => p === 'PART NUMBER' || p === 'PART NO'

  const pageAt: number[] = []
  let pg = 0
  for (let r = rg.s.r; r <= rg.e.r; r++) {
    for (const b of TALLY_COLS) {
      const raw = val(r, b.pi)
      if (raw != null && isHdr(normPart(raw))) {
        pg++
        break
      }
    }
    pageAt[r] = pg
  }

  const rows: TallyRow[] = []
  let noQty = 0
  TALLY_COLS.forEach((b, bi) => {
    for (let r = rg.s.r; r <= rg.e.r; r++) {
      const raw = val(r, b.pi)
      if (raw == null) continue
      const part = normPart(raw)
      if (!part || isHdr(part)) continue
      const qty = toQty(val(r, b.qi))
      if (qty == null) {
        noQty++
        continue
      }
      const k = val(r, b.ki)
      const ket = k == null ? '' : String(k).trim()
      const l = val(r, b.pi - 2)
      const po = l == null ? '' : String(l).trim()
      rows.push({ blok: b.label, part, qty, ket, po, page: pageAt[r] ?? 0, bi, r })
    }
  })

  rows.sort((a, b) => a.page - b.page || a.bi - b.bi || a.r - b.r)
  return { rows, noQty }
}

// ─── Mode IN Validation ──────────────────────────────────────────────────────

export interface InMatchedScan {
  unique: string
  part: string
  qty: number | null
  loc: string
  t: number
  t0: number
  used: boolean
}

export interface InListItem extends TagRow {
  shift: ValidationShiftNumber
  us: InMatchedScan[]
  sumQ: number
  status: 'ok' | 'bqr' | 'miss'
}

export interface InSkipRow {
  shift: ValidationShiftNumber
  unique: string
  part: string
  qty: number | null
  loc: string
  t: number
  timeText: string
  ket: string
  cats: Array<'move' | 'throw' | 'out' | 're' | 'prepare'>
}

export interface InMdRow {
  shift: ValidationShiftNumber
  part: string
  md: string
  qty: number | null
  unique: string
  loc: string
  t: number
  timeText: string
}

export interface InPerShiftStat {
  tag: number
  ok: number
  bqr: number
  miss: number
  scans: number
  unique: number
  mc: number
  tin: number
}

export interface ValidationInResult {
  sheet: string
  shifts: ValidationShiftNumber[]
  per: Partial<Record<ValidationShiftNumber, InPerShiftStat>>
  list: InListItem[]
  extra: Array<InMatchedScan & { shift: ValidationShiftNumber }>
  skip: InSkipRow[]
  tabin: Array<TagRow & { shift: ValidationShiftNumber }>
  md: InMdRow[]
  msgs: string[]
}

function pickSum(pool: InMatchedScan[], target: number): InMatchedScan[] | null {
  const arr = pool.filter((r) => r.qty != null && r.qty > 0 && r.qty <= target)
  let best: InMatchedScan[] | null = null
  let iter = 0
  const dfs = (i: number, sum: number, ch: InMatchedScan[]) => {
    if (best || iter++ > 30000) return
    if (sum === target) {
      best = ch.slice()
      return
    }
    if (sum > target || i >= arr.length) return
    ch.push(arr[i])
    dfs(i + 1, sum + (arr[i].qty ?? 0), ch)
    ch.pop()
    dfs(i + 1, sum, ch)
  }
  dfs(0, 0, [])
  return best
}

function getInSkipCats(row: ValidationTrxRow): InSkipRow['cats'] {
  const cats: InSkipRow['cats'] = []
  if (row.eventKind === 'MOVE' || /^MOVE(?![A-Z])/i.test(row.keterangan)) {
    cats.push('move')
  }
  if (row.eventKind === 'THROW' || row.locator.trim().toUpperCase() === 'THROW') {
    cats.push('throw')
  } else if (row.eventKind === 'OUT PREPARE') {
    cats.push('prepare')
  } else if (row.eventKind === 'OUT' || row.locator.trim().toUpperCase() === 'OUT') {
    cats.push('out')
  } else if (row.eventKind === 'RE') {
    cats.push('re')
  }
  return cats
}

function analyzeInShift(
  trxRows: Array<{
    part: string
    qty: number | null
    unique: string
    loc: string
    t: number
  }>,
  tagRows: TagRow[]
): {
  list: Omit<InListItem, 'shift'>[]
  extra: InMatchedScan[]
  scans: number
  unique: number
} {
  const seen = new Set<string>()
  const byU = new Map<string, InMatchedScan>()
  let scans = 0

  for (const r of trxRows) {
    const k = `${r.unique}\u0001${r.loc}\u0001${r.t}`
    if (seen.has(k)) continue
    seen.add(k)
    scans++
    const o = byU.get(r.unique)
    if (!o) {
      byU.set(r.unique, {
        unique: r.unique,
        part: r.part,
        qty: r.qty,
        loc: r.loc,
        t: r.t,
        t0: r.t,
        used: false,
      })
    } else {
      o.t0 = Math.min(o.t0, r.t)
      if (r.t >= o.t) {
        o.part = r.part
        o.qty = r.qty
        o.loc = r.loc
        o.t = r.t
      }
    }
  }

  const recs = [...byU.values()].sort((a, b) => a.t0 - b.t0)
  const queues = new Map<string, InMatchedScan[]>()
  for (const r of recs) {
    const k = `${r.part}|${r.qty}`
    const q = queues.get(k)
    if (q) q.push(r)
    else queues.set(k, [r])
  }

  const list: Omit<InListItem, 'shift'>[] = tagRows.map((t) => {
    const qq = t.qty == null ? null : queues.get(`${t.item}|${t.qty}`) ?? null
    const u = qq && qq.length ? qq.shift() ?? null : null
    if (u) u.used = true
    return { ...t, us: u ? [u] : [], sumQ: u?.qty ?? 0, status: u ? 'ok' : 'miss' }
  })

  for (const x of list) {
    if (x.status !== 'miss' || x.qty == null) continue
    const pool = recs.filter((r) => !r.used && r.part === x.item)
    if (!pool.length) continue
    let ch = pickSum(pool, x.qty)
    if (!ch) {
      ch = []
      let acc = 0
      for (const r of pool) {
        if (acc >= x.qty) break
        ch.push(r)
        acc += r.qty ?? 0
      }
    }
    ch.forEach((r) => {
      r.used = true
    })
    x.us = ch
    x.status = 'bqr'
  }

  for (const x of list) {
    x.sumQ = x.us.reduce((a, r) => a + (r.qty ?? 0), 0)
  }

  const bqrItems = new Set(list.filter((x) => x.status === 'bqr').map((x) => x.item))
  return {
    list,
    extra: recs.filter((r) => !r.used && !bqrItems.has(r.part)),
    scans,
    unique: recs.length,
  }
}

export function runValidationIn(params: {
  wb: XLSX.WorkBook
  sheetName: string
  shifts: ValidationShiftNumber[]
  trxRows: ValidationTrxRow[]
  tabInSet: Set<string>
  tabInError?: string
}): ValidationInResult {
  const { wb, sheetName, trxRows, tabInSet, tabInError } = params
  const shifts = [...new Set(params.shifts)].sort((a, b) => a - b)

  const per: Partial<Record<ValidationShiftNumber, InPerShiftStat>> = {}
  const list: InListItem[] = []
  const extra: Array<InMatchedScan & { shift: ValidationShiftNumber }> = []
  const skip: InSkipRow[] = []
  const tabinAll: Array<TagRow & { shift: ValidationShiftNumber }> = []
  const mdAll: InMdRow[] = []
  const msgs: string[] = []
  const seenMd = new Set<string>()
  let noQty = 0

  for (const s of shifts) {
    const tag = parseTagSheet(wb, sheetName, s, tabInSet)
    tag.tabin.forEach((x) => tabinAll.push({ ...x, shift: s }))

    const inRows: Array<{
      part: string
      qty: number | null
      unique: string
      loc: string
      t: number
    }> = []

    for (const r of trxRows) {
      if (r.shift !== s) continue
      const part = normPartTrx(r.part)
      const md = extractMdSuffix(r.part)
      const loc = r.locator

      if (md) {
        const mk = `${r.unique}\u0001${loc}\u0001${r.occurredMs}`
        if (!seenMd.has(mk)) {
          seenMd.add(mk)
          mdAll.push({
            shift: s,
            part,
            md,
            qty: r.qty,
            unique: r.unique,
            loc,
            t: r.occurredMs,
            timeText: r.timeText || formatWibTime(r.occurredMs),
          })
        }
      }

      const cats = getInSkipCats(r)
      if (cats.length > 0) {
        skip.push({
          shift: s,
          unique: r.unique,
          part,
          qty: r.qty,
          loc,
          t: r.occurredMs,
          timeText: r.timeText || formatWibTime(r.occurredMs),
          ket: r.keterangan,
          cats,
        })
      } else {
        inRows.push({
          part,
          qty: r.qty,
          unique: r.unique,
          loc,
          t: r.occurredMs,
        })
      }
    }

    const a = analyzeInShift(inRows, tag.rows)
    a.list.forEach((x) => list.push({ ...x, shift: s }))
    a.extra.forEach((x) => extra.push({ ...x, shift: s }))

    per[s] = {
      tag: a.list.length,
      ok: a.list.filter((x) => x.status === 'ok').length,
      bqr: a.list.filter((x) => x.status === 'bqr').length,
      miss: a.list.filter((x) => x.status === 'miss').length,
      scans: a.scans,
      unique: a.unique,
      mc: tag.mc,
      tin: tag.tabin.length,
    }
    noQty += tag.noQty
    if (!tag.rows.length) {
      msgs.push(`Shift ${s}: tidak ada ITEM di sheet ${sheetName}.`)
    }
  }

  if (noQty) msgs.push(`${noQty} baris tag tanpa QTY dihitung belum masuk.`)
  if (!tabInSet.size) {
    msgs.push(
      `${
        tabInError ? `TAB_IN belum terbaca: ${tabInError}` : 'TAB_IN belum di-upload'
      }. Item TAB_IN masih ikut dicocokkan.`
    )
  }

  return {
    sheet: sheetName,
    shifts,
    per,
    list,
    extra,
    skip,
    tabin: tabinAll,
    md: mdAll,
    msgs,
  }
}

export function exportValidationInExcel(result: ValidationInResult, dateStr: string): void {
  const wb = XLSX.utils.book_new()
  const statusMap: Record<InListItem['status'], string> = {
    ok: 'OK',
    bqr: 'Beda QR',
    miss: 'Belum masuk',
  }
  const add = (rows: Record<string, unknown>[], name: string) => {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name)
  }
  const locsOf = (x: InListItem) => [...new Set(x.us.map((r) => r.loc))].join(', ')
  const timeOf = (x: InListItem) =>
    x.us.length ? formatWibTime(Math.max(...x.us.map((r) => r.t))) : ''

  const hasilRow = (x: InListItem) => ({
    Shift: x.shift,
    ITEM: x.item,
    QTY: x.qty ?? '',
    KET: x.ket,
    Status: statusMap[x.status],
    QR: x.us.length || '',
    'Qty scan': x.us.length ? x.sumQ : '',
    Unique: x.us.map((r) => r.unique).join(', '),
    Locator: locsOf(x),
    Waktu: timeOf(x),
  })

  add(result.list.map(hasilRow), 'Hasil')
  add(result.list.filter((x) => x.status === 'bqr').map(hasilRow), 'Beda QR')
  add(
    result.extra.map((x) => ({
      Shift: x.shift,
      Unique: x.unique,
      Part: x.part,
      Qty: x.qty ?? '',
      Locator: x.loc,
      Waktu: formatWibTime(x.t),
    })),
    'Tidak di ID Tag'
  )
  add(
    result.skip.map((x) => ({
      Shift: x.shift,
      Unique: x.unique,
      Part: x.part,
      Qty: x.qty ?? '',
      Locator: x.loc,
      Waktu: x.timeText || formatWibTime(x.t),
      Keterangan: x.ket,
      Jenis: x.cats.map((c) => c.toUpperCase()).join('+'),
    })),
    'Move-Throw-Out'
  )
  add(
    result.tabin.map((x) => ({
      Shift: x.shift,
      ITEM: x.item,
      QTY: x.qty ?? '',
      KET: x.ket,
    })),
    'TAB_IN'
  )
  add(
    result.md.map((x) => ({
      Shift: x.shift,
      Part: x.part,
      'No. MD': x.md,
      Qty: x.qty ?? '',
      Unique: x.unique,
      Locator: x.loc,
      Waktu: x.timeText || formatWibTime(x.t),
    })),
    'ITEM MD'
  )

  XLSX.writeFile(wb, `Cek_IN_${result.sheet}_${dateStr}.xlsx`)
}

// ─── Mode OUT Validation ─────────────────────────────────────────────────────

export type OutTrxStatus = 'OUT' | 'THROW' | 'RE' | 'OUT PREPARE'

export interface OutScanRow {
  id: string
  shift: 1 | 3
  part: string
  qty: number | null
  unique: string
  loc: string
  sourceLocator: string
  t: number
  timeText: string
  ket: string
  status: OutTrxStatus
  source: 'log_entry' | 'labels'
}

export interface OutComparisonRow {
  part: string
  shift: 1 | 3
  po: string
  tally: number | null
  tallyDet: TallyRow[]
  out: number
  outRows: OutScanRow[]
  prepare: number
  prepareRows: OutScanRow[]
  throwQty: number
  throwRows: OutScanRow[]
  relabel: number
  relabelRows: OutScanRow[]
  net: number
  before?: number
  take?: number
  after?: number
  short?: number
  selisih?: number
  status: 'out' | 'belum' | 'extra' | 'tin'
  k: string
}

export interface OutPerShiftStat {
  tag: number
  out: number
  miss: number
  extra: number
  tin: number
  rawOut: number
  finalOut: number
  rawPrep: number
  finalPrep: number
}

export interface ValidationOutResult {
  shifts: Array<1 | 3>
  per: Partial<Record<1 | 3, OutPerShiftStat>>
  list: OutComparisonRow[]
  extra: OutComparisonRow[]
  tabin: OutComparisonRow[]
  sheets: string[]
  scans: number
  unique: number
  rawOut: number
  finalOut: number
  rawPrep: number
  finalPrep: number
  relabelQty: number
  throwQty: number
  prepareQty: number
  /** Contains ONLY OUT-relevant rows: OUT, OUT PREPARE, THROW, and RE (no rack IN/MOVE scans). */
  outRows: OutScanRow[]
  msgs: string[]
}

const isThrowOut = (r: OutScanRow) =>
  r.status === 'THROW' || /throw/i.test(r.ket || '')
const isOutPrepareOut = (r: OutScanRow) =>
  r.status === 'OUT PREPARE' ||
  /out\s*prepare/i.test(r.loc || '') ||
  /out\s*prepare/i.test(r.ket || '')
const isOutPoolRow = (r: OutScanRow) =>
  r.status === 'OUT' || r.status === 'THROW'
const isRelabelRow = (r: OutScanRow) =>
  r.status === 'RE' || WHOLE_WORD_RE.test(r.ket || '')

function classifyOutRow(r: ValidationTrxRow): OutTrxStatus | null {
  if (r.eventKind === 'OUT PREPARE' || /out\s*prepare/i.test(r.locator) || /out\s*prepare/i.test(r.keterangan)) {
    return 'OUT PREPARE'
  }
  if (r.eventKind === 'RE' || (r.eventKind === 'THROW' && WHOLE_WORD_RE.test(r.keterangan))) {
    return 'RE'
  }
  if (r.eventKind === 'THROW' || r.locator.trim().toUpperCase() === 'THROW' || /throw/i.test(r.keterangan)) {
    return 'THROW'
  }
  if (r.eventKind === 'OUT' || r.locator.trim().toUpperCase() === 'OUT') {
    return 'OUT'
  }
  return null
}

function toOutScanRow(r: ValidationTrxRow, status: OutTrxStatus): OutScanRow {
  return {
    id: r.id,
    shift: r.shift as 1 | 3,
    part: normPartTrx(r.part),
    qty: r.qty,
    unique: r.unique,
    loc: r.locator,
    sourceLocator: r.sourceLocator,
    t: r.occurredMs,
    timeText: r.timeText || formatWibTime(r.occurredMs),
    ket: r.keterangan,
    status,
    source: r.source,
  }
}

interface OutPool {
  part: string
  out: number
  outRows: OutScanRow[]
  throwQty: number
  throwRows: OutScanRow[]
  relabel: number
  relabelRows: OutScanRow[]
  prepare: number
  prepareRows: OutScanRow[]
  start: number
  left: number
}

function compareOutShift(
  tallyRows: TallyRow[],
  outFinals: OutScanRow[],
  relabelMap: Map<string, { part: string; qty: number; rows: OutScanRow[] }>,
  skip: Set<string>,
  shift: 1 | 3
): {
  items: OutComparisonRow[]
  extra: OutComparisonRow[]
  excluded: OutComparisonRow[]
  throwQty: number
  prepareQty: number
} {
  const outMap = new Map<
    string,
    { part: string; qty: number; thr: number; rows: OutScanRow[]; thrRows: OutScanRow[] }
  >()
  const prepMap = new Map<string, { part: string; qty: number; rows: OutScanRow[] }>()

  for (const r of outFinals) {
    if (r.shift !== shift) continue
    if (isOutPoolRow(r)) {
      let o = outMap.get(r.part)
      if (!o) {
        o = { part: r.part, qty: 0, thr: 0, rows: [], thrRows: [] }
        outMap.set(r.part, o)
      }
      o.qty += r.qty ?? 0
      o.rows.push(r)
      if (isThrowOut(r)) {
        o.thr += r.qty ?? 0
        o.thrRows.push(r)
      }
    } else if (isOutPrepareOut(r)) {
      let p = prepMap.get(r.part)
      if (!p) {
        p = { part: r.part, qty: 0, rows: [] }
        prepMap.set(r.part, p)
      }
      p.qty += r.qty ?? 0
      p.rows.push(r)
    }
  }

  const pools = new Map<string, OutPool>()
  const getPool = (part: string): OutPool => {
    let p = pools.get(part)
    if (!p) {
      const o = outMap.get(part) ?? { qty: 0, thr: 0, rows: [], thrRows: [] }
      const rl = relabelMap.get(part) ?? { qty: 0, rows: [] }
      const pr = prepMap.get(part) ?? { qty: 0, rows: [] }
      const start = Math.max(0, o.qty - rl.qty)
      p = {
        part,
        out: o.qty,
        outRows: o.rows,
        throwQty: o.thr,
        throwRows: o.thrRows,
        relabel: rl.qty,
        relabelRows: rl.rows,
        prepare: pr.qty,
        prepareRows: pr.rows,
        start,
        left: start,
      }
      pools.set(part, p)
    }
    return p
  }

  for (const part of outMap.keys()) getPool(part)
  for (const part of prepMap.keys()) getPool(part)

  const thrNote = (p: OutPool) => (p.throwQty ? ` · Throw ${formatNumberId(p.throwQty)}` : '')
  const tallyParts = new Set(tallyRows.map((r) => r.part))
  const items: OutComparisonRow[] = []
  const extra: OutComparisonRow[] = []
  const excluded: OutComparisonRow[] = []

  for (const t of tallyRows) {
    if (skip.has(t.part)) {
      const pe = getPool(t.part)
      excluded.push({
        part: t.part,
        shift,
        po: t.po,
        tally: t.qty,
        tallyDet: [t],
        out: pe.out,
        outRows: pe.outRows,
        prepare: pe.prepare,
        prepareRows: pe.prepareRows,
        throwQty: pe.throwQty,
        throwRows: pe.throwRows,
        relabel: pe.relabel,
        relabelRows: pe.relabelRows,
        net: pe.start,
        status: 'tin',
        k: 'Dikecualikan (TAB_IN)',
      })
      continue
    }

    const p = getPool(t.part)
    const before = p.left
    const take = Math.min(t.qty, before)
    const short = t.qty - take
    p.left -= take

    items.push({
      part: t.part,
      shift,
      po: t.po,
      tally: t.qty,
      tallyDet: [t],
      out: p.out,
      outRows: p.outRows,
      prepare: p.prepare,
      prepareRows: p.prepareRows,
      throwQty: p.throwQty,
      throwRows: p.throwRows,
      relabel: p.relabel,
      relabelRows: p.relabelRows,
      net: p.start,
      before,
      take,
      after: p.left,
      short,
      selisih: take - t.qty,
      status: short === 0 ? 'out' : 'belum',
      k:
        short === 0
          ? p.throwQty
            ? `Termasuk Throw ${formatNumberId(p.throwQty)}`
            : ''
          : (p.out === 0 && !p.relabel
              ? 'Belum ada scan OUT'
              : `Kurang ${formatNumberId(short)}`) + thrNote(p),
    })
  }

  let throwQty = 0
  let prepareQty = 0
  for (const [part, p] of pools) {
    throwQty += p.throwQty
    prepareQty += p.prepare
    if (p.left <= 0) continue
    if (skip.has(part)) {
      if (!tallyParts.has(part)) {
        excluded.push({
          part,
          shift,
          po: '',
          tally: null,
          tallyDet: [],
          out: p.out,
          outRows: p.outRows,
          prepare: p.prepare,
          prepareRows: p.prepareRows,
          throwQty: p.throwQty,
          throwRows: p.throwRows,
          relabel: p.relabel,
          relabelRows: p.relabelRows,
          net: p.left,
          status: 'tin',
          k: 'Dikecualikan (TAB_IN)',
        })
      }
      continue
    }
    extra.push({
      part,
      shift,
      po: '',
      tally: null,
      tallyDet: [],
      out: p.out,
      outRows: p.outRows,
      prepare: p.prepare,
      prepareRows: p.prepareRows,
      throwQty: p.throwQty,
      throwRows: p.throwRows,
      relabel: p.relabel,
      relabelRows: p.relabelRows,
      net: p.left,
      status: 'extra',
      k:
        (tallyParts.has(part)
          ? 'Sisa OUT (Tally sudah terpenuhi)'
          : 'Tidak ada di Tally') + thrNote(p),
    })
  }

  return { items, extra, excluded, throwQty, prepareQty }
}

export function resolveAutoTallySheet(
  sheets: TallySheetMeta[],
  operationalDate: string,
  shift: 1 | 3
): TallySheetMeta | null {
  const targetKey = shiftDateMinusOne(operationalDate)
  return sheets.find((m) => m.key === targetKey && m.shift === shift) ?? null
}

export function runValidationOut(params: {
  wb: XLSX.WorkBook
  sheets: TallySheetMeta[]
  byName: Map<string, TallySheetMeta>
  operationalDate: string
  shifts: ValidationShiftNumber[]
  manualSheet?: string
  trxRows: ValidationTrxRow[]
  tabInSet: Set<string>
  tabInError?: string
}): ValidationOutResult {
  const { wb, sheets, byName, operationalDate, manualSheet, trxRows, tabInSet, tabInError } = params
  const usableShifts = [...new Set(params.shifts)]
    .filter((s): s is 1 | 3 => s === 1 || s === 3)
    .sort((a, b) => a - b)

  const usableRows = trxRows.filter((r) => r.shift === 1 || r.shift === 3)
  const classifiedRows: OutScanRow[] = []
  for (const r of usableRows) {
    const status = classifyOutRow(r)
    if (status) classifiedRows.push(toOutScanRow(r, status))
  }

  // Deduplicate RE rows by shift + uppercase unique_code (never double-count print logs).
  const relabelByShift = new Map<1 | 3, Map<string, { part: string; qty: number; rows: OutScanRow[] }>>()
  const reSeen = new Set<string>()
  const reFinals: OutScanRow[] = []

  // Deduplicate non-RE OUT/OUT PREPARE/THROW rows globally by unique_code (latest time wins).
  const outByUnique = new Map<string, OutScanRow>()
  for (const r of classifiedRows) {
    if (isRelabelRow(r)) {
      const rk = `${r.shift}|${r.unique.toUpperCase()}`
      if (reSeen.has(rk)) continue
      reSeen.add(rk)
      reFinals.push(r)
      let sm = relabelByShift.get(r.shift)
      if (!sm) {
        sm = new Map()
        relabelByShift.set(r.shift, sm)
      }
      let o = sm.get(r.part)
      if (!o) {
        o = { part: r.part, qty: 0, rows: [] }
        sm.set(r.part, o)
      }
      o.qty += r.qty ?? 0
      o.rows.push(r)
      continue
    }

    const uqKey = r.unique.toUpperCase()
    const prev = outByUnique.get(uqKey)
    if (!prev || r.t >= prev.t) {
      outByUnique.set(uqKey, { ...r })
    }
  }

  const outOnlyFinals = [...outByUnique.values()]
  const outRowsCombined = [...outOnlyFinals, ...reFinals].sort(
    (a, b) => a.shift - b.shift || a.t - b.t
  )

  const per: Partial<Record<1 | 3, OutPerShiftStat>> = {}
  const list: OutComparisonRow[] = []
  const extra: OutComparisonRow[] = []
  const tabinAll: OutComparisonRow[] = []
  const msgs: string[] = []
  const usedSheets: string[] = []
  let noQty = 0
  let relabelQty = 0
  let throwQty = 0
  let prepareQty = 0

  for (const s of usableShifts) {
    let meta: TallySheetMeta | null = null
    if (manualSheet && byName.has(manualSheet)) {
      const m = byName.get(manualSheet)!
      if (m.shift === s) meta = m
    }
    if (!meta) {
      meta = resolveAutoTallySheet(sheets, operationalDate, s)
    }
    if (!meta) {
      const targetLabel = formatDateIdShort(shiftDateMinusOne(operationalDate))
      msgs.push(`Sheet Tally ${targetLabel} Shift ${s} tidak ada, pilih manual.`)
      continue
    }

    const parsed = parseTallySheet(wb, meta.name)
    if (!usedSheets.includes(meta.name)) usedSheets.push(meta.name)
    noQty += parsed.noQty
    if (!parsed.rows.length) {
      msgs.push(`Sheet ${meta.name} tidak punya baris Part + Jumlah.`)
    }

    const relMap = relabelByShift.get(s) ?? new Map()
    relMap.forEach((v) => {
      relabelQty += v.qty
    })

    const cmp = compareOutShift(parsed.rows, outOnlyFinals, relMap, tabInSet, s)
    throwQty += cmp.throwQty
    prepareQty += cmp.prepareQty
    cmp.items.forEach((x) => list.push(x))
    cmp.extra.forEach((x) => extra.push(x))
    cmp.excluded.forEach((x) => tabinAll.push(x))

    const rawS = classifiedRows.filter((r) => r.shift === s)
    const finS = outOnlyFinals.filter((r) => r.shift === s)
    per[s] = {
      tag: cmp.items.length,
      out: cmp.items.filter((x) => x.status === 'out').length,
      miss: cmp.items.filter((x) => x.status === 'belum').length,
      extra: cmp.extra.length,
      tin: cmp.excluded.length,
      rawOut: rawS.filter(isOutPoolRow).length,
      finalOut: finS.filter(isOutPoolRow).length,
      rawPrep: rawS.filter(isOutPrepareOut).length,
      finalPrep: finS.filter(isOutPrepareOut).length,
    }
  }

  if (noQty) msgs.push(`${noQty} baris Tally tanpa Qty dilewati.`)
  if (!tabInSet.size) {
    msgs.push(
      `${
        tabInError ? `TAB_IN belum terbaca: ${tabInError}` : 'TAB_IN belum di-upload'
      }. Part TAB_IN masih ikut dibandingkan.`
    )
  }

  return {
    shifts: Object.keys(per)
      .map(Number)
      .sort((a, b) => a - b) as Array<1 | 3>,
    per,
    list,
    extra,
    tabin: tabinAll,
    sheets: usedSheets,
    scans: usableRows.length,
    unique: new Set(usableRows.map((r) => r.unique.toUpperCase())).size,
    rawOut: classifiedRows.filter(isOutPoolRow).length,
    finalOut: outOnlyFinals.filter(isOutPoolRow).length,
    rawPrep: classifiedRows.filter(isOutPrepareOut).length,
    finalPrep: outOnlyFinals.filter(isOutPrepareOut).length,
    relabelQty,
    throwQty,
    prepareQty,
    outRows: outRowsCombined,
    msgs,
  }
}

export function exportValidationOutExcel(result: ValidationOutResult, dateStr: string): void {
  const wb = XLSX.utils.book_new()
  const stLabel: Record<OutComparisonRow['status'], string> = {
    out: 'Sudah Out',
    belum: 'Belum Out',
    extra: 'Sisa OUT',
    tin: 'Dikecualikan (TAB_IN)',
  }
  const add = (rows: Record<string, unknown>[], name: string) => {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name)
  }
  const tallyTxt = (x: OutComparisonRow) =>
    x.tallyDet
      .map((d) => `${d.blok} ${d.qty}${d.ket ? ` (${d.ket})` : ''}`)
      .join('; ')
  const outTxt = (x: OutComparisonRow) =>
    x.outRows
      .map((r) => `${r.unique} ${r.qty ?? 0} [${r.loc}${isThrowOut(r) ? ' THROW' : ''}]`)
      .join('; ')
  const relTxt = (x: OutComparisonRow) =>
    x.relabelRows
      .map((r) => `${r.unique} ${r.qty ?? 0}${r.ket ? ` (${r.ket})` : ''}`)
      .join('; ')
  const thrTxt = (x: OutComparisonRow) =>
    x.throwRows.map((r) => `${r.unique} ${r.qty ?? 0}`).join('; ')
  const prepTxt = (x: OutComparisonRow) =>
    x.prepareRows
      .map((r) => `${r.unique} ${r.qty ?? 0} [${r.loc || 'PREPARE'}${r.ket ? ` ${r.ket}` : ''}]`)
      .join('; ')

  add(
    result.list.map((x) => ({
      Shift: x.shift,
      Part: x.part,
      Line: x.po,
      'Qty Tally': x.tally ?? '',
      Terpenuhi: x.take ?? 0,
      Kurang: x.short || '',
      Status: stLabel[x.status],
      Keterangan: x.k,
      'Qty OUT PREPARE': x.prepare || '',
      'Throw (sudah termasuk OUT)': x.throwQty || '',
      'Pool OUT (OUT-RELABEL)': x.net,
      'Pool sebelum baris': x.before ?? '',
      'Pool sisa': x.after ?? '',
      'Rincian Tally': tallyTxt(x),
      'Rincian OUT': outTxt(x),
      'Rincian OUT PREPARE': prepTxt(x),
      'Rincian RELABEL': relTxt(x),
      'Rincian THROW': thrTxt(x),
    })),
    'Hasil'
  )

  add(
    result.extra.map((x) => ({
      Shift: x.shift,
      Part: x.part,
      'Qty OUT': x.out,
      'Qty OUT PREPARE': x.prepare || '',
      RELABEL: x.relabel || '',
      Throw: x.throwQty || '',
      'Sisa OUT': x.net,
      Status: x.k,
      'Rincian OUT': outTxt(x),
      'Rincian OUT PREPARE': prepTxt(x),
      'Rincian RELABEL': relTxt(x),
      'Rincian THROW': thrTxt(x),
    })),
    'Sisa OUT'
  )

  add(
    result.tabin.map((x) => ({
      Shift: x.shift,
      Part: x.part,
      Line: x.po,
      'Qty Tally': x.tally ?? '',
      'Qty OUT': x.out,
      'Qty OUT PREPARE': x.prepare || '',
      RELABEL: x.relabel || '',
      Throw: x.throwQty || '',
      'Sisa OUT': x.net,
      Status: stLabel[x.status],
      Keterangan: x.k,
      'Rincian Tally': tallyTxt(x),
      'Rincian OUT': outTxt(x),
      'Rincian OUT PREPARE': prepTxt(x),
      'Rincian RELABEL': relTxt(x),
      'Rincian THROW': thrTxt(x),
    })),
    'TAB_IN'
  )

  add(
    result.outRows.map((r) => ({
      Shift: r.shift,
      Part: r.part,
      Qty: r.qty ?? '',
      Unique: r.unique,
      Locator: r.sourceLocator || r.loc,
      Waktu: r.timeText || formatWibTime(r.t),
      Status: r.status,
      Keterangan: r.ket,
      Sumber: r.source === 'labels' ? 'Print Log (labels)' : 'log_entry',
    })),
    'Scan OUT'
  )

  XLSX.writeFile(wb, `Cek_OUT_${dateStr}.xlsx`)
}

