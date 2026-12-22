import { MD_TAG_RE, withMdSuffix } from './md'
import { parseScan } from './parser'

export type LabelMode = 'Normal' | 'RE'

export interface PrintLabelItemInput {
  part: string
  qty: number
  copies: number
  mode: LabelMode
  needsMd?: boolean
  mdCode?: string | null
  printName?: string
  fromLoc?: string | null
  toLoc?: string | null
  monthLabel?: string | null
}

export interface PlannedLabel extends PrintLabelItemInput {
  uniqueCode: string
  payload: string
  copyIndex: number
}

const STATION_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const UNIQUE_CENTISECOND_MS = 10
let fallbackCompCode: string | null = null

function randomAlphabetCode(length: number): string {
  const bytes = new Uint8Array(length)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  return Array.from(bytes, (byte) => STATION_ALPHABET[byte % STATION_ALPHABET.length]).join('')
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatExcelLabelTimestamp(date: Date): string {
  const rounded = new Date(Math.round(date.getTime() / UNIQUE_CENTISECOND_MS) * UNIQUE_CENTISECOND_MS)
  return (
    pad2(rounded.getFullYear() % 100) +
    pad2(rounded.getMonth() + 1) +
    pad2(rounded.getDate()) +
    pad2(rounded.getHours()) +
    pad2(rounded.getMinutes()) +
    pad2(rounded.getSeconds()) +
    pad2(Math.floor(rounded.getMilliseconds() / UNIQUE_CENTISECOND_MS))
  )
}

export function buildLabelUnique(compName: string, date = new Date()): string {
  const comp = normalizeCompCode(compName) ?? '000000'
  return `${comp}${formatExcelLabelTimestamp(date)}`
}

export function generateLabelUnique(
  existing?: Set<string>,
  date = new Date(),
  compName?: string
): string {
  const comp = compName
    ? (normalizeCompCode(compName) ?? '000000')
    : (fallbackCompCode ??= randomAlphabetCode(6))
  const baseTime = Math.round(date.getTime() / UNIQUE_CENTISECOND_MS) * UNIQUE_CENTISECOND_MS

  for (let attempt = 0; attempt < 10000; attempt += 1) {
    const candidate = buildLabelUnique(comp, new Date(baseTime + attempt * UNIQUE_CENTISECOND_MS))
    if (!existing || !existing.has(candidate)) return candidate
  }

  throw new Error('Unable to generate a unique label code')
}

export function normalizeCompCode(raw: string): string | null {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9-]/g, '')
  if (!/[A-Z0-9]/.test(cleaned)) return null
  return cleaned.slice(-6).padStart(6, '0')
}

export function formatMonthLabel(date = new Date()): string {
  return `${MONTHS[date.getMonth()]}-${String(date.getFullYear()).slice(-2)}`
}

/**
 * The part name as it should appear on a printed label. When the part is
 * flagged for MD tracking, the manual MMYY tag is appended once.
 */
export function labelPartForPrint(
  item: Pick<PrintLabelItemInput, 'part' | 'needsMd' | 'mdCode'>
): string {
  return withMdSuffix(item.part, !!item.needsMd, item.mdCode)
}

export function buildLabelPayload(
  item: Pick<PrintLabelItemInput, 'part' | 'qty'> & { needsMd?: boolean; mdCode?: string | null },
  uniqueCode: string
): string {
  const part = labelPartForPrint(item).toUpperCase()
  return `${part}.${item.qty}.${uniqueCode.trim().toUpperCase()}`
}

export function validatePrintItem(
  item: PrintLabelItemInput,
  availableParts: Array<{ part: string }>
): string | null {
  if (!item.part.trim()) return 'Select a part'
  if (!availableParts.some((part) => part.part === item.part)) {
    return `Part ${item.part} not found in parts_master`
  }
  if (!Number.isInteger(item.qty) || item.qty <= 0) return 'Qty must be a whole number greater than zero'
  if (!Number.isInteger(item.copies) || item.copies < 1 || item.copies > 100) {
    return 'Copies must be between 1 and 100'
  }
  if (item.mode !== 'Normal' && item.mode !== 'RE') return 'Invalid label mode'
  if (item.needsMd) {
    const cleanMd = (item.mdCode ?? '').trim()
    if (!cleanMd) return 'Label MD (MMYY) is required for this part'
    if (!MD_TAG_RE.test(cleanMd)) return 'Label MD must be 4 digits MMYY (e.g. 1026)'
  }
  return null
}

export function buildPrintPlan(
  items: PrintLabelItemInput[],
  existingUniques: Set<string> = new Set<string>(),
  compName?: string
): PlannedLabel[] {
  const rows: PlannedLabel[] = []
  const used = new Set(existingUniques)

  for (const item of items) {
    const printName = labelPartForPrint(item)
    for (let copyIndex = 1; copyIndex <= item.copies; copyIndex += 1) {
      const uniqueCode = generateLabelUnique(used, new Date(), compName)
      used.add(uniqueCode)
      rows.push({
        ...item,
        printName,
        uniqueCode,
        payload: buildLabelPayload(item, uniqueCode),
        copyIndex,
      })
    }
  }

  return rows
}

export function parsePlannedPayload(payload: string) {
  return parseScan(payload)
}
