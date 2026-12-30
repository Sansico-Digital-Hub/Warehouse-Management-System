import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError } from '../errors.js'
import { withUser } from '../db.js'
import {
  authUser,
  requireAdmin,
  requireOperational,
  requireTransactionAccess,
} from '../auth/middleware.js'

const idParams = z.object({ id: z.string().uuid() })
const codeParams = z.object({ code: z.string().min(1) })
const createBody = z.object({
  code: z.string().trim().min(1),
  description: z.string().trim().nullable().optional(),
})
const updateBody = z.object({
  code: z.string().trim().min(1),
  description: z.string().trim().nullable().optional(),
})
const capacityBody = z.object({ maxCapacity: z.number().int().nonnegative() })

export async function locatorRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/locators/summary', { preHandler: requireOperational }, async (request) => {
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(`
        select
          s.*,
          coalesce(dp.distinct_item_count, 0)::int as distinct_item_count
        from public.get_locator_summary() s
        left join (
          select
            i.locator_id,
            count(distinct upper(trim(i.item_name)))::int as distinct_item_count
          from public.items i
          where i.deleted_at is null
            and i.status = 'in_storage'
            and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
            and i.qty > 0
            and nullif(trim(coalesce(i.item_name, '')), '') is not null
          group by i.locator_id
        ) dp on dp.locator_id = s.id
        order by s.last_updated desc nulls last
      `)
    )
    return rows.map((row) => ({
      ...row,
      item_count: Number(row.item_count ?? 0),
      distinct_item_count: Number(row.distinct_item_count ?? 0),
      total_qty: Number(row.total_qty ?? 0),
      expired_count: Number(row.expired_count ?? 0),
      max_capacity: Number(row.max_capacity ?? 0),
      used_capacity: Number(row.used_capacity ?? 0),
      available_capacity: Number(row.available_capacity ?? 0),
    }))
  })

  app.get('/api/locators', { preHandler: requireOperational }, async (request) => {
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select *
           from public.locators
          where deleted_at is null
          order by code asc`
      )
    )
    return rows
  })

  app.get('/api/locators/by-code/:code', { preHandler: requireOperational }, async (request) => {
    const params = codeParams.parse(request.params)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select *
           from public.locators
          where code = upper(trim($1))
            and deleted_at is null
          limit 1`,
        [params.code]
      )
    )
    return rows[0] ?? null
  })

  app.get('/api/locators/:id', { preHandler: requireOperational }, async (request) => {
    const params = idParams.parse(request.params)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select *
           from public.locators
          where id = $1
            and deleted_at is null
          limit 1`,
        [params.id]
      )
    )
    if (!rows[0]) throw new ApiError(404, 'Locator tidak ditemukan.')
    return rows[0]
  })

  app.post('/api/locators', { preHandler: requireTransactionAccess }, async (request) => {
    const body = createBody.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, async (client) => {
      const updated = await client.query(
        `update public.locators
            set description = $2,
                deleted_at = null
          where code = upper(trim($1))
          returning *`,
        [body.code, body.description ?? null]
      )
      if (updated.rows[0]) return updated

      return client.query(
        `insert into public.locators (code, description)
         values (upper(trim($1)), $2)
         returning *`,
        [body.code, body.description ?? null]
      )
    })
    return rows[0]
  })

  app.patch('/api/locators/:id', { preHandler: requireTransactionAccess }, async (request) => {
    const params = idParams.parse(request.params)
    const body = updateBody.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `update public.locators
            set code = upper(trim($1)),
                description = $2
          where id = $3
          returning *`,
        [body.code, body.description ?? null, params.id]
      )
    )
    if (!rows[0]) throw new ApiError(404, 'Locator tidak ditemukan.')
    return rows[0]
  })

  app.delete('/api/locators/:id', { preHandler: requireTransactionAccess }, async (request, reply) => {
    const params = idParams.parse(request.params)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query(
        `update public.locators
            set deleted_at = now()
          where id = $1`,
        [params.id]
      )
    )
    return reply.code(204).send()
  })

  app.post('/api/locators/:id/restore', { preHandler: requireTransactionAccess }, async (request, reply) => {
    const params = idParams.parse(request.params)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query(`update public.locators set deleted_at = null where id = $1`, [
        params.id,
      ])
    )
    return reply.code(204).send()
  })

  app.patch(
    '/api/locators/:id/capacity',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const params = idParams.parse(request.params)
      const body = capacityBody.parse(request.body)
      const user = authUser(request)
      await withUser(user.id, (client) =>
        client.query('select public.set_locator_capacity($1, $2)', [
          params.id,
          body.maxCapacity,
        ])
      )
      return reply.code(204).send()
    }
  )
}
