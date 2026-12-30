/**
 * Data-access layer — all API calls are here, never in components.
 */
import { ApiError, http } from './http'
import type { Database } from './database.types'
import {
  EXPIRED_LABEL,
  getMdToken,
  isExpired,
} from './md'
import type { PlannedLabel } from './label'

// ─── Re-exported types ────────────────────────────────────────────────────────

export type Locator = Database['public']['Tables']['locators']['Row']
export type Item    = Database['public']['Tables']['items']['Row']
export type ItemRelocation = Database['public']['Tables']['item_relocations']['Row']

export interface LocatorSummary {
  id: string
  code: string
  description: string | null
  item_count: number
  distinct_item_count: number
  total_qty: number
  last_item_name: string | null
  last_updated: string
  expired_count: number
  max_capacity: number
  used_capacity: number
  available_capacity: number
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export async function getSession() {
  try {
    return await http.get<{ user: unknown }>('/api/auth/me')
  } catch {
    return null
  }
}

export async function signOut() {
  await http.post<void>('/api/auth/logout', {})
}

// ─── Profiles / admin ─────────────────────────────────────────

export type Profile = Database['public']['Tables']['profiles']['Row']

export async function getProfiles(): Promise<Profile[]> {
  return http.get<Profile[]>('/api/profiles')
}

export async function adminSetUser(
  userId: string,
  approved: boolean,
  role: 'staff' | 'admin' | 'user-desktop' | 'admin-pc' | 'super-admin'
): Promise<void> {
  await http.patch<void>(`/api/profiles/${userId}`, { approved, role })
}

export async function adminSetCompCode(
  userId: string,
  compCode: string
): Promise<string | null> {
  const data = await http.patch<{ compCode: string | null }>(
    `/api/profiles/${userId}/comp-code`,
    { compCode }
  )
  return data.compCode ?? null
}

export async function adminDeleteUser(userId: string): Promise<void> {
  await http.delete<void>(`/api/profiles/${userId}`)
}

export interface VerifiedOperator {
  id: string
  nik: string
  name: string
}

export async function verifyOperatorNik(nik: string): Promise<VerifiedOperator> {
  const data = await http.post<{ operator: VerifiedOperator }>('/api/auth/verify-operator', { nik })
  return data.operator
}

export async function adminCreateUser(input: {
  name: string
  nik: string
  password: string
  role?: Profile['role']
}): Promise<void> {
  await http.post('/api/admin/users', {
    name: input.name,
    nik: input.nik,
    password: input.password,
    role: input.role ?? 'staff',
  })
}

export async function adminDeleteLocator(locatorId: string): Promise<void> {
  await http.post<void>('/api/admin/locators/delete', { locatorId })
}

// ─── Locators ─────────────────────────────────────────────────────────────────

export async function getLocatorSummaries(): Promise<LocatorSummary[]> {
  return http.get<LocatorSummary[]>('/api/locators/summary')
}

export async function getLocatorById(id: string): Promise<Locator | null> {
  try {
    return await http.get<Locator>(`/api/locators/${id}`)
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

export async function getLocatorByCode(code: string): Promise<Locator | null> {
  return http.get<Locator | null>(
    `/api/locators/by-code/${encodeURIComponent(code.toUpperCase().trim())}`
  )
}

export async function createLocator(
  code: string,
  description?: string
): Promise<Locator> {
  return http.post<Locator>('/api/locators', {
    code: code.toUpperCase().trim(),
    description: description ?? null,
  })
}

export async function setLocatorCapacity(
  id: string,
  maxCapacity: number
): Promise<void> {
  await http.patch<void>(`/api/locators/${id}/capacity`, { maxCapacity })
}

export async function softDeleteLocator(id: string): Promise<void> {
  await http.delete<void>(`/api/locators/${id}`)
}

export async function restoreLocator(id: string): Promise<void> {
  await http.post<void>(`/api/locators/${id}/restore`, {})
}

export async function getAllLocators(): Promise<Locator[]> {
  return http.get<Locator[]>('/api/locators')
}

export async function updateLocator(
  id: string,
  code: string,
  description: string | null
): Promise<Locator> {
  return http.patch<Locator>(`/api/locators/${id}`, {
    code: code.toUpperCase().trim(),
    description: description?.trim() || null,
  })
}

// ─── Items ────────────────────────────────────────────────────────────────────

export async function getItemsByLocator(locatorId: string): Promise<Item[]> {
  return http.get<Item[]>(`/api/items/by-locator/${locatorId}`)
}

export async function createItem(
  locatorId: string,
  itemName: string,
  qty: number,
  mdDate: string | null = null,
  uniqueCode: string | null = null,
  operatorNik?: string
): Promise<Item> {
  return http.post<Item>('/api/items/scan', {
    locatorId,
    itemName,
    qty,
    mdDate,
    uniqueCode,
    operatorNik: operatorNik ?? null,
  })
}

export async function updateItemQty(id: string, qty: number): Promise<Item> {
  return http.patch<Item>(`/api/items/${id}`, { qty })
}

export async function softDeleteItem(id: string): Promise<void> {
  await http.delete<void>(`/api/items/${id}`)
}

export async function softDeleteItems(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  await http.post<void>('/api/items/bulk-delete', { ids })
}

export async function restoreItem(id: string): Promise<void> {
  await http.post<void>(`/api/items/${id}/restore`, {})
}

export async function getAllItems(): Promise<
  (Item & { locators: { code: string } | null })[]
> {
  return http.get<(Item & { locators: { code: string } | null })[]>('/api/items/all')
}

export async function updateItem(
  id: string,
  fields: {
    item_name: string
    qty: number
    md_date?: string | null
  }
): Promise<Item> {
  const payload: Record<string, unknown> = {
    item_name: fields.item_name.trim(),
    qty: fields.qty,
  }
  if (fields.md_date !== undefined) payload.md_date = fields.md_date

  return http.patch<Item>(`/api/items/${id}`, payload)
}

export async function findStockByPart(locatorId: string, part: string): Promise<
  (Item & { locators: { id: string; code: string } | null }) | null
> {
  return http.get<(Item & { locators: { id: string; code: string } | null }) | null>(
    '/api/items/find-stock',
    { locator_id: locatorId, part }
  )
}

export interface ActiveItemByUnique {
  source: string
  itemId: string | null
  locatorId: string | null
  locatorCode: string | null
  itemName: string | null
  qty: number | null
  uniqueCode: string
}

interface ActiveItemRow {
  source: string
  item_id: string | null
  locator_id: string | null
  locator_code: string | null
  item_name: string | null
  qty: number | null
  unique_code: string | null
}

export async function findActiveItemByUnique(uniqueCode: string): Promise<ActiveItemByUnique | null> {
  const normalized = uniqueCode.trim().toUpperCase()
  if (!normalized) return null
  const row = await http.get<ActiveItemRow | null>('/api/items/active-by-unique', {
    unique: normalized,
  })
  if (!row) return null
  return {
    source: row.source,
    itemId: row.item_id,
    locatorId: row.locator_id,
    locatorCode: row.locator_code,
    itemName: row.item_name,
    qty: row.qty,
    uniqueCode: row.unique_code ?? normalized,
  }
}

// ─── Export data ──────────────────────────────────────────────────────────────

export interface ExportRow {
  Part: string
  Qty: number
  Unique: string
  Locator: string
  Time: string
  Notes: string
  MD: string
  Status: string
  NIK: string
  'User Name': string
}

const EXPORT_DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
  day: '2-digit',
  month: 'short',
  year: '2-digit',
})

export function formatExportTime(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const parts: Record<string, string> = {}
  for (const part of EXPORT_DATE_FORMAT.formatToParts(date)) {
    parts[part.type] = part.value
  }
  return `${parts.hour}:${parts.minute}:${parts.second} ${parts.dayPeriod} | ${parts.day}-${parts.month}-${parts.year}`
}

export function mapExportRow(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  row: any,
  today = new Date()
): ExportRow {
  const expired = isExpired(row, today)
  const mdToken = getMdToken(row)
  return {
    Part: row.item_name ?? '',
    Qty: row.qty ?? 0,
    Unique: row.unique_id ?? '',
    Locator: row.locators?.code ?? '',
    Time: formatExportTime(row.created_at),
    Notes: row.keterangan ?? '',
    MD: mdToken ?? '',
    Status: expired ? EXPIRED_LABEL : 'Active',
    NIK: row.user_nik ?? '',
    'User Name': row.user_name ?? '',
  }
}

// ─── Outbound & Relocation Operations ─────────────────────────────────────────

export async function relocateItem(params: {
  itemId: string
  toLocatorId: string
  qty: number
  note?: string
  operatorNik?: string
}): Promise<void> {
  await http.post<void>('/api/relocations', {
    itemId: params.itemId,
    toLocatorId: params.toLocatorId,
    qty: params.qty,
    note: params.note || null,
    operatorNik: params.operatorNik ?? null,
  })
}

export async function getRelocationHistory(): Promise<ItemRelocation[]> {
  return http.get<ItemRelocation[]>('/api/relocations/history')
}

export async function getExportData(locatorId?: string): Promise<ExportRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = await http.get<any[]>('/api/items/export', {
    locator_id: locatorId,
  })
  const today = new Date()
  return (data ?? []).map((row) => mapExportRow(row, today))
}

export async function getLogData(params: {
  from?: string
  to?: string
  markDeletedUsers?: boolean
  q?: string
  filters?: Partial<Record<keyof ExportRow, string[]>>
} = {}): Promise<ExportRow[]> {
  interface LogRawResponse {
    standard: Array<Record<string, unknown>>
    throws: Array<Record<string, unknown>>
    throwLogs: Array<{
      payload: Record<string, unknown> | null
      created_by: string | null
    }>
    profiles: Array<{ id: string; nik: string | null; name: string | null }> | null
  }

  const query: Record<string, string | undefined> = {
    from: params.from,
    to: params.to,
    markDeletedUsers: params.markDeletedUsers ? 'true' : undefined,
    q: params.q,
  }
  if (params.filters) {
    for (const [column, values] of Object.entries(params.filters)) {
      if (!values) continue
      const param = column.toLowerCase().replace(/\s+/g, '_')
      query[`filter_${param}`] = JSON.stringify(values)
    }
  }

  const raw = await http.get<LogRawResponse>('/api/items/log-raw', query)

  const isThrowRow = (row: Record<string, unknown>) =>
    String(row.keterangan ?? '').trim().toUpperCase() === 'THROW'
  const eventTime = (row: Record<string, unknown>) =>
    String((isThrowRow(row) ? row.updated_at : row.created_at) ?? '')

  const byId = new Map<string, Record<string, unknown>>()
  for (const row of [...(raw.standard ?? []), ...(raw.throws ?? [])]) {
    byId.set(String(row.id), row)
  }

  const rows = Array.from(byId.values()).sort(
    (a, b) => new Date(eventTime(b)).getTime() - new Date(eventTime(a)).getTime()
  )

  const actorKey = (value: unknown) => String(value ?? '').trim().toUpperCase()

  interface ThrowActor {
    nik: string
    name: string
    userId: string
  }

  const throwActorByKey = new Map<string, ThrowActor>()
  const throwActorIds = new Set<string>()
  const throwLogs = raw.throwLogs ?? []

  for (const entry of throwLogs) {
    const payload = entry.payload ?? {}
    const key = actorKey(payload.unique_code || payload.part)
    if (!key) continue
    const createdBy = String(entry.created_by ?? '').trim()
    if (createdBy) throwActorIds.add(createdBy)
    if (!throwActorByKey.has(key)) {
      throwActorByKey.set(key, {
        nik: String(payload.user_nik ?? '').trim(),
        name: String(payload.user_name ?? '').trim(),
        userId: createdBy,
      })
    }
  }

  const throwActorById = new Map<string, { nik: string; name: string }>()
  for (const profile of raw.profiles ?? []) {
    if (!profile) continue
    throwActorById.set(String(profile.id), {
      nik: String(profile.nik ?? '').trim(),
      name: String(profile.name ?? '').trim(),
    })
  }

  for (const actor of throwActorByKey.values()) {
    if (actor.nik && actor.name) continue
    const profile = actor.userId ? throwActorById.get(actor.userId) : undefined
    if (!profile) continue
    if (!actor.nik) actor.nik = profile.nik
    if (!actor.name) actor.name = profile.name
  }

  const today = new Date()

  let activeNiks: Set<string> | null = null
  if (params.markDeletedUsers && raw.profiles) {
    activeNiks = new Set(
      raw.profiles
        .map((profile) => String(profile.nik ?? '').trim().toUpperCase())
        .filter(Boolean)
    )
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return rows.map((row) => {
    const mapped = mapExportRow(row, today)
    mapped.Time = formatExportTime(eventTime(row))
    const note = String(mapped.Notes ?? '').trim()

    if (!note) {
      mapped.Notes = 'IN'
    } else if (note.toUpperCase() === 'THROW') {
      const reason = String(row.throw_reason ?? '').trim()
      mapped.Notes = reason ? `THROW: ${reason}` : 'THROW'
    }

    if (isThrowRow(row)) {
      const key = actorKey(row.unique_id || row.item_name)
      const actor = key ? throwActorByKey.get(key) : undefined
      if (actor) {
        if (actor.nik) mapped.NIK = actor.nik
        if (actor.name) mapped['User Name'] = actor.name
      }
    }

    const nik = String(mapped.NIK ?? '').trim().toUpperCase()
    if (activeNiks && nik && !activeNiks.has(nik)) {
      mapped.Status = 'Non-Active'
    }

    return mapped
  })
}

export async function getLogFacets(column: keyof ExportRow): Promise<string[]> {
  const param = column.toLowerCase().replace(/\s+/g, '_')
  return http.get<string[]>('/api/items/log-facets', { column: param })
}

export interface InventoryListingRow {
  id: string
  locator: string
  part: string
  description: string
  qty: number
  keterangan: string
  md: string
  unique_code: string
  time: string
  time_at: string
}

interface InventoryListingRaw {
  id: string
  locator: string | null
  part: string | null
  description: string | null
  qty: number | null
  keterangan: string | null
  md_date: string | null
  unique_code: string | null
  created_at: string
}

export interface InventoryListingParams {
  scope?: 'recent' | 'full'
  from?: string
  q?: string
  filters?: Partial<Record<'locator' | 'part' | 'description' | 'qty' | 'md' | 'time', string[]>>
}

export interface InventoryTotals {
  total_items: number
  total_qty: number
}

export async function getInventoryListing(
  params: InventoryListingParams = {}
): Promise<InventoryListingRow[]> {
  const query: Record<string, string | undefined> = {
    scope: params.scope,
    from: params.from,
    q: params.q,
  }
  if (params.filters) {
    for (const [column, values] of Object.entries(params.filters)) {
      if (!values) continue
      query[`filter_${column}`] = JSON.stringify(values)
    }
  }
  const rows = await http.get<InventoryListingRaw[]>('/api/inventory/listing', query)
  return rows.map((row) => ({
    id: row.id,
    locator: row.locator ?? '',
    part: row.part ?? '',
    description: row.description ?? '',
    qty: row.qty ?? 0,
    keterangan: row.keterangan ?? '',
    md:
      getMdToken({
        item_name: row.part ?? '',
        unique_id: row.unique_code ?? null,
        md_date: row.md_date ?? null,
      }) ?? '',
    unique_code: row.unique_code ?? '',
    time: formatExportTime(row.created_at),
    time_at: row.created_at,
  }))
}

export interface InventoryGroupedRow {
  id: string
  locator: string
  part: string
  description: string
  qty: number
  item_ids: string[]
  md: string
  created_at: string
  non_md_first_in_at: string | null
}

interface InventoryGroupedRaw {
  id: string
  locator: string | null
  part: string | null
  description: string | null
  qty: number | string | null
  item_ids: string[] | null
  md: string | null
  created_at: string
  non_md_first_in_at: string | null
}

export interface InventoryGroupedParams {
  q?: string
  filters?: Partial<Record<'locator' | 'part' | 'description' | 'qty', string[]>>
}

export async function getGroupedInventoryListing(
  params: InventoryGroupedParams = {}
): Promise<InventoryGroupedRow[]> {
  const query: Record<string, string | undefined> = {
    scope: 'full',
    grouped: 'true',
    q: params.q,
  }
  if (params.filters) {
    for (const [column, values] of Object.entries(params.filters)) {
      if (!values) continue
      query[`filter_${column}`] = JSON.stringify(values)
    }
  }
  const rows = await http.get<InventoryGroupedRaw[]>('/api/inventory/listing', query)
  return rows.map((row) => ({
    id: row.id,
    locator: row.locator ?? '',
    part: row.part ?? '',
    description: row.description ?? '',
    qty: Number(row.qty ?? 0),
    item_ids: Array.isArray(row.item_ids) ? row.item_ids : [],
    md: row.md ?? '',
    created_at: row.created_at,
    non_md_first_in_at: row.non_md_first_in_at ?? null,
  }))
}

export async function getInventoryTotals(): Promise<InventoryTotals> {
  const totals = await http.get<InventoryTotals>('/api/inventory/listing-totals')
  return {
    total_items: Number(totals?.total_items ?? 0),
    total_qty: Number(totals?.total_qty ?? 0),
  }
}

export async function getInventoryFacets(
  column: 'locator' | 'part' | 'description' | 'qty' | 'md' | 'time',
  options?: { grouped?: boolean }
): Promise<string[]> {
  return http.get<string[]>('/api/inventory/listing-facets', {
    column,
    grouped: options?.grouped ? 'true' : undefined,
  })
}

const PIVOT_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  year: '2-digit',
})

function formatPivotDate(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return PIVOT_DATE_FORMAT.format(date).replace('Sept', 'Sep')
}

export interface InventoryPivotRow {
  locator: string
  qty: number
  md: string
  first_in_at: string
  first_in_display: string
  non_md_first_in_at: string | null
}

interface InventoryPivotRaw {
  locator: string | null
  qty: number | string | null
  md?: string | null
  first_in_at: string
  non_md_first_in_at?: string | null
}

export async function getInventoryPivot(
  part: string,
  options?: { exact?: boolean }
): Promise<InventoryPivotRow[]> {
  const trimmed = part.trim()
  if (!trimmed) return []
  const rows = await http.get<InventoryPivotRaw[]>('/api/inventory/pivot', {
    part: trimmed,
    exact: options?.exact ? 'true' : undefined,
  })
  return rows.map((row) => ({
    locator: row.locator ?? '-',
    qty: Number(row.qty ?? 0),
    md: row.md ?? '',
    first_in_at: row.first_in_at,
    first_in_display: formatPivotDate(row.first_in_at),
    non_md_first_in_at: row.non_md_first_in_at ?? null,
  }))
}

export interface InventoryPivotLocatorRow {
  part: string
  qty: number
  md: string
  first_in_at: string
  first_in_display: string
  non_md_first_in_at: string | null
}

interface InventoryPivotLocatorRaw {
  part: string | null
  qty: number | string | null
  md?: string | null
  first_in_at: string
  non_md_first_in_at?: string | null
}

export async function getInventoryPivotByLocator(
  locator: string
): Promise<InventoryPivotLocatorRow[]> {
  const trimmed = locator.trim()
  if (!trimmed) return []
  const rows = await http.get<InventoryPivotLocatorRaw[]>(
    '/api/inventory/pivot-locator',
    { locator: trimmed }
  )
  return rows.map((row) => ({
    part: row.part ?? '-',
    qty: Number(row.qty ?? 0),
    md: row.md ?? '',
    first_in_at: row.first_in_at,
    first_in_display: formatPivotDate(row.first_in_at),
    non_md_first_in_at: row.non_md_first_in_at ?? null,
  }))
}

export interface InventoryPivotItemRow {
  id: string
  part: string
  qty: number
  md: string
  first_in_at: string
  first_in_display: string
}

interface InventoryPivotItemRaw {
  id: string
  part: string | null
  qty: number | string | null
  md?: string | null
  first_in_at: string
}

export async function getInventoryPivotItems(params: {
  part: string
  locator: string
  exact?: boolean
}): Promise<InventoryPivotItemRow[]> {
  const part = params.part.trim()
  const locator = params.locator.trim()
  if (!part || !locator) return []
  const rows = await http.get<InventoryPivotItemRaw[]>(
    '/api/inventory/pivot-items',
    {
      part,
      locator,
      exact: params.exact ? 'true' : undefined,
    }
  )
  return rows.map((row) => ({
    id: row.id,
    part: row.part ?? '-',
    qty: Number(row.qty ?? 0),
    md: row.md ?? '',
    first_in_at: row.first_in_at,
    first_in_display: formatPivotDate(row.first_in_at),
  }))
}

export interface InventoryPivotSuggestion {
  part: string
  description: string
  total_qty: number
  locator_count: number
  kind: 'part' | 'locator'
}

interface InventoryPivotSuggestionRaw {
  part: string | null
  description: string | null
  total_qty: number | string | null
  locator_count: number | string | null
  kind?: string | null
}

export async function getInventoryPivotSuggestions(
  q: string
): Promise<InventoryPivotSuggestion[]> {
  const trimmed = q.trim()
  if (!trimmed) return []
  const rows = await http.get<InventoryPivotSuggestionRaw[]>(
    '/api/inventory/pivot-suggestions',
    { q: trimmed }
  )
  return rows.map((row) => ({
    part: row.part ?? '',
    description: row.description ?? 'na',
    total_qty: Number(row.total_qty ?? 0),
    locator_count: Number(row.locator_count ?? 0),
    kind: row.kind === 'locator' ? 'locator' : 'part',
  }))
}

export async function markItemThrow(itemId: string, note?: string): Promise<string> {
  const result = await http.post<string | null>('/api/items/throw', {
    itemId,
    note: note ?? null,
  })
  return result ?? ''
}

export async function bulkMarkItemsThrow(
  ids: string[],
  reason: string,
  operatorNik?: string
): Promise<number> {
  if (ids.length === 0) return 0
  const CHUNK_SIZE = 1000
  let total = 0
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE)
    const result = await http.post<{ count: number }>('/api/items/bulk-throw', {
      ids: chunk,
      reason,
      operatorNik: operatorNik ?? null,
    })
    total += result?.count ?? chunk.length
  }
  return total
}

export interface LogRow {
  id: string
  part: string
  qty: number
  unique: string
  locator: string
  time: string
  status: string
  week: string
}

interface LogRowRaw {
  id: string
  part: string | null
  qty: number | null
  unique: string | null
  locator: string | null
  time: string | null
  status: string
  week: string
}

export async function getLogRows(params?: {
  from?: string
  to?: string
}): Promise<LogRow[]> {
  const rows = await http.get<LogRowRaw[]>('/api/logs/rows', {
    from: params?.from,
    to: params?.to,
  })
  return rows.map((row) => ({
    id: row.id,
    part: row.part ?? '',
    qty: row.qty ?? 0,
    unique: row.unique ?? '',
    locator: row.locator ?? '',
    time: row.time ?? '',
    status: row.status,
    week: row.week,
  }))
}

export interface MonitoringEventRow {
  operational_date: string
  shift: number
  event_type: 'IN' | 'MOVE' | 'OUT' | 'RE' | 'THROW'
  total_qty: number
  total_events: number
}

interface MonitoringEventRaw {
  operational_date: string
  shift: number | string
  event_type: MonitoringEventRow['event_type']
  total_qty: number | string | null
  total_events: number | string | null
}

function normalizeOperationalDate(value: string): string {
  const trimmed = value.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  const parsed = new Date(trimmed)
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getFullYear()
    const month = String(parsed.getMonth() + 1).padStart(2, '0')
    const day = String(parsed.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }
  return trimmed.slice(0, 10)
}

export async function getMonitoringEvents(params: {
  from: string
  to: string
}): Promise<MonitoringEventRow[]> {
  const rows = await http.get<MonitoringEventRaw[]>('/api/logs/monitoring', {
    from: params.from,
    to: params.to,
  })
  return rows.map((row) => ({
    operational_date: normalizeOperationalDate(String(row.operational_date ?? '')),
    shift: Number(row.shift),
    event_type: row.event_type,
    total_qty: Number(row.total_qty ?? 0),
    total_events: Number(row.total_events ?? 0),
  }))
}

export interface PartMaster {
  part: string
  description: string | null
  color: string | null
  qty: number
  from_loc: string | null
  to_loc: string | null
  packing: string | null
  workcentre: string | null
  countpoint: boolean
  include: boolean
  needs_md: boolean
}

export async function getPartsMaster(): Promise<PartMaster[]> {
  return http.get<PartMaster[]>('/api/parts-master')
}

// ─── Barcode data (printable parts) ───────────────────────────────────────────
// Backed by `parts_master`: only parts listed here can be printed as barcode.
// `qty` is the default quantity used by the Create Labels page.

export interface BarcodeDataRow {
  part: string
  description: string | null
  qty: number
  needs_md: boolean
}

export interface BarcodeDataInput {
  part: string
  description: string | null
  qty: number
}

export async function getBarcodeData(): Promise<BarcodeDataRow[]> {
  return http.get<BarcodeDataRow[]>('/api/barcode-data')
}

export async function setBarcodeDataNeedsMd(part: string, needsMd: boolean): Promise<void> {
  await http.patch<void>('/api/barcode-data/needs-md', { part, needsMd })
}

export async function createBarcodeData(input: BarcodeDataInput): Promise<void> {
  await http.post<void>('/api/barcode-data', {
    part: input.part.trim().toUpperCase(),
    description: input.description?.trim() || null,
    qty: input.qty,
  })
}

export async function updateBarcodeData(input: BarcodeDataInput): Promise<void> {
  await http.put<void>('/api/barcode-data', {
    part: input.part,
    description: input.description?.trim() || null,
    qty: input.qty,
  })
}

export async function deleteBarcodeData(part: string): Promise<void> {
  await http.post<void>('/api/barcode-data/delete', { part })
}

export async function upsertBarcodeData(rows: BarcodeDataInput[]): Promise<number> {
  if (rows.length === 0) return 0
  const result = await http.post<{ count: number }>('/api/barcode-data/upsert', {
    rows: rows.map((row) => ({
      part: row.part.trim().toUpperCase(),
      description: row.description?.trim() || null,
      qty: row.qty,
    })),
  })
  return result?.count ?? rows.length
}

export type PrintLabelRecord = Database['public']['Tables']['labels']['Row']

export async function createPrintLabels(params: {
  stationCode: string
  items: PlannedLabel[]
}): Promise<PrintLabelRecord[]> {
  const items = params.items.map((item) => ({
    part: item.part,
    print_name: item.printName ?? item.part,
    qty: item.qty,
    mode: item.mode,
    unique_code: item.uniqueCode,
    payload: item.payload,
    month_label: item.monthLabel ?? null,
    from_loc: item.fromLoc ?? null,
    to_loc: item.toLoc ?? null,
  }))
  return http.post<PrintLabelRecord[]>('/api/labels/print', {
    stationCode: params.stationCode,
    items,
  })
}

export async function getLabelByPart(part: string): Promise<PrintLabelRecord | null> {
  return http.get<PrintLabelRecord | null>('/api/labels/by-part', { part })
}

/**
 * Returns the unique codes that already exist in `labels` within the given
 * time window (used to screen newly generated codes before printing).
 */
export async function findRecentLabelUniques(
  uniqueCodes: string[],
  since: string
): Promise<Set<string>> {
  const codes = [...new Set(uniqueCodes.map((code) => code.trim().toUpperCase()).filter(Boolean))]
  if (codes.length === 0) return new Set()

  const rows = await http.post<Array<{ unique_code: string }>>(
    '/api/labels/recent-uniques',
    { codes, since }
  )
  return new Set(
    (rows ?? []).map((row) => String(row.unique_code ?? '').trim().toUpperCase()).filter(Boolean)
  )
}

export interface PrintLogRow {
  id: string
  part: string
  qty: number
  mode: 'Normal' | 'RE'
  unique_code: string
  station_code: string | null
  created_at: string
  printed_at: string | null
}

export async function getPrintLog(params: {
  from?: string
  to?: string
} = {}): Promise<PrintLogRow[]> {
  return http.get<PrintLogRow[]>('/api/labels/print-log', {
    from: params.from,
    to: params.to,
  })
}

export async function updatePrintLabelStatus(
  batchId: string,
  printerName: string,
  failedUniqueCodes: string[]
): Promise<void> {
  await http.patch<void>('/api/labels/print-status', {
    batchId,
    printerName,
    failedUniqueCodes,
  })
}

export interface PendingScanInput {
  locator: string
  locatorId?: string | null
  part: string
  description?: string | null
  qty: number
  partCode: string
  mode?: string | null
  parseVersion?: 'canonical' | 'legacy'
  labelId?: string | null
}

export async function createPendingScan(params: PendingScanInput): Promise<string> {
  const id = await http.post<string | null>('/api/scan/pending', {
    locator: params.locator,
    locatorId: params.locatorId ?? null,
    part: params.part,
    description: params.description ?? null,
    qty: params.qty,
    partCode: params.partCode,
    mode: params.mode ?? null,
    parseVersion: params.parseVersion ?? 'canonical',
    labelId: params.labelId ?? null,
  })
  return id ?? ''
}

export async function submitPendingScan(pendingId: string): Promise<string | null> {
  return http.post<string | null>('/api/scan/submit', { pendingId })
}

export interface SubmitOutScanInput {
  part: string
  qty: number
  unique?: string | null
  locatorId?: string | null
}

export async function submitOutScan(params: SubmitOutScanInput): Promise<string> {
  const id = await http.post<string | null>('/api/outbound/scan', {
    part: params.part,
    qty: params.qty,
    unique: params.unique ?? null,
    locatorId: params.locatorId ?? null,
  })
  return id ?? ''
}

export interface OutScanBatchResult {
  index: number
  ok: boolean
  id?: string | null
  error?: string
  code?: string
}

export async function submitOutScanBatch(
  items: SubmitOutScanInput[],
  operatorNik?: string
): Promise<OutScanBatchResult[]> {
  if (items.length === 0) return []
  const result = await http.post<{ results: OutScanBatchResult[] }>(
    '/api/outbound/scan-batch',
    { items, operatorNik: operatorNik ?? null }
  )
  return result?.results ?? []
}

// ─── Validation (ID Tag / Tally Sheet vs DB logs) ────────────────────────────

export type ValidationShiftNumber = 1 | 2 | 3

export type ValidationEventKind =
  | 'IN'
  | 'MOVE'
  | 'OUT'
  | 'OUT PREPARE'
  | 'RE'
  | 'THROW'

export type ValidationShiftStatus = 'completed' | 'running' | 'upcoming'

export interface ValidationShiftMeta {
  shift: ValidationShiftNumber
  startIso: string
  endIso: string
  weekEnding: string
  status: ValidationShiftStatus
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
  shift: ValidationShiftNumber
  eventKind: ValidationEventKind
  keterangan: string
  source: 'log_entry' | 'labels'
}

export interface ValidationTrxResponse {
  date: string
  weekEnding: string
  requestedShifts: ValidationShiftNumber[]
  shiftsMeta: ValidationShiftMeta[]
  rows: ValidationTrxRow[]
}

export async function getValidationTrx(params: {
  date: string
  shifts?: ValidationShiftNumber[]
}): Promise<ValidationTrxResponse> {
  return http.get<ValidationTrxResponse>('/api/logs/validation-trx', {
    date: params.date,
    shifts: params.shifts && params.shifts.length > 0 ? params.shifts.join(',') : undefined,
  })
}
