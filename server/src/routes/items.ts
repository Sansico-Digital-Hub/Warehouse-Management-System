import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError, mapPgError } from '../errors.js'
import { withUser } from '../db.js'
import { authUser, requireOperational } from '../auth/middleware.js'

const idParams = z.object({ id: z.string().uuid() })
const locatorParams = z.object({ locatorId: z.string().uuid() })

const updateItemSchema = z.object({
  item_name: z.string().trim().min(1).optional(),
  qty: z.number().int().nonnegative().optional(),
  md_date: z.string().nullable().optional(),
  is_manual: z.boolean().optional(),
})

const bulkDeleteSchema = z.object({ ids: z.array(z.string().uuid()).min(1) })

const bulkThrowSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(1000),
  reason: z.string().trim().min(1),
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
})

const relocateSchema = z.object({
  itemId: z.string().uuid(),
  toLocatorId: z.string().uuid(),
  qty: z.number().int().positive(),
  note: z.string().trim().nullable().optional(),
})

const markThrowSchema = z.object({
  itemId: z.string().uuid(),
  note: z.string().trim().nullable().optional(),
})

const throwLotSchema = z.object({
  part: z.string().trim().min(1),
  qty: z.number().int().positive(),
  uniqueCode: z.string().trim().nullable().optional(),
})

const scanItemSchema = z.object({
  locatorId: z.string().uuid(),
  itemName: z.string().trim().min(1),
  qty: z.number().int().positive(),
  mdDate: z.string().nullable().optional(),
  uniqueCode: z.string().trim().nullable().optional(),
})

const manualItemSchema = z.object({
  locatorId: z.string().uuid(),
  itemName: z.string().trim().min(1),
  qty: z.number().int().positive(),
  mdDate: z.string().nullable().optional(),
})

const activeUniqueQuery = z.object({ unique: z.string().trim().min(1) })

const inventoryQuery = z.object({
  locator: z.string().optional(),
  part: z.string().optional(),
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
})

const outScanBatchSchema = z.object({
  items: z.array(outScanSchema).min(1).max(1000),
})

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
  is_manual: 'is_manual',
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
                i.md_date, i.is_manual, i.status, i.created_at,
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
                i.keterangan, i.md_date, i.is_manual, i.user_nik, i.user_name,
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

    const { standard, throwLogs } = await withUser(user.id, async (client) => {
      // Single combined query (deduplicated by id on the client): regular
      // rows filtered by created_at plus THROW rows filtered by updated_at.
      const standardResult = await client.query(
        `select i.*, json_build_object('code', l.code) as locators
           from public.items i
           left join public.locators l on l.id = i.locator_id
          where i.deleted_at is null
            and (
              (
                ($1::timestamptz is null or i.created_at >= $1)
                and ($2::timestamptz is null or i.created_at <= $2)
              )
              or (
                i.keterangan ilike 'THROW'
                and ($1::timestamptz is null or i.updated_at >= $1)
                and ($2::timestamptz is null or i.updated_at <= $2)
              )
            )
          order by i.created_at desc`,
        [from, to]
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

  app.patch('/api/items/:id', { preHandler: requireOperational }, async (request) => {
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

  app.delete('/api/items/:id', { preHandler: requireOperational }, async (request, reply) => {
    const params = idParams.parse(request.params)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query('update public.items set deleted_at = now() where id = $1', [
        params.id,
      ])
    )
    return reply.code(204).send()
  })

  app.post('/api/items/bulk-delete', { preHandler: requireOperational }, async (request, reply) => {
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

  app.post('/api/items/:id/restore', { preHandler: requireOperational }, async (request, reply) => {
    const params = idParams.parse(request.params)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query('update public.items set deleted_at = null where id = $1', [
        params.id,
      ])
    )
    return reply.code(204).send()
  })

  app.get('/api/outbound/history', { preHandler: requireOperational }, async (request) => {
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        'select * from public.outbound_transactions order by created_at desc limit 100'
      )
    )
    return rows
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

  app.post('/api/relocations', { preHandler: requireOperational }, async (request, reply) => {
    const body = relocateSchema.parse(request.body)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query('select public.relocate_item($1, $2, $3, $4)', [
        body.itemId,
        body.toLocatorId,
        body.qty,
        body.note ?? null,
      ])
    )
    return reply.code(204).send()
  })

  app.post('/api/items/throw', { preHandler: requireOperational }, async (request) => {
    const body = markThrowSchema.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query('select public.mark_item_throw($1, $2) as id', [
        body.itemId,
        body.note ?? null,
      ])
    )
    return rows[0]?.id ?? null
  })

  app.post('/api/items/bulk-throw', { preHandler: requireOperational }, async (request) => {
    const body = bulkThrowSchema.parse(request.body)
    const user = authUser(request)
    const count = await withUser(user.id, async (client) => {
      for (const id of body.ids) {
        await client.query('select public.mark_item_throw($1, $2)', [id, body.reason])
      }
      return body.ids.length
    })
    return { count }
  })

  app.post('/api/items/throw-lot', { preHandler: requireOperational }, async (request, reply) => {
    const body = throwLotSchema.parse(request.body)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query('select public.throw_lot($1, $2, $3)', [
        body.part,
        body.qty,
        body.uniqueCode ?? null,
      ])
    )
    return reply.code(204).send()
  })

  app.post('/api/items/scan', { preHandler: requireOperational }, async (request) => {
    const body = scanItemSchema.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query('select * from public.scan_item($1, $2, $3, $4, $5)', [
        body.locatorId,
        body.itemName,
        body.qty,
        body.mdDate ?? null,
        body.uniqueCode ?? null,
      ])
    )
    return rows[0] ?? null
  })

  app.post('/api/items/manual', { preHandler: requireOperational }, async (request) => {
    const body = manualItemSchema.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query('select * from public.create_manual_item($1, $2, $3, $4)', [
        body.locatorId,
        body.itemName,
        body.qty,
        body.mdDate ?? null,
      ])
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

  app.get('/api/inventory/lots', { preHandler: requireOperational }, async (request) => {
    const query = inventoryQuery.parse(request.query)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query('select * from public.get_inventory_lots($1, $2)', [
        query.locator ?? null,
        query.part ?? null,
      ])
    )
    return rows
  })

  app.get('/api/inventory/listing', { preHandler: requireOperational }, async (request) => {
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `with active_uniques as (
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
         )
         select
           i.id,
           l.code as locator,
           i.item_name as part,
           coalesce(nullif(trim(pm.description), ''), 'na') as description,
           i.qty,
           i.keterangan,
           i.unique_id as unique_code,
           i.md_date,
           i.is_manual,
           coalesce(fi.occurred_at, i.created_at) as created_at
         from public.items i
         left join public.locators l on l.id = i.locator_id
         left join public.parts_master pm on pm.part = i.item_name
         left join first_in fi on fi.unique_code = upper(trim(i.unique_id))
         where i.deleted_at is null
           and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
         order by coalesce(fi.occurred_at, i.created_at) asc`
      )
    )
    return rows
  })

  app.post('/api/scan/pending', { preHandler: requireOperational }, async (request) => {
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

  app.post('/api/scan/submit', { preHandler: requireOperational }, async (request) => {
    const body = submitScanSchema.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query('select public.submit_scan($1) as id', [body.pendingId])
    )
    return rows[0]?.id ?? null
  })

  app.post('/api/outbound/scan', { preHandler: requireOperational }, async (request) => {
    const body = outScanSchema.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query('select public.submit_out_scan($1, $2, $3, $4) as id', [
        body.part,
        body.qty,
        body.unique ?? null,
        body.locatorId ?? null,
      ])
    )
    return rows[0]?.id ?? null
  })

  app.post('/api/outbound/scan-batch', { preHandler: requireOperational }, async (request) => {
    const body = outScanBatchSchema.parse(request.body)
    const user = authUser(request)
    const results: OutScanBatchResult[] = []

    for (let index = 0; index < body.items.length; index += 1) {
      const item = body.items[index]
      try {
        const { rows } = await withUser(user.id, (client) =>
          client.query('select public.submit_out_scan($1, $2, $3, $4) as id', [
            item.part,
            item.qty,
            item.unique ?? null,
            item.locatorId ?? null,
          ])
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
