import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError, mapPgError } from '../errors.js'
import { withApi, withUser } from '../db.js'
import {
  authUser,
  requireOperational,
  requireTransactionAccess,
  type AuthUser,
} from '../auth/middleware.js'

const idParams = z.object({ id: z.string().uuid() })
const locatorParams = z.object({ locatorId: z.string().uuid() })

const updateItemSchema = z.object({
  item_name: z.string().trim().min(1).optional(),
  qty: z.number().int().nonnegative().optional(),
  md_date: z.string().nullable().optional(),
})

const bulkDeleteSchema = z.object({ ids: z.array(z.string().uuid()).min(1) })

const bulkThrowSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(1000),
  reason: z.string().trim().min(1),
  operatorNik: z.string().trim().nullable().optional(),
})

const findStockQuery = z.object({
  locator_id: z.string().uuid(),
  part: z.string().min(1),
})

const exportQuery = z.object({ locator_id: z.string().uuid().optional() })

const logRawQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  markDeletedUsers: z.enum(['true', 'false']).optional(),
  q: z.string().optional(),
  filter_part: z.string().optional(),
  filter_qty: z.string().optional(),
  filter_unique: z.string().optional(),
  filter_locator: z.string().optional(),
  filter_time: z.string().optional(),
  filter_notes: z.string().optional(),
  filter_md: z.string().optional(),
  filter_status: z.string().optional(),
  filter_nik: z.string().optional(),
  filter_user_name: z.string().optional(),
})

const logFacetQuery = z.object({
  column: z.enum([
    'part',
    'qty',
    'unique',
    'locator',
    'time',
    'notes',
    'md',
    'status',
    'nik',
    'user_name',
  ]),
})

const relocateSchema = z.object({
  itemId: z.string().uuid(),
  toLocatorId: z.string().uuid(),
  qty: z.number().int().positive(),
  note: z.string().trim().nullable().optional(),
  operatorNik: z.string().trim().nullable().optional(),
})

const markThrowSchema = z.object({
  itemId: z.string().uuid(),
  note: z.string().trim().nullable().optional(),
  operatorNik: z.string().trim().nullable().optional(),
})

const scanItemSchema = z.object({
  locatorId: z.string().uuid(),
  itemName: z.string().trim().min(1),
  qty: z.number().int().positive(),
  mdDate: z.string().nullable().optional(),
  uniqueCode: z.string().trim().nullable().optional(),
  operatorNik: z.string().trim().nullable().optional(),
})

const activeUniqueQuery = z.object({ unique: z.string().trim().min(1) })

const inventoryListingQuery = z.object({
  scope: z.enum(['recent', 'full']).optional(),
  grouped: z.enum(['true', 'false']).optional(),
  from: z.string().optional(),
  q: z.string().optional(),
  filter_locator: z.string().optional(),
  filter_part: z.string().optional(),
  filter_description: z.string().optional(),
  filter_qty: z.string().optional(),
  filter_md: z.string().optional(),
  filter_time: z.string().optional(),
})

const inventoryFacetQuery = z.object({
  column: z.enum(['locator', 'part', 'description', 'qty', 'md', 'time']),
  grouped: z.enum(['true', 'false']).optional(),
})

const inventoryPivotQuery = z.object({
  part: z.string().trim().min(1),
  exact: z.enum(['true', 'false']).optional(),
})

const inventoryPivotLocatorQuery = z.object({
  locator: z.string().trim().min(1),
})

const inventoryPivotItemsQuery = z.object({
  part: z.string().trim().min(1),
  locator: z.string().trim().min(1),
  exact: z.enum(['true', 'false']).optional(),
})

const inventoryPivotSuggestionsQuery = z.object({
  q: z.string().trim().min(1),
})

const pendingScanSchema = z.object({
  locator: z.string().trim().min(1),
  locatorId: z.string().uuid().nullable().optional(),
  part: z.string().trim().min(1),
  description: z.string().trim().nullable().optional(),
  qty: z.number().int().positive(),
  partCode: z.string().trim().min(1),
  mode: z.string().trim().nullable().optional(),
  parseVersion: z.enum(['canonical', 'legacy']).optional(),
  labelId: z.string().uuid().nullable().optional(),
})

const submitScanSchema = z.object({ pendingId: z.string().uuid() })

const outScanSchema = z.object({
  part: z.string().trim().min(1),
  qty: z.number().int().positive(),
  unique: z.string().trim().nullable().optional(),
  locatorId: z.string().uuid().nullable().optional(),
  operatorNik: z.string().trim().nullable().optional(),
})

const outScanBatchSchema = z.object({
  items: z.array(outScanSchema).min(1).max(1000),
  operatorNik: z.string().trim().nullable().optional(),
})

async function resolveActorUserId(
  user: AuthUser,
  operatorNik?: string | null
): Promise<string | undefined> {
  if (user.role !== 'user-desktop') return undefined
  const raw = operatorNik?.trim()
  if (!raw) return undefined
  const nik = raw.replace(/\s+/g, '').toLowerCase()
  if (!/^[a-z0-9]+$/i.test(nik)) {
    throw new ApiError(400, 'NIK may only contain letters and numbers.')
  }
  const { rows } = await withApi((client) =>
    client.query<{ user_id: string; approved: boolean }>(
      'select user_id, approved from public.api_get_credentials($1)',
      [nik]
    )
  )
  const operator = rows[0]
  if (!operator) {
    throw new ApiError(404, 'NIK tidak ditemukan.', 'OPERATOR_NOT_FOUND')
  }
  if (!operator.approved) {
    throw new ApiError(403, 'Akun NIK belum disetujui.', 'OPERATOR_NOT_APPROVED')
  }
  return operator.user_id
}

interface OutScanBatchResult {
  index: number
  ok: boolean
  id?: string | null
  error?: string
  code?: string
}

const ITEM_COLUMNS: Record<string, string> = {
  item_name: 'item_name',
  qty: 'qty',
  md_date: 'md_date',
}

function parseFilterValues(raw: string | undefined): string[] | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.map((value) => String(value)) : null
  } catch {
    return null
  }
}

function timeDisplaySql(timeExpr: string): string {
  const local = `(${timeExpr} at time zone 'Asia/Jakarta')`
  const month = `case extract(month from ${local})::int
    when 1 then 'Jan' when 2 then 'Feb' when 3 then 'Mar' when 4 then 'Apr'
    when 5 then 'May' when 6 then 'Jun' when 7 then 'Jul' when 8 then 'Aug'
    when 9 then 'Sep' when 10 then 'Oct' when 11 then 'Nov' when 12 then 'Dec'
  end`
  return `(to_char(${local}, 'HH12:MI:SS AM | DD-') || (${month}) || to_char(${local}, '-YY'))`
}

function itemMdSql(alias = 'i'): string {
  const tag = `substring(trim(${alias}.item_name) from '(?:^|\\s)((0[1-9]|1[0-2])\\d{2})$')`
  return `coalesce(nullif(${tag}, ''), case when ${alias}.md_date is not null then to_char(${alias}.md_date, 'MMYY') end, '')`
}

const inventoryTimeExpr = 'coalesce(fi.occurred_at, i.created_at)'
const inventoryBaseCte = `
  with active_uniques as (
    select distinct upper(trim(i.unique_id)) as unique_code
    from public.items i
    where i.deleted_at is null
      and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
      and nullif(trim(coalesce(i.unique_id, '')), '') is not null
  ),
  first_in as (
    select
      upper(trim(coalesce(le.payload ->> 'unique_code', ''))) as unique_code,
      min(le.occurred_at) as occurred_at
    from public.log_entry le
    join active_uniques au
      on au.unique_code = upper(trim(coalesce(le.payload ->> 'unique_code', '')))
    where le.event_type = 'IN'
    group by upper(trim(coalesce(le.payload ->> 'unique_code', '')))
  ),
  listing as (
    select
      i.id,
      l.code as locator,
      i.item_name as part,
      coalesce(nullif(trim(pm.description), ''), 'na') as description,
      i.qty,
      i.keterangan,
      i.unique_id as unique_code,
      i.md_date,
      ${itemMdSql()} as md,
      ${inventoryTimeExpr} as created_at,
      ${timeDisplaySql(inventoryTimeExpr)} as time_text
    from public.items i
    left join public.locators l on l.id = i.locator_id
    left join public.parts_master pm on pm.part = i.item_name
    left join first_in fi on fi.unique_code = upper(trim(i.unique_id))
    where i.deleted_at is null
      and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
  )`

const inventoryGroupedCte = `
  grouped as (
    select
      upper(trim(coalesce(locator, ''))) || '::' || upper(trim(coalesce(part, ''))) as id,
      min(locator) as locator,
      min(trim(part)) as part,
      coalesce(max(nullif(description, 'na')), 'na') as description,
      sum(qty)::int as qty,
      array_agg(id order by created_at asc) as item_ids,
      coalesce(string_agg(distinct nullif(md, ''), ', '), '') as md,
      min(created_at) as created_at,
      min(case when md = '' then created_at end) as non_md_first_in_at
    from listing
    group by upper(trim(coalesce(locator, ''))), upper(trim(coalesce(part, '')))
  )`

const inventoryFilterColumns: Record<string, string> = {
  locator: "coalesce(locator, '')",
  part: "coalesce(part, '')",
  description: "coalesce(description, '')",
  qty: 'qty::text',
  md: "coalesce(md, '')",
  time: "coalesce(time_text, '')",
}

const inventoryGroupedFilterColumns: Record<string, string> = {
  locator: "coalesce(locator, '')",
  part: "coalesce(part, '')",
  description: "coalesce(description, '')",
  qty: 'qty::text',
}

const logTimeExpr = `(case when upper(trim(coalesce(i.keterangan, ''))) = 'THROW' then i.updated_at else i.created_at end)`

function logMdSql(): string {
  return itemMdSql('i')
}

function logMdBaseSql(): string {
  const tag = `substring(trim(i.item_name) from '(?:^|\\s)((0[1-9]|1[0-2])\\d{2})$')`
  return `(case when i.md_date is not null then i.md_date when (${tag}) is not null then make_date(2000 + substring(${tag} from 3 for 2)::int, substring(${tag} from 1 for 2)::int, 1) else null end)`
}

function logExpiredSql(): string {
  const base = logMdBaseSql()
  return `(${base} is not null and (date_trunc('month', (${base})::timestamp) + interval '3 months')::date <= (now() at time zone 'Asia/Jakarta')::date)`
}

function logStatusSql(): string {
  return `(case when ${logExpiredSql()} then 'Expired' else 'Active' end)`
}

function logNotesSql(): string {
  return `(case
    when trim(coalesce(i.keterangan, '')) = '' then 'IN'
    when upper(trim(i.keterangan)) = 'THROW' then
      case when trim(coalesce(i.throw_reason, '')) = '' then 'THROW'
           else 'THROW: ' || trim(i.throw_reason) end
    else i.keterangan
  end)`
}

const logFilterColumns: Record<string, string> = {
  part: "coalesce(i.item_name, '')",
  qty: 'i.qty::text',
  unique: "coalesce(i.unique_id, '')",
  locator: "coalesce(l.code, '')",
  time: timeDisplaySql(logTimeExpr),
  notes: logNotesSql(),
  md: logMdSql(),
  status: logStatusSql(),
  nik: "coalesce(i.user_nik, '')",
  user_name: "coalesce(i.user_name, '')",
}

export async function itemRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/items/by-locator/:locatorId',
    { preHandler: requireOperational },
    async (request) => {
      const params = locatorParams.parse(request.params)
      const user = authUser(request)
      const { rows } = await withUser(user.id, (client) =>
        client.query(
          `select *
             from public.items
            where locator_id = $1
              and status = 'in_storage'
              and qty > 0
              and deleted_at is null
            order by created_at desc`,
          [params.locatorId]
        )
      )
      return rows
    }
  )

  app.get('/api/items/all', { preHandler: requireOperational }, async (request) => {
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select i.id, i.locator_id, i.item_name, i.unique_id, i.qty,
                i.md_date, i.status, i.created_at,
                case when l.id is null then null
                     else json_build_object('code', l.code)
                end as locators
           from public.items i
           left join public.locators l on l.id = i.locator_id
          where i.deleted_at is null
          order by i.created_at desc`
      )
    )
    return rows
  })

  app.get('/api/items/find-stock', { preHandler: requireOperational }, async (request) => {
    const query = findStockQuery.parse(request.query)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select i.*,
                case when l.id is null then null
                     else json_build_object('id', l.id, 'code', l.code)
                end as locators
           from public.items i
           left join public.locators l on l.id = i.locator_id
          where i.locator_id = $1
            and i.item_name = $2
            and i.status = 'in_storage'
            and i.qty > 0
            and i.deleted_at is null
          order by i.md_date asc
          limit 1`,
        [query.locator_id, query.part]
      )
    )
    return rows[0] ?? null
  })

  app.get('/api/items/export', { preHandler: requireOperational }, async (request) => {
    const query = exportQuery.parse(request.query)
    const user = authUser(request)
    const values: unknown[] = []
    let filter = ''
    if (query.locator_id) {
      values.push(query.locator_id)
      filter = 'and i.locator_id = $1'
    }

    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select i.id, i.item_name, i.qty, i.unique_id, i.created_at,
                i.keterangan, i.md_date, i.user_nik, i.user_name,
                json_build_object('code', l.code) as locators
           from public.items i
           left join public.locators l on l.id = i.locator_id
          where i.deleted_at is null
            ${filter}
          order by i.created_at asc`,
        values
      )
    )
    return rows
  })

  app.get('/api/items/log-raw', { preHandler: requireOperational }, async (request) => {
    const query = logRawQuery.parse(request.query)
    const user = authUser(request)
    const from = query.from ?? null
    const to = query.to ?? null

    const values: unknown[] = [from, to]
    const addValue = (value: unknown) => {
      values.push(value)
      return `$${values.length}`
    }
    const conditions: string[] = [
      'i.deleted_at is null',
      `(
        (
          ($1::timestamptz is null or i.created_at >= $1)
          and ($2::timestamptz is null or i.created_at <= $2)
        )
        or (
          i.keterangan ilike 'THROW'
          and ($1::timestamptz is null or i.updated_at >= $1)
          and ($2::timestamptz is null or i.updated_at <= $2)
        )
      )`,
    ]

    const search = query.q?.trim().toLowerCase()
    if (search) {
      const placeholder = addValue(`%${search}%`)
      conditions.push(`(
        lower(coalesce(i.item_name, '')) like ${placeholder}
        or lower(coalesce(i.unique_id, '')) like ${placeholder}
        or lower(coalesce(l.code, '')) like ${placeholder}
        or lower(coalesce(i.user_name, '')) like ${placeholder}
        or lower(${logStatusSql()}) like ${placeholder}
        or lower(${logNotesSql()}) like ${placeholder}
        or lower(${timeDisplaySql(logTimeExpr)}) like ${placeholder}
      )`)
    }

    const filterEntries: Array<[string, string | undefined]> = [
      ['part', query.filter_part],
      ['qty', query.filter_qty],
      ['unique', query.filter_unique],
      ['locator', query.filter_locator],
      ['time', query.filter_time],
      ['notes', query.filter_notes],
      ['md', query.filter_md],
      ['status', query.filter_status],
      ['nik', query.filter_nik],
      ['user_name', query.filter_user_name],
    ]
    for (const [key, raw] of filterEntries) {
      const allowed = parseFilterValues(raw)
      if (!allowed) continue
      if (key === 'status' && allowed.includes('Non-Active')) continue
      if (allowed.length === 0) {
        conditions.push('false')
        continue
      }
      const placeholder = addValue(allowed)
      conditions.push(`${logFilterColumns[key]} = any(${placeholder}::text[])`)
    }

    const { standard, throwLogs } = await withUser(user.id, async (client) => {
      const standardResult = await client.query(
        `select i.*, json_build_object('code', l.code) as locators
           from public.items i
           left join public.locators l on l.id = i.locator_id
          where ${conditions.join(' and ')}
          order by i.created_at desc`,
        values
      )

      const throwLogResult = await client.query(
        `select payload, created_by, occurred_at
           from public.log_entry
          where event_type = 'THROW'
            and ($1::timestamptz is null or occurred_at >= $1)
            and ($2::timestamptz is null or occurred_at <= $2)
          order by occurred_at desc`,
        [from, to]
      )

      return {
        standard: standardResult.rows,
        throwLogs: throwLogResult.rows,
      }
    })

    let profiles: unknown[] | null = null
    if (query.markDeletedUsers === 'true') {
      profiles = await withUser(user.id, async (client) => {
        const { rows } = await client.query('select id, nik, name from public.profiles')
        return rows
      })
    }

    return { standard, throws: [], throwLogs, profiles }
  })

  app.get('/api/items/log-facets', { preHandler: requireOperational }, async (request) => {
    const query = logFacetQuery.parse(request.query)
    const user = authUser(request)
    const expression = logFilterColumns[query.column]
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select distinct ${expression} as value
           from public.items i
           left join public.locators l on l.id = i.locator_id
          where i.deleted_at is null
          order by value`
      )
    )
    return rows.map((row) => String(row.value ?? ''))
  })

  app.patch('/api/items/:id', { preHandler: requireTransactionAccess }, async (request) => {
    const params = idParams.parse(request.params)
    const body = updateItemSchema.parse(request.body)
    const user = authUser(request)

    const values: unknown[] = []
    const sets: string[] = []

    for (const [key, column] of Object.entries(ITEM_COLUMNS)) {
      const value = (body as Record<string, unknown>)[key]
      if (value === undefined) continue
      values.push(value)
      sets.push(`${column} = $${values.length}`)
    }

    if (sets.length === 0) {
      throw new ApiError(400, 'Tidak ada field yang diubah.')
    }

    values.push(params.id)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `update public.items
            set ${sets.join(', ')}, updated_at = now()
          where id = $${values.length}
          returning *`,
        values
      )
    )
    if (!rows[0]) throw new ApiError(404, 'Item tidak ditemukan.')
    return rows[0]
  })

  app.delete('/api/items/:id', { preHandler: requireTransactionAccess }, async (request, reply) => {
    const params = idParams.parse(request.params)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query('update public.items set deleted_at = now() where id = $1', [
        params.id,
      ])
    )
    return reply.code(204).send()
  })

  app.post('/api/items/bulk-delete', { preHandler: requireTransactionAccess }, async (request, reply) => {
    const body = bulkDeleteSchema.parse(request.body)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query(
        'update public.items set deleted_at = now() where id = any($1::uuid[])',
        [body.ids]
      )
    )
    return reply.code(204).send()
  })

  app.post('/api/items/:id/restore', { preHandler: requireTransactionAccess }, async (request, reply) => {
    const params = idParams.parse(request.params)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query('update public.items set deleted_at = null where id = $1', [
        params.id,
      ])
    )
    return reply.code(204).send()
  })

  app.get('/api/relocations/history', { preHandler: requireOperational }, async (request) => {
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        'select * from public.item_relocations order by created_at desc limit 100'
      )
    )
    return rows
  })

  app.post('/api/relocations', { preHandler: requireTransactionAccess }, async (request, reply) => {
    const body = relocateSchema.parse(request.body)
    const user = authUser(request)
    const actorUserId = await resolveActorUserId(user, body.operatorNik)
    await withUser(
      user.id,
      (client) =>
        client.query('select public.relocate_item($1, $2, $3, $4)', [
          body.itemId,
          body.toLocatorId,
          body.qty,
          body.note ?? null,
        ]),
      actorUserId
    )
    return reply.code(204).send()
  })

  app.post('/api/items/throw', { preHandler: requireTransactionAccess }, async (request) => {
    const body = markThrowSchema.parse(request.body)
    const user = authUser(request)
    const actorUserId = await resolveActorUserId(user, body.operatorNik)
    const { rows } = await withUser(
      user.id,
      (client) =>
        client.query('select public.mark_item_throw($1, $2) as id', [
          body.itemId,
          body.note ?? null,
        ]),
      actorUserId
    )
    return rows[0]?.id ?? null
  })

  app.post('/api/items/bulk-throw', { preHandler: requireTransactionAccess }, async (request) => {
    const body = bulkThrowSchema.parse(request.body)
    const user = authUser(request)
    const actorUserId = await resolveActorUserId(user, body.operatorNik)
    const count = await withUser(
      user.id,
      async (client) => {
        for (const id of body.ids) {
          await client.query('select public.mark_item_throw($1, $2)', [id, body.reason])
        }
        return body.ids.length
      },
      actorUserId
    )
    return { count }
  })

  app.post('/api/items/scan', { preHandler: requireTransactionAccess }, async (request) => {
    const body = scanItemSchema.parse(request.body)
    const user = authUser(request)
    const actorUserId = await resolveActorUserId(user, body.operatorNik)
    const { rows } = await withUser(
      user.id,
      (client) =>
        client.query('select * from public.scan_item($1, $2, $3, $4, $5)', [
          body.locatorId,
          body.itemName,
          body.qty,
          body.mdDate ?? null,
          body.uniqueCode ?? null,
        ]),
      actorUserId
    )
    return rows[0] ?? null
  })

  app.get('/api/items/active-by-unique', { preHandler: requireOperational }, async (request) => {
    const query = activeUniqueQuery.parse(request.query)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query('select * from public.find_active_item_by_unique($1)', [
        query.unique,
      ])
    )
    return rows[0] ?? null
  })

  app.get('/api/inventory/listing', { preHandler: requireOperational }, async (request) => {
    const query = inventoryListingQuery.parse(request.query)
    const user = authUser(request)
    const isGrouped = query.grouped === 'true'

    const values: unknown[] = []
    const addValue = (value: unknown) => {
      values.push(value)
      return `$${values.length}`
    }
    const conditions: string[] = []

    const parsedFilters: Array<[string, string[]]> = []
    const filterEntries: Array<[string, string | undefined]> = isGrouped
      ? [
          ['locator', query.filter_locator],
          ['part', query.filter_part],
          ['description', query.filter_description],
          ['qty', query.filter_qty],
        ]
      : [
          ['locator', query.filter_locator],
          ['part', query.filter_part],
          ['description', query.filter_description],
          ['qty', query.filter_qty],
          ['md', query.filter_md],
          ['time', query.filter_time],
        ]
    for (const [key, raw] of filterEntries) {
      const allowed = parseFilterValues(raw)
      if (allowed) parsedFilters.push([key, allowed])
    }

    const search = query.q?.trim().toLowerCase()
    const hasAnyFilter = Boolean(search) || parsedFilters.length > 0
    if ((query.scope ?? 'recent') !== 'full' && !hasAnyFilter) {
      const recentFrom = query.from ? new Date(query.from) : null
      if (recentFrom && !Number.isNaN(recentFrom.getTime())) {
        const placeholder = addValue(recentFrom.toISOString())
        conditions.push(`created_at >= ${placeholder}::timestamptz`)
      } else {
        conditions.push(`created_at >= (now() - interval '1 month')`)
      }
    }

    if (search) {
      const placeholder = addValue(`%${search}%`)
      if (isGrouped) {
        conditions.push(`(
        lower(coalesce(locator, '')) like ${placeholder}
        or lower(coalesce(part, '')) like ${placeholder}
        or lower(coalesce(description, '')) like ${placeholder}
        or qty::text like ${placeholder}
      )`)
      } else {
        conditions.push(`(
        lower(coalesce(locator, '')) like ${placeholder}
        or lower(coalesce(part, '')) like ${placeholder}
        or lower(coalesce(description, '')) like ${placeholder}
        or lower(coalesce(unique_code, '')) like ${placeholder}
        or lower(coalesce(time_text, '')) like ${placeholder}
        or lower(coalesce(md_date::text, '')) like ${placeholder}
      )`)
      }
    }

    const filterMap = isGrouped ? inventoryGroupedFilterColumns : inventoryFilterColumns
    for (const [key, allowed] of parsedFilters) {
      if (allowed.length === 0) {
        conditions.push('false')
        continue
      }
      const placeholder = addValue(allowed)
      conditions.push(`${filterMap[key]} = any(${placeholder}::text[])`)
    }

    const whereClause = conditions.length > 0 ? `where ${conditions.join(' and ')}` : ''
    const listingSql = isGrouped
      ? `${inventoryBaseCte},
  ${inventoryGroupedCte}
         select
           id,
           locator,
           part,
           description,
           qty,
           item_ids,
           md,
           created_at,
           non_md_first_in_at
         from grouped
         ${whereClause}
         order by locator asc nulls last, part asc`
      : `${inventoryBaseCte}
         select
           id,
           locator,
           part,
           description,
           qty,
           keterangan,
           unique_code,
           md_date,
           md,
           created_at
         from listing
         ${whereClause}
         order by locator asc nulls last, created_at asc`
    const { rows } = await withUser(user.id, (client) =>
      values.length > 0 ? client.query(listingSql, values) : client.query(listingSql)
    )
    return rows
  })

  app.get('/api/inventory/listing-totals', { preHandler: requireOperational }, async (request) => {
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select
           count(*)::int as total_items,
           coalesce(sum(qty), 0)::bigint as total_qty
         from public.items
         where deleted_at is null
           and upper(coalesce(keterangan, '')) not in ('OUT', 'THROW')`
      )
    )
    const row = rows[0]
    return {
      total_items: Number(row?.total_items ?? 0),
      total_qty: Number(row?.total_qty ?? 0),
    }
  })

  app.get('/api/inventory/listing-facets', { preHandler: requireOperational }, async (request) => {
    const query = inventoryFacetQuery.parse(request.query)
    const user = authUser(request)
    const isGrouped = query.grouped === 'true'
    if (isGrouped) {
      const expression = inventoryGroupedFilterColumns[query.column]
      if (!expression) {
        throw new ApiError(400, 'Kolom filter tidak valid.')
      }
      const { rows } = await withUser(user.id, (client) =>
        client.query(
          `${inventoryBaseCte},
  ${inventoryGroupedCte}
         select distinct ${expression} as value
         from grouped
         order by value`
        )
      )
      return rows.map((row) => String(row.value ?? ''))
    }
    const expression = inventoryFilterColumns[query.column]
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `${inventoryBaseCte}
         select distinct ${expression} as value
         from listing
         order by value`
      )
    )
    return rows.map((row) => String(row.value ?? ''))
  })

  app.get('/api/inventory/pivot', { preHandler: requireOperational }, async (request) => {
    const query = inventoryPivotQuery.parse(request.query)
    const user = authUser(request)
    const needle = query.part.toLowerCase()
    const matchExpr =
      query.exact === 'true'
        ? 'lower(trim(i.item_name)) = $1'
        : 'strpos(lower(i.item_name), $1) > 0'

    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `with matched_items as (
           select
             i.locator_id,
             i.item_name,
             i.qty,
             i.unique_id,
             i.md_date,
             i.created_at
           from public.items i
           where i.deleted_at is null
             and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
             and i.qty > 0
             and ${matchExpr}
         ),
         matched_uniques as (
           select distinct upper(trim(mi.unique_id)) as unique_code
           from matched_items mi
           where nullif(trim(coalesce(mi.unique_id, '')), '') is not null
         ),
         first_in as (
           select
             upper(trim(coalesce(le.payload ->> 'unique_code', ''))) as unique_code,
             min(le.occurred_at) as occurred_at
           from public.log_entry le
           join matched_uniques mu
             on mu.unique_code = upper(trim(coalesce(le.payload ->> 'unique_code', '')))
           where le.event_type = 'IN'
           group by upper(trim(coalesce(le.payload ->> 'unique_code', '')))
         )
         select
           coalesce(l.code, '-') as locator,
           sum(mi.qty)::int as qty,
           coalesce(string_agg(distinct nullif(${itemMdSql('mi')}, ''), ', '), '') as md,
           min(coalesce(fi.occurred_at, mi.created_at)) as first_in_at,
           min(case when ${itemMdSql('mi')} = '' then coalesce(fi.occurred_at, mi.created_at) end) as non_md_first_in_at
         from matched_items mi
         left join public.locators l on l.id = mi.locator_id
         left join first_in fi on fi.unique_code = upper(trim(mi.unique_id))
         group by l.id, l.code
         order by min(coalesce(fi.occurred_at, mi.created_at)) asc, l.code asc`,
        [needle]
      )
    )
    return rows
  })

  app.get('/api/inventory/pivot-locator', { preHandler: requireOperational }, async (request) => {
    const query = inventoryPivotLocatorQuery.parse(request.query)
    const user = authUser(request)
    const needle = query.locator.toLowerCase()

    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `with matched_items as (
           select
             i.item_name,
             i.qty,
             i.unique_id,
             i.md_date,
             i.created_at
           from public.items i
           join public.locators l on l.id = i.locator_id
           where i.deleted_at is null
             and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
             and i.qty > 0
             and lower(trim(l.code)) = $1
         ),
         matched_uniques as (
           select distinct upper(trim(mi.unique_id)) as unique_code
           from matched_items mi
           where nullif(trim(coalesce(mi.unique_id, '')), '') is not null
         ),
         first_in as (
           select
             upper(trim(coalesce(le.payload ->> 'unique_code', ''))) as unique_code,
             min(le.occurred_at) as occurred_at
           from public.log_entry le
           join matched_uniques mu
             on mu.unique_code = upper(trim(coalesce(le.payload ->> 'unique_code', '')))
           where le.event_type = 'IN'
           group by upper(trim(coalesce(le.payload ->> 'unique_code', '')))
         )
         select
           mi.item_name as part,
           sum(mi.qty)::int as qty,
           coalesce(string_agg(distinct nullif(${itemMdSql('mi')}, ''), ', '), '') as md,
           min(coalesce(fi.occurred_at, mi.created_at)) as first_in_at,
           min(case when ${itemMdSql('mi')} = '' then coalesce(fi.occurred_at, mi.created_at) end) as non_md_first_in_at
         from matched_items mi
         left join first_in fi on fi.unique_code = upper(trim(mi.unique_id))
         group by mi.item_name
         order by min(coalesce(fi.occurred_at, mi.created_at)) asc, mi.item_name asc`,
        [needle]
      )
    )
    return rows
  })

  app.get('/api/inventory/pivot-items', { preHandler: requireOperational }, async (request) => {
    const query = inventoryPivotItemsQuery.parse(request.query)
    const user = authUser(request)
    const needle = query.part.toLowerCase()
    const locator = query.locator.toLowerCase()
    const matchExpr =
      query.exact === 'true'
        ? 'lower(trim(i.item_name)) = $1'
        : 'strpos(lower(i.item_name), $1) > 0'

    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `with matched_items as (
           select
             i.id,
             i.item_name,
             i.qty,
             i.unique_id,
             i.md_date,
             i.created_at
           from public.items i
           join public.locators l on l.id = i.locator_id
           where i.deleted_at is null
             and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
             and i.qty > 0
             and lower(trim(l.code)) = $2
             and ${matchExpr}
         ),
         matched_uniques as (
           select distinct upper(trim(mi.unique_id)) as unique_code
           from matched_items mi
           where nullif(trim(coalesce(mi.unique_id, '')), '') is not null
         ),
         first_in as (
           select
             upper(trim(coalesce(le.payload ->> 'unique_code', ''))) as unique_code,
             min(le.occurred_at) as occurred_at
           from public.log_entry le
           join matched_uniques mu
             on mu.unique_code = upper(trim(coalesce(le.payload ->> 'unique_code', '')))
           where le.event_type = 'IN'
           group by upper(trim(coalesce(le.payload ->> 'unique_code', '')))
         )
         select
           mi.id,
           mi.item_name as part,
           mi.qty::int as qty,
           ${itemMdSql('mi')} as md,
           coalesce(fi.occurred_at, mi.created_at) as first_in_at
         from matched_items mi
         left join first_in fi on fi.unique_code = upper(trim(mi.unique_id))
         order by coalesce(fi.occurred_at, mi.created_at) asc, mi.item_name asc`,
        [needle, locator]
      )
    )
    return rows
  })

  app.get('/api/inventory/pivot-suggestions', { preHandler: requireOperational }, async (request) => {
    const query = inventoryPivotSuggestionsQuery.parse(request.query)
    const user = authUser(request)
    const needle = query.q.toLowerCase()
    const prefixPattern = `${needle.replace(/[\\%_]/g, '\\$&')}%`

    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select
           part,
           description,
           total_qty,
           locator_count,
           kind
         from (
           select
             i.item_name as part,
             coalesce(nullif(trim(pm.description), ''), 'na') as description,
             sum(i.qty)::int as total_qty,
             count(distinct i.locator_id)::int as locator_count,
             'part'::text as kind,
             case when lower(i.item_name) like $2 escape '\\' then 0 else 1 end as prefix_rank
           from public.items i
           left join public.parts_master pm on pm.part = i.item_name
           where i.deleted_at is null
             and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
             and i.qty > 0
             and strpos(lower(i.item_name), $1) > 0
           group by i.item_name, pm.description
           union all
           select
             l.code as part,
             coalesce(nullif(trim(l.description), ''), 'Locator') as description,
             coalesce(
               sum(i.qty) filter (
                 where i.deleted_at is null
                   and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
                   and i.qty > 0
               ),
               0
             )::int as total_qty,
             count(distinct i.item_name) filter (
               where i.deleted_at is null
                 and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
                 and i.qty > 0
             )::int as locator_count,
             'locator'::text as kind,
             case when lower(l.code) like $2 escape '\\' then 0 else 1 end as prefix_rank
           from public.locators l
           left join public.items i on i.locator_id = l.id
           where l.deleted_at is null
             and strpos(lower(l.code), $1) > 0
           group by l.id, l.code, l.description
         ) suggestions
         order by prefix_rank asc, part asc
         limit 50`,
        [needle, prefixPattern]
      )
    )
    return rows
  })

  app.post('/api/scan/pending', { preHandler: requireTransactionAccess }, async (request) => {
    const body = pendingScanSchema.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select public.create_scan_pending(
           $1, $2, $3, $4, $5, $6, $7, $8, $9
         ) as id`,
        [
          body.locator,
          body.part,
          body.qty,
          body.partCode,
          body.locatorId ?? null,
          body.description ?? null,
          body.mode ?? null,
          body.parseVersion ?? 'canonical',
          body.labelId ?? null,
        ]
      )
    )
    return rows[0]?.id ?? null
  })

  app.post('/api/scan/submit', { preHandler: requireTransactionAccess }, async (request) => {
    const body = submitScanSchema.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query('select public.submit_scan($1) as id', [body.pendingId])
    )
    return rows[0]?.id ?? null
  })

  app.post('/api/outbound/scan', { preHandler: requireTransactionAccess }, async (request) => {
    const body = outScanSchema.parse(request.body)
    const user = authUser(request)
    const actorUserId = await resolveActorUserId(user, body.operatorNik)
    const { rows } = await withUser(
      user.id,
      (client) =>
        client.query('select public.submit_out_scan($1, $2, $3, $4) as id', [
          body.part,
          body.qty,
          body.unique ?? null,
          body.locatorId ?? null,
        ]),
      actorUserId
    )
    return rows[0]?.id ?? null
  })

  app.post('/api/outbound/scan-batch', { preHandler: requireTransactionAccess }, async (request) => {
    const body = outScanBatchSchema.parse(request.body)
    const user = authUser(request)
    const actorUserId = await resolveActorUserId(user, body.operatorNik)
    const results: OutScanBatchResult[] = []

    for (let index = 0; index < body.items.length; index += 1) {
      const item = body.items[index]
      try {
        const { rows } = await withUser(
          user.id,
          (client) =>
            client.query('select public.submit_out_scan($1, $2, $3, $4) as id', [
              item.part,
              item.qty,
              item.unique ?? null,
              item.locatorId ?? null,
            ]),
          actorUserId
        )
        results.push({ index, ok: true, id: rows[0]?.id ?? null })
      } catch (error) {
        const mapped = mapPgError(error)
        results.push({ index, ok: false, error: mapped.message, code: mapped.code })
      }
    }

    return { results }
  })
}
