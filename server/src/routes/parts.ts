import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withUser } from '../db.js'
import { authUser, requireApproved, requireBarcodeAccess, requireBarcodeWrite } from '../auth/middleware.js'

const partInput = z.object({
  part: z.string().trim().min(1),
  description: z.string().trim().nullable().optional(),
  qty: z.number().int().nonnegative(),
})

const needsMdBody = z.object({
  part: z.string().trim().min(1),
  needsMd: z.boolean(),
})

const partBody = z.object({ part: z.string().trim().min(1) })

const upsertBody = z.object({ rows: z.array(partInput) })

export async function partRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/parts-master', { preHandler: requireApproved }, async (request) => {
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select part, description, color, qty, from_loc, to_loc, packing,
                workcentre, countpoint, include, needs_md
           from public.parts_master
          order by part asc`
      )
    )
    return rows
  })

  app.get('/api/barcode-data', { preHandler: requireBarcodeAccess }, async (request) => {
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select part, description, qty, needs_md
           from public.parts_master
          order by part asc`
      )
    )
    return rows
  })

  app.post('/api/barcode-data', { preHandler: requireBarcodeWrite }, async (request) => {
    const body = partInput.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `insert into public.parts_master (part, description, qty)
         values (upper(trim($1)), $2, $3)
         returning *`,
        [body.part, body.description ?? null, body.qty]
      )
    )
    return rows[0]
  })

  app.put('/api/barcode-data', { preHandler: requireBarcodeWrite }, async (request) => {
    const body = partInput.parse(request.body)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `update public.parts_master
            set description = $2,
                qty = $3
          where part = $1
          returning *`,
        [body.part, body.description ?? null, body.qty]
      )
    )
    return rows[0] ?? null
  })

  app.patch(
    '/api/barcode-data/needs-md',
    { preHandler: requireBarcodeWrite },
    async (request, reply) => {
      const body = needsMdBody.parse(request.body)
      const user = authUser(request)
      await withUser(user.id, (client) =>
        client.query(
          `update public.parts_master
              set needs_md = $2
            where part = $1`,
          [body.part, body.needsMd]
        )
      )
      return reply.code(204).send()
    }
  )

  app.post(
    '/api/barcode-data/delete',
    { preHandler: requireBarcodeWrite },
    async (request, reply) => {
      const body = partBody.parse(request.body)
      const user = authUser(request)
      await withUser(user.id, (client) =>
        client.query('delete from public.parts_master where part = $1', [body.part])
      )
      return reply.code(204).send()
    }
  )

  app.post(
    '/api/barcode-data/upsert',
    { preHandler: requireBarcodeWrite },
    async (request) => {
      const body = upsertBody.parse(request.body)
      if (body.rows.length === 0) return { count: 0 }

      const user = authUser(request)
      await withUser(user.id, async (client) => {
        for (const row of body.rows) {
          await client.query(
            `insert into public.parts_master (part, description, qty)
             values (upper(trim($1)), $2, $3)
             on conflict (part) do update
               set description = excluded.description,
                   qty = excluded.qty,
                   updated_at = now()`,
            [row.part, row.description ?? null, row.qty]
          )
        }
      })

      return { count: body.rows.length }
    }
  )
}
