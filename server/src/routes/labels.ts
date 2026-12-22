import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withUser } from '../db.js'
import { ApiError } from '../errors.js'
import { authUser, requireLabelsAccess } from '../auth/middleware.js'

const byPartQuery = z.object({ part: z.string().trim().min(1) })

const recentUniquesBody = z.object({
  codes: z.array(z.string().trim().min(1)),
  since: z.string().min(1),
})

const printLogQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
})

const createLabelsBody = z.object({
  stationCode: z.string().trim().min(1).optional(),
  items: z.array(
    z.object({
      part: z.string(),
      print_name: z.string(),
      qty: z.number().int(),
      mode: z.string(),
      unique_code: z.string(),
      payload: z.unknown().optional(),
      month_label: z.string().nullable().optional(),
      from_loc: z.string().nullable().optional(),
      to_loc: z.string().nullable().optional(),
    })
  ),
})

const printStatusBody = z.object({
  batchId: z.string().uuid(),
  printerName: z.string().min(1),
  failedUniqueCodes: z.array(z.string()),
})

const recordLabelBody = z.object({
  part: z.string().trim().min(1),
  qty: z.number().int().positive(),
  printType: z.enum(['thermal', 'a4']),
  mode: z.enum(['Normal', 'RE']),
})

export async function labelRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/labels/by-part', { preHandler: requireLabelsAccess }, async (request) => {
    const query = byPartQuery.parse(request.query)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select *
           from public.labels
          where part = $1
          order by created_at desc
          limit 1`,
        [query.part]
      )
    )
    return rows[0] ?? null
  })

  app.post('/api/labels/recent-uniques', { preHandler: requireLabelsAccess }, async (request) => {
    const body = recentUniquesBody.parse(request.body)
    const normalized = [...new Set(body.codes.map((code) => code.trim().toUpperCase()).filter(Boolean))]
    if (normalized.length === 0) return []

    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select unique_code
           from public.labels
          where unique_code = any($1::text[])
            and created_at >= $2`,
        [normalized, body.since]
      )
    )
    return rows
  })

  app.get('/api/labels/print-log', { preHandler: requireLabelsAccess }, async (request) => {
    const query = printLogQuery.parse(request.query)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select id, part, qty, mode, unique_code, station_code, created_at, printed_at
           from public.labels
          where ($1::timestamptz is null or created_at >= $1)
            and ($2::timestamptz is null or created_at <= $2)
          order by created_at desc
          limit 5000`,
        [query.from ?? null, query.to ?? null]
      )
    )
    return rows
  })

  app.post('/api/labels/record', { preHandler: requireLabelsAccess }, async (request, reply) => {
    const body = recordLabelBody.parse(request.body)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query('select public.record_label($1, $2, $3, $4)', [
        body.part,
        body.qty,
        body.printType,
        body.mode,
      ])
    )
    return reply.code(204).send()
  })

  app.post('/api/labels/print', { preHandler: requireLabelsAccess }, async (request) => {
    const body = createLabelsBody.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, async (client) => {
      const profile = await client.query<{ comp_code: string | null }>(
        'select comp_code from public.profiles where id = $1',
        [user.id]
      )
      const compCode = profile.rows[0]?.comp_code?.trim()
      if (!compCode) {
        throw new ApiError(400, 'Comp code belum diatur untuk akun ini.', 'COMP_CODE_REQUIRED')
      }
      return client.query('select * from public.create_print_labels($1, $2::jsonb)', [
        compCode,
        JSON.stringify(body.items),
      ])
    })
    return rows
  })

  app.patch('/api/labels/print-status', { preHandler: requireLabelsAccess }, async (request, reply) => {
    const body = printStatusBody.parse(request.body)
    const user = authUser(request)
    await withUser(user.id, (client) =>
      client.query('select public.update_print_label_status($1, $2, $3)', [
        body.batchId,
        body.printerName,
        body.failedUniqueCodes,
      ])
    )
    return reply.code(204).send()
  })
}
