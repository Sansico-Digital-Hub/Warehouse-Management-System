export interface MdItemLike {
  item_name: string
  unique_id: string | null
  is_manual?: boolean
  md_date: string | null
}

export const EXPIRED_LABEL = 'Expired'

export const MD_EXPIRY_MONTHS = 3
export const MD_WARNING_MONTHS = 2

export type AlertLevel = 'safe' | 'warning' | 'danger'
export type InspectionCategory = 'md_expired' | 'non_md_old'

const ALERT_RANK: Record<AlertLevel, number> = {
  safe: 0,
  warning: 1,
  danger: 2,
}

const MMYY_TAG_RE = /(?:^|\s)((0[1-9]|1[0-2])(\d{2}))$/

/**
 * Extracts trailing 4-digit MMYY manufacture tag from item_name (e.g. "HXH20-4B12 1026" -> "1026").
 * Falls back to MMYY from md_date for manual items.
 * Numbers shorter/longer than 4 digits or without valid MM (01-12) return null.
 */
export function getMdToken(item: MdItemLike): string | null {
  const match = MMYY_TAG_RE.exec(item.item_name.trim())
  if (match) {
    return match[1]
  }
  if (item.md_date) {
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item.md_date.trim())
    if (isoMatch) {
      return `${isoMatch[2]}${isoMatch[1].slice(-2)}`
    }
  }
  return null
}

/**
 * Formats a date as the 4-digit MMYY manufacture tag used on labels
 * (e.g. Nov 2026 -> "1126").
 */
export function formatMmyy(date = new Date()): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  return `${mm}${String(date.getFullYear()).slice(-2)}`
}

export const MD_TAG_RE = /^(0[1-9]|1[0-2])\d{2}$/

/**
 * Appends a manual MMYY tag to a part name when the part needs MD tracking.
 * Names that already carry a valid trailing MMYY tag are left unchanged.
 * Without a valid manual MMYY tag, returns the trimmed part name without
 * generating an automatic date.
 */
export function withMdSuffix(name: string, needsMd: boolean, mdCode?: string | null): string {
  const trimmed = name.trim()
  if (!needsMd || !trimmed) return trimmed
  if (MMYY_TAG_RE.test(trimmed)) return trimmed
  const cleanMd = (mdCode ?? '').trim()
  if (!MD_TAG_RE.test(cleanMd)) return trimmed
  return `${trimmed} ${cleanMd}`
}

function makeValidDate(year: number, month: number, day: number): Date | null {
  const date = new Date(year, month - 1, day)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null
  }
  return date
}

function parseMdCode(raw: string): Date | null {
  const match = MD_TAG_RE.exec(raw.trim())
  if (!match) return null
  const month = Number(match[1])
  const year = 2000 + Number(raw.trim().slice(2))
  return makeValidDate(year, month, 1)
}

export function parseMdTag(raw: string): Date | null {
  const match = MMYY_TAG_RE.exec(raw.trim())
  if (!match) return null
  return parseMdCode(match[1])
}

function parseIsoDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  return makeValidDate(Number(match[1]), Number(match[2]), Number(match[3]))
}

export function getMdDate(item: MdItemLike, _today = new Date()): Date | null {
  if (item.md_date) {
    const explicit = parseIsoDate(item.md_date)
    if (explicit) return explicit
  }
  return parseMdTag(item.item_name)
}

/**
 * Returns the first day on which the item is considered expired:
 * 3 months after the MD manufacture month (e.g. 1026 -> usable through 12/2026, expired starting 2027-01-01).
 */
export function getMdExpiryDate(item: MdItemLike): Date | null {
  const mdDate = getMdDate(item)
  if (!mdDate) return null
  return new Date(mdDate.getFullYear(), mdDate.getMonth() + MD_EXPIRY_MONTHS, 1)
}

export function getMdUsableUntilDate(item: MdItemLike): Date | null {
  const expiry = getMdExpiryDate(item)
  if (!expiry) return null
  return new Date(expiry.getFullYear(), expiry.getMonth(), 0)
}

export function isExpired(item: MdItemLike, today = new Date()): boolean {
  const expiryDate = getMdExpiryDate(item)
  if (!expiryDate) return false
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  return startOfToday.getTime() >= expiryDate.getTime()
}

function worseAlertLevel(...levels: AlertLevel[]): AlertLevel {
  return levels.reduce<AlertLevel>(
    (worst, level) => (ALERT_RANK[level] > ALERT_RANK[worst] ? level : worst),
    'safe'
  )
}

function addMonthsClamped(date: Date, months: number): Date {
  const next = new Date(date)
  const day = next.getDate()
  next.setDate(1)
  next.setMonth(next.getMonth() + months)
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()
  next.setDate(Math.min(day, lastDay))
  return next
}

function extractMdDates(raw: string | null | undefined): Date[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((part) => parseMdCode(part))
    .filter((date): date is Date => date !== null)
}

function getMdDateAlertLevel(mdDate: Date | null, today: Date): AlertLevel {
  if (!mdDate) return 'safe'
  const expiryDate = new Date(mdDate.getFullYear(), mdDate.getMonth() + MD_EXPIRY_MONTHS, 1)
  const warningDate = new Date(
    expiryDate.getFullYear(),
    expiryDate.getMonth() - MD_WARNING_MONTHS,
    1
  )
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  if (startOfToday.getTime() >= expiryDate.getTime()) return 'danger'
  if (startOfToday.getTime() >= warningDate.getTime()) return 'warning'
  return 'safe'
}

export function getMdAlertLevel(item: MdItemLike, today = new Date()): AlertLevel {
  return getMdDateAlertLevel(getMdDate(item), today)
}

export function getMdAlertLevelFromTokens(
  raw: string | null | undefined,
  today = new Date()
): AlertLevel {
  const levels = extractMdDates(raw).map((mdDate) => getMdDateAlertLevel(mdDate, today))
  return worseAlertLevel(...levels)
}

function parseEntryDate(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function getEntryAlertLevel(
  entryAt: string | Date | null | undefined,
  today = new Date()
): AlertLevel {
  const entered = parseEntryDate(entryAt)
  if (!entered) return 'safe'
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const redDate = addMonthsClamped(entered, 3)
  const redDay = new Date(redDate.getFullYear(), redDate.getMonth(), redDate.getDate())
  if (startOfToday.getTime() >= redDay.getTime()) return 'danger'
  const warningDate = addMonthsClamped(entered, 2)
  const warningDay = new Date(
    warningDate.getFullYear(),
    warningDate.getMonth(),
    warningDate.getDate()
  )
  if (startOfToday.getTime() >= warningDay.getTime()) return 'warning'
  return 'safe'
}

export function getItemAlertLevel(
  item: MdItemLike,
  entryAt: string | Date | null | undefined,
  today = new Date()
): AlertLevel {
  if (getMdDate(item)) return getMdAlertLevel(item, today)
  return getEntryAlertLevel(entryAt, today)
}

export function getItemAlertLevelFromMd(
  md: string | null | undefined,
  entryAt: string | Date | null | undefined,
  today = new Date()
): AlertLevel {
  if (extractMdDates(md).length > 0) return getMdAlertLevelFromTokens(md, today)
  return getEntryAlertLevel(entryAt, today)
}

export function getPivotAlertLevel(
  md: string | null | undefined,
  nonMdEntryAt: string | Date | null | undefined,
  today = new Date()
): AlertLevel {
  return worseAlertLevel(
    getMdAlertLevelFromTokens(md, today),
    getEntryAlertLevel(nonMdEntryAt, today)
  )
}

export function getInspectionCategoryFromMd(
  md: string | null | undefined,
  entryAt: string | Date | null | undefined,
  today = new Date()
): InspectionCategory | null {
  if (extractMdDates(md).length > 0) {
    return getMdAlertLevelFromTokens(md, today) === 'danger' ? 'md_expired' : null
  }
  return getEntryAlertLevel(entryAt, today) === 'danger' ? 'non_md_old' : null
}

export function isManualItem(item: MdItemLike): boolean {
  if (item.is_manual === true) return true
  if (item.is_manual === undefined && item.unique_id === null) return true
  const uniqueId = (item.unique_id ?? '').toUpperCase()
  return (
    uniqueId.startsWith('MANUAL-') ||
    uniqueId.startsWith('-VACUM') ||
    item.item_name.toLowerCase().includes('manual')
  )
}

export function toIsoDate(date: Date): string {
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export function formatMdDate(date: Date | null, includeYear = true): string {
  if (!date) return '-'
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  return includeYear ? `${dd}/${mm}/${date.getFullYear()}` : `${dd}/${mm}`
}

export function formatMdMonth(date: Date | null): string {
  if (!date) return '-'
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  return `${mm}/${date.getFullYear()}`
}
