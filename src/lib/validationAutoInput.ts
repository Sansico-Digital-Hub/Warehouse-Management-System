import type { ValidationShiftNumber } from './api'
import { getWeekEndingSaturday, pad2, shiftDateMinusOne } from './validationEngine'

const MON_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const MON_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
]

const TALLY_FILE_RE = /^(?:tally[\s_-]*sheet|week)(?![a-z])/i
const DB_NAME = 'wms_validation_auto'
const STORE_NAME = 'h'

type RootKey = 'rekap' | 'tally' | 'monitoring'

interface FsHandle {
  readonly kind: 'file' | 'directory'
  readonly name: string
}

interface FsFileHandle extends FsHandle {
  readonly kind: 'file'
  getFile(): Promise<File>
}

interface FsDirHandle extends FsHandle {
  readonly kind: 'directory'
  entries(): AsyncIterableIterator<[string, FsFileHandle | FsDirHandle]>
  getDirectoryHandle(name: string): Promise<FsDirHandle>
  getFileHandle(name: string): Promise<FsFileHandle>
  queryPermission(descriptor: { mode: 'read' }): Promise<PermissionState>
  requestPermission(descriptor: { mode: 'read' }): Promise<PermissionState>
}

type WindowWithPicker = Window & {
  showDirectoryPicker?: (options?: {
    id?: string
    mode?: 'read'
  }) => Promise<FsDirHandle>
}

export function isAutoInputSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithPicker).showDirectoryPicker === 'function'
  )
}

function monAlt(m: number): string {
  return [
    ...new Set([
      MON_EN[m],
      MON_ID[m],
      MON_EN[m].slice(0, 3),
      MON_ID[m].slice(0, 3),
    ]),
  ].join('|')
}

function monRe(m: number): RegExp {
  return new RegExp(`(^|[^a-z])(${monAlt(m)})|^\\s*0?${m + 1}(?!\\d)`, 'i')
}

function parseYmd(dateStr: string): { y: number; m: number; d: number } {
  const [y, m, d] = dateStr.split('-').map(Number)
  return { y, m, d }
}

function dstr(dateStr: string): string {
  const { y, m, d } = parseYmd(dateStr)
  return `${pad2(d)}-${pad2(m)}-${y}`
}

/** 2 = full date match, 1 = "WE <day>" match, 0 = no match */
function matchDate(name: string, dateStr: string): 0 | 1 | 2 {
  const { y: Y, m: M, d: D } = parseYmd(dateStr)
  const s = name.replace(/\.[^.]+$/, '')
  let m: RegExpExecArray | null
  let re = /(?<!\d)(?=(\d{1,2})\s*[._\-\/ ]\s*(\d{1,2})\s*[._\-\/ ]\s*(\d{2,4}))/g
  while ((m = re.exec(s))) {
    let y = Number(m[3])
    if (y < 100) y += 2000
    if (Number(m[1]) === D && Number(m[2]) === M && y === Y) return 2
    re.lastIndex++
  }
  re = /(?<!\d)(?=(\d{4})\s*[._\-\/]\s*(\d{1,2})\s*[._\-\/]\s*(\d{1,2}))/g
  while ((m = re.exec(s))) {
    if (Number(m[1]) === Y && Number(m[2]) === M && Number(m[3]) === D) return 2
    re.lastIndex++
  }
  const c = s.match(/(^|\D)(\d{2})(\d{2})(\d{4})(\D|$)/)
  if (c && Number(c[2]) === D && Number(c[3]) === M && Number(c[4]) === Y) return 2
  if (new RegExp(`(^|\\D)0?${D}\\s*[-_.\\s]?\\s*(${monAlt(M - 1)})`, 'i').test(s)) {
    return 2
  }
  if (new RegExp(`(^|[^a-z])(we|week\\s*ending)[\\s._\\-]*0?${D}(?!\\d)`, 'i').test(s)) {
    return 1
  }
  return 0
}

function dbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function dbDo<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await dbOpen()
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE_NAME, mode).objectStore(STORE_NAME))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function forget(key: RootKey): Promise<void> {
  try {
    await dbDo('readwrite', (store) => store.delete(key))
  } catch {
    // ignore storage failures
  }
}

async function getRoot(key: RootKey, label: string): Promise<FsDirHandle> {
  let handle: FsDirHandle | undefined
  try {
    handle = await dbDo<FsDirHandle | undefined>('readonly', (store) => store.get(key))
  } catch {
    handle = undefined
  }

  if (handle) {
    try {
      let perm = await handle.queryPermission({ mode: 'read' })
      if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'read' })
      if (perm === 'granted') return handle
    } catch {
      // fall through to directory picker
    }
  }

  if (
    !window.confirm(
      `Pilih folder: ${label}\n\nKlik OK untuk membuka jendela pemilih folder.`
    )
  ) {
    const err = new Error('Dibatalkan.')
    err.name = 'AbortError'
    throw err
  }

  const picker = (window as WindowWithPicker).showDirectoryPicker
  if (!picker) {
    throw new Error(
      'Browser ini tidak mendukung akses folder. Gunakan Chrome atau Edge.'
    )
  }

  const picked = await picker({ id: key, mode: 'read' })
  try {
    await dbDo('readwrite', (store) => store.put(picked, key))
  } catch {
    // ignore storage failures
  }
  return picked
}

async function subDir(dir: FsDirHandle, name: string): Promise<FsDirHandle | null> {
  try {
    return await dir.getDirectoryHandle(name)
  } catch {
    return null
  }
}

async function fileIn(dir: FsDirHandle, name: string): Promise<FsFileHandle | null> {
  try {
    return await dir.getFileHandle(name)
  } catch {
    return null
  }
}

async function listDir(
  dir: FsDirHandle
): Promise<Array<{ n: string; h: FsFileHandle | FsDirHandle }>> {
  const out: Array<{ n: string; h: FsFileHandle | FsDirHandle }> = []
  for await (const [n, h] of dir.entries()) {
    out.push({ n, h })
  }
  return out
}

async function collectExcel(
  dir: FsDirHandle,
  depth: number,
  out: Array<{ n: string; h: FsFileHandle }>
): Promise<void> {
  for (const e of await listDir(dir)) {
    if (e.h.kind === 'file') {
      if (/\.xls[xm]?$/i.test(e.n) && !e.n.startsWith('~$')) {
        out.push({ n: e.n, h: e.h })
      }
    } else if (depth > 0) {
      await collectExcel(e.h, depth - 1, out)
    }
  }
}

async function resolveDir(h: FsDirHandle, name: string): Promise<FsDirHandle | null> {
  if (h.name.toLowerCase() === name.toLowerCase()) return h
  return subDir(h, name)
}

async function findDirDeep(
  h: FsDirHandle,
  name: string,
  depth: number
): Promise<FsDirHandle | null> {
  if (h.name.toLowerCase() === name.toLowerCase()) return h
  if (depth <= 0) return null
  const direct = await subDir(h, name)
  if (direct) return direct
  for (const e of await listDir(h)) {
    if (e.h.kind === 'directory') {
      const found = await findDirDeep(e.h, name, depth - 1)
      if (found) return found
    }
  }
  return null
}

async function findTabIn(mon: FsDirHandle): Promise<File | null> {
  const direct = await fileIn(mon, 'Tab In.xlsx')
  if (direct) return direct.getFile()
  const match = (await listDir(mon)).find(
    (x) => x.h.kind === 'file' && /^tab[\s_-]*in\.xls[xm]?$/i.test(x.n)
  )
  return match && match.h.kind === 'file' ? match.h.getFile() : null
}

async function findIdTag(
  rekap: FsDirHandle,
  satDateStr: string,
  nowDateStr: string
): Promise<File> {
  const satY = parseYmd(satDateStr).y
  const nowY = parseYmd(nowDateStr).y
  const yrs = [...new Set([satY, nowY])]
  const top = await listDir(rekap)
  let yd: FsDirHandle | null = null
  for (const y of yrs) {
    const e = top.find((x) => x.h.kind === 'directory' && x.n.includes(String(y)))
    if (e && e.h.kind === 'directory') {
      yd = e.h
      break
    }
  }
  if (!yd) {
    throw new Error(
      `Folder tahun ${yrs[0]} tidak ditemukan di 01 REKAP SJ 480 DATA ENTRY FG.`
    )
  }

  let idd = await subDir(yd, 'ID TAG')
  if (!idd) {
    const e = (await listDir(yd)).find(
      (x) => x.h.kind === 'directory' && /id\s*[-_]?\s*tag/i.test(x.n)
    )
    idd = e && e.h.kind === 'directory' ? e.h : null
  }
  if (!idd) throw new Error(`Folder ID TAG tidak ditemukan di ${yd.name}.`)

  const satM = parseYmd(satDateStr).m - 1
  const nowM = parseYmd(nowDateStr).m - 1
  const months = [...new Set([satM, nowM])]
  const ents = await listDir(idd)
  const cands: Array<{ n: string; h: FsFileHandle }> = []

  for (const m of months) {
    const re = monRe(m)
    for (const e of ents) {
      if (e.h.kind === 'directory' && re.test(e.n)) {
        await collectExcel(e.h, 2, cands)
      }
    }
  }
  for (const e of ents) {
    if (e.h.kind === 'file' && /\.xls[xm]?$/i.test(e.n) && !e.n.startsWith('~$')) {
      cands.push({ n: e.n, h: e.h })
    }
  }

  const hits = cands
    .map((c) => ({ c, s: matchDate(c.n, satDateStr) }))
    .filter((x) => x.s > 0)
  if (!hits.length) {
    throw new Error(
      `File ID Tag untuk Week Ending ${dstr(satDateStr)} tidak ditemukan. File yang terlihat: ${
        cands.slice(0, 8).map((c) => c.n).join(', ') || 'tidak ada'
      }`
    )
  }

  const topScore = Math.max(...hits.map((x) => x.s))
  let best: File | null = null
  for (const x of hits.filter((h) => h.s === topScore)) {
    const f = await x.c.h.getFile()
    if (!best || f.lastModified > best.lastModified) best = f
  }
  return best!
}

const tallyPriority = (n: string) => (/^tally[\s_-]*sheet(?![a-z])/i.test(n) ? 2 : 1)

async function findTally(root: FsDirHandle, satDateStr: string): Promise<File> {
  const cands: Array<{ n: string; h: FsFileHandle }> = []
  await collectExcel(root, 3, cands)
  const hits = cands
    .filter((c) => TALLY_FILE_RE.test(c.n))
    .map((c) => ({ c, s: matchDate(c.n, satDateStr), p: tallyPriority(c.n) }))
    .filter((x) => x.s > 0)

  if (!hits.length) {
    if (!cands.some((c) => TALLY_FILE_RE.test(c.n))) await forget('tally')
    throw new Error(
      `File Tally Sheet untuk Week Ending ${dstr(satDateStr)} tidak ditemukan. File yang terlihat: ${
        cands
          .filter((c) => TALLY_FILE_RE.test(c.n))
          .slice(0, 8)
          .map((c) => c.n)
          .join(', ') || 'tidak ada'
      }`
    )
  }

  const topScore = Math.max(...hits.map((x) => x.s))
  const topHits = hits.filter((x) => x.s === topScore)
  const bestP = Math.max(...topHits.map((x) => x.p))
  let best: File | null = null
  for (const x of topHits.filter((h) => h.p === bestP)) {
    const f = await x.c.h.getFile()
    if (!best || f.lastModified > best.lastModified) best = f
  }
  return best!
}

export async function resetAutoInputPaths(mode: 'in' | 'out'): Promise<void> {
  if (mode === 'in') {
    await forget('rekap')
    await forget('monitoring')
  } else {
    await forget('tally')
    await forget('monitoring')
  }
}

export async function autoLoadInMasters(
  dateStr: string,
  shift: ValidationShiftNumber
): Promise<{ tagFile: File; tabInFile: File | null }> {
  if (!isAutoInputSupported()) {
    throw new Error(
      'Browser ini tidak mendukung akses folder. Buka halaman ini di Chrome atau Edge.'
    )
  }
  const sat = getWeekEndingSaturday(dateStr, shift)
  const rHandle = await getRoot('rekap', '01 REKAP SJ 480 DATA ENTRY FG')
  const rekap = await resolveDir(rHandle, '01 REKAP SJ 480 DATA ENTRY FG')
  if (!rekap) {
    await forget('rekap')
    throw new Error(
      'Folder yang dipilih bukan 01 REKAP SJ 480 DATA ENTRY FG. Klik lagi dan pilih ulang.'
    )
  }

  const mHandle = await getRoot(
    'monitoring',
    'Monitoring (berisi Tab In.xlsx)'
  )
  const mon =
    (await resolveDir(mHandle, 'Monitoring')) ??
    (await findDirDeep(mHandle, 'Monitoring', 2)) ??
    mHandle

  const [tagFile, tabInFile] = await Promise.all([
    findIdTag(rekap, sat, dateStr),
    findTabIn(mon),
  ])

  return { tagFile, tabInFile }
}

export async function autoLoadOutMasters(
  dateStr: string
): Promise<{ tallyFile: File; tabInFile: File | null }> {
  if (!isAutoInputSupported()) {
    throw new Error(
      'Browser ini tidak mendukung akses folder. Buka halaman ini di Chrome atau Edge.'
    )
  }
  const tgt = shiftDateMinusOne(dateStr)
  const sat = getWeekEndingSaturday(tgt, 3)

  const tallyRoot = await getRoot(
    'tally',
    'Folder Tally Sheet (berisi file Tally Sheet)'
  )
  const mHandle = await getRoot(
    'monitoring',
    'Monitoring (berisi Tab In.xlsx)'
  )
  const mon =
    (await resolveDir(mHandle, 'Monitoring')) ??
    (await findDirDeep(mHandle, 'Monitoring', 2)) ??
    mHandle

  const [tallyFile, tabInFile] = await Promise.all([
    findTally(tallyRoot, sat),
    findTabIn(mon),
  ])

  return { tallyFile, tabInFile }
}

