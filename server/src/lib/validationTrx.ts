export type ShiftNumber = 1 | 2 | 3

export type ValidationEventKind =
  | 'IN'
  | 'MOVE'
  | 'OUT'
  | 'OUT PREPARE'
  | 'RE'
  | 'THROW'

export type ShiftStatus = 'completed' | 'running' | 'upcoming'

export interface RawLogEntryRow {
  id: string
  event_type: string
  payload: Record<string, unknown> | null
  occurred_at: string | Date
}

export interface RawPrevLocRow {
  unique_key: string
  event_type: string
  locator: string | null
  to_locator: string | null
}

export interface RawReLabelRow {
  id: string
  part: string | null
  qty: number | string | null
  unique_code: string | null
  mode: string | null
  print_status: string | null
  station_code: string | null
  event_at: string | Date
}

export interface ValidationShiftMeta {
  shift: ShiftNumber
  startIso: string
  endIso: string
  weekEnding: string
  status: ShiftStatus
  keptCount: number
  doubleScanDropped: number
  movingCount: number
  reCount: number
}

export interface ValidationTrxRow {
  id: string
  part: string
  qty: number | null
  unique: string
  locator: string
  sourceLocator: string
  occurredAt: string
  occurredMs: number
  timeText: string
  shift: ShiftNumber
  eventKind: ValidationEventKind
  keterangan: string
  source: 'log_entry' | 'labels'
}

export interface ValidationTrxResponse {
  date: string
  weekEnding: string
  requestedShifts: ShiftNumber[]
  shiftsMeta: ValidationShiftMeta[]
  rows: ValidationTrxRow[]
}

export const DUP_DETIK_MS = 15_000
export const SHIFT_MS = 8 * 60 * 60 * 1000
export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000

const WHOLE_WORD_RE = /(^|[^a-z])re([^a-z]|$)/i

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function toMs(value: string | Date): number {
  if (value instanceof Date) return value.getTime()
  return new Date(value).getTime()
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

function parseYmdUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function addDaysYmd(dateStr: string, days: number): string {
  const d = parseYmdUtc(dateStr)
  d.setUTCDate(d.getUTCDate() + days)
  return toIsoDateUtc(d)
}

export function getOperationalWindow(dateStr: string): {
  startIso: string
  endIso: string
  startMs: number
  endMs: number
} {
  const startIso = `${dateStr}T07:00:00+07:00`
  const nextDate = addDaysYmd(dateStr, 1)
  const endIso = `${nextDate}T07:00:00+07:00`
  return {
    startIso,
    endIso,
    startMs: new Date(startIso).getTime(),
    endMs: new Date(endIso).getTime(),
  }
}

/**
 * Mirrors Makro.bas GetWeekEndingSaturday(d, shiftNum):
 * - Sunday (0) Shift 1 -> Saturday before (d - 1)
 * - Sunday (0) Shift 2/3 -> Saturday after (d + 6)
 * - Mon..Sat (1..6) -> Saturday of same week (d + (6 - w))
 */
export function getWeekEndingSaturday(dateStr: string, shift: ShiftNumber): string {
  const d = parseYmdUtc(dateStr)
  const w = d.getUTCDay() // 0 = Sunday, 6 = Saturday
  const add = w === 0 ? (shift >= 2 ? 6 : -1) : 6 - w
  d.setUTCDate(d.getUTCDate() + add)
  return toIsoDateUtc(d)
}

export function wibWallClockMs(ms: number): number {
  return ms + WIB_OFFSET_MS
}

export function formatWibDateTime(ms: number): string {
  const d = new Date(wibWallClockMs(ms))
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

export function parseRequestedShifts(raw?: string): ShiftNumber[] {
  if (!raw || !raw.trim()) return [1, 2, 3]
  const set = new Set<ShiftNumber>()
  for (const part of raw.split(',')) {
    const n = Number(part.trim())
    if (n === 1 || n === 2 || n === 3) set.add(n)
  }
  const sorted = [...set].sort((a, b) => a - b)
  return sorted.length > 0 ? sorted : [1, 2, 3]
}

function normalizePrevLocator(row: RawPrevLocRow): string {
  const ev = String(row.event_type ?? '').trim().toUpperCase()
  if (ev === 'OUT') return 'OUT'
  if (ev === 'OUT PREPARE') return 'OUT PREPARE'
  if (ev === 'THROW') return 'THROW'
  if (ev === 'MOVE') {
    return String(row.to_locator ?? row.locator ?? '').trim()
  }
  return String(row.locator ?? '').trim()
}

function toQty(value: unknown): number | null {
  if (value == null || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const cleaned = String(value).replace(/[,\s]/g, '')
  if (cleaned === '') return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

function getShiftFromMs(ms: number, startMs: number): ShiftNumber | null {
  const diff = ms - startMs
  if (diff < 0 || diff >= 3 * SHIFT_MS) return null
  const idx = Math.floor(diff / SHIFT_MS)
  if (idx === 0) return 1
  if (idx === 1) return 2
  if (idx === 2) return 3
  return null
}

function computeShiftStatus(startMs: number, endMs: number, nowMs: number): ShiftStatus {
  if (nowMs >= endMs) return 'completed'
  if (nowMs >= startMs) return 'running'
  return 'upcoming'
}

export interface BuildValidationTrxInput {
  date: string
  requestedShifts: ShiftNumber[]
  logRows: RawLogEntryRow[]
  prevLocRows: RawPrevLocRow[]
  reLabelRows: RawReLabelRow[]
  nowMs?: number
}

export function buildValidationTrxResponse(
  input: BuildValidationTrxInput
): ValidationTrxResponse {
  const { date, requestedShifts, logRows, prevLocRows, reLabelRows } = input
  const nowMs = input.nowMs ?? Date.now()
  const { startMs } = getOperationalWindow(date)

  const shiftsMeta: ValidationShiftMeta[] = ([1, 2, 3] as ShiftNumber[]).map((shift) => {
    const sStart = startMs + (shift - 1) * SHIFT_MS
    const sEnd = sStart + SHIFT_MS
    return {
      shift,
      startIso: new Date(sStart).toISOString(),
      endIso: new Date(sEnd).toISOString(),
      weekEnding: getWeekEndingSaturday(date, shift),
      status: computeShiftStatus(sStart, sEnd, nowMs),
      keptCount: 0,
      doubleScanDropped: 0,
      movingCount: 0,
      reCount: 0,
    }
  })

  const metaByShift = new Map<ShiftNumber, ValidationShiftMeta>(
    shiftsMeta.map((m) => [m.shift, m])
  )

  const lastLoc = new Map<string, string>()
  for (const prev of prevLocRows) {
    const uqKey = String(prev.unique_key ?? '').trim().toUpperCase()
    if (!uqKey) continue
    const loc = normalizePrevLocator(prev)
    if (loc) lastLoc.set(uqKey, loc)
  }

  const lastT = new Map<string, number>()
  const scanRows: ValidationTrxRow[] = []
  const reCandidates: ValidationTrxRow[] = []

  const sortedLogs = [...logRows].sort(
    (a, b) => toMs(a.occurred_at) - toMs(b.occurred_at)
  )

  for (const entry of sortedLogs) {
    const payload = entry.payload ?? {}
    const unique = String(payload.unique_code ?? '').trim()
    if (!unique) continue

    const ms = toMs(entry.occurred_at)
    if (!Number.isFinite(ms)) continue

    const shift = getShiftFromMs(ms, startMs)
    if (!shift) continue

    const part = String(payload.part ?? '').trim().toUpperCase()
    const qty = toQty(payload.qty)
    const ev = String(entry.event_type ?? '').trim().toUpperCase()
    const rawLoc = String(payload.locator ?? '').trim()
    const toLoc = String(payload.to_locator ?? '').trim()
    const note = String(payload.note ?? '').trim()
    const meta = metaByShift.get(shift)!

    if (ev === 'RE' || (ev === 'THROW' && WHOLE_WORD_RE.test(note))) {
      reCandidates.push({
        id: entry.id,
        part,
        qty,
        unique,
        locator: 'RE',
        sourceLocator: rawLoc,
        occurredAt: new Date(ms).toISOString(),
        occurredMs: ms,
        timeText: formatWibDateTime(ms),
        shift,
        eventKind: 'RE',
        keterangan: 'RE',
        source: 'log_entry',
      })
      continue
    }

    let eventKind: ValidationEventKind
    let locator: string
    let sourceLocator = rawLoc
    let keterangan = ''

    if (ev === 'THROW') {
      eventKind = 'THROW'
      locator = 'THROW'
      keterangan = note ? `THROW: ${note}` : 'THROW'
    } else if (ev === 'OUT') {
      eventKind = 'OUT'
      locator = 'OUT'
      keterangan = ''
    } else if (ev === 'OUT PREPARE') {
      eventKind = 'OUT PREPARE'
      locator = 'OUT PREPARE'
      keterangan = 'OUT PREPARE'
    } else if (ev === 'MOVE') {
      eventKind = 'MOVE'
      locator = toLoc || rawLoc
      sourceLocator = rawLoc
      keterangan =
        rawLoc && toLoc ? `MOVE dari ${rawLoc} ke ${toLoc}` : 'MOVE'
    } else if (ev === 'IN') {
      eventKind = 'IN'
      locator = rawLoc
      sourceLocator = rawLoc
      keterangan = ''
    } else {
      continue
    }

    const uqKey = unique.toUpperCase()
    const dupKey = `${uqKey}|${locator.toUpperCase()}`
    const prevMs = lastT.get(dupKey)
    if (prevMs !== undefined && ms - prevMs < DUP_DETIK_MS) {
      meta.doubleScanDropped++
      continue
    }
    lastT.set(dupKey, ms)

    if (eventKind === 'IN') {
      const prevLoc = lastLoc.get(uqKey)
      if (
        prevLoc &&
        prevLoc.toUpperCase() !== locator.toUpperCase() &&
        prevLoc.toUpperCase() !== 'OUT'
      ) {
        eventKind = 'MOVE'
        keterangan = `MOVE dari ${prevLoc} ke ${locator}`
        meta.movingCount++
      }
    } else if (eventKind === 'MOVE') {
      meta.movingCount++
    }

    if (locator) {
      lastLoc.set(uqKey, locator)
    }

    meta.keptCount++
    scanRows.push({
      id: entry.id,
      part,
      qty,
      unique,
      locator,
      sourceLocator,
      occurredAt: new Date(ms).toISOString(),
      occurredMs: ms,
      timeText: formatWibDateTime(ms),
      shift,
      eventKind,
      keterangan,
      source: 'log_entry',
    })
  }

  // Merge RE print logs (public.labels prioritized) with log_entry RE candidates,
  // deduplicated by uppercase unique_code so each printed RE label is counted once.
  const reByUnique = new Map<string, ValidationTrxRow>()
  const sortedLabels = [...reLabelRows].sort(
    (a, b) => toMs(a.event_at) - toMs(b.event_at)
  )

  for (const label of sortedLabels) {
    const status = String(label.print_status ?? 'created').trim().toLowerCase()
    if (status === 'cancelled') continue
    if (String(label.mode ?? '').trim().toUpperCase() !== 'RE') continue

    const unique = String(label.unique_code ?? '').trim()
    if (!unique) continue
    const uqKey = unique.toUpperCase()
    if (reByUnique.has(uqKey)) continue

    const ms = toMs(label.event_at)
    if (!Number.isFinite(ms)) continue
    const shift = getShiftFromMs(ms, startMs)
    if (!shift) continue

    reByUnique.set(uqKey, {
      id: label.id,
      part: String(label.part ?? '').trim().toUpperCase(),
      qty: toQty(label.qty),
      unique,
      locator: 'RE',
      sourceLocator: String(label.station_code ?? '').trim(),
      occurredAt: new Date(ms).toISOString(),
      occurredMs: ms,
      timeText: formatWibDateTime(ms),
      shift,
      eventKind: 'RE',
      keterangan: 'RE',
      source: 'labels',
    })
  }

  for (const candidate of reCandidates) {
    const uqKey = candidate.unique.toUpperCase()
    if (reByUnique.has(uqKey)) continue
    reByUnique.set(uqKey, candidate)
  }

  const reRows = [...reByUnique.values()]
  for (const r of reRows) {
    const meta = metaByShift.get(r.shift)
    if (meta) {
      meta.reCount++
      meta.keptCount++
    }
  }

  const shiftSet = new Set<ShiftNumber>(requestedShifts)
  const rows = [...scanRows, ...reRows]
    .filter((r) => shiftSet.has(r.shift))
    .sort((a, b) => a.occurredMs - b.occurredMs || a.id.localeCompare(b.id))

  const primaryShift = requestedShifts[0] ?? 1
  return {
    date,
    weekEnding: getWeekEndingSaturday(date, primaryShift),
    requestedShifts,
    shiftsMeta,
    rows,
  }
}

