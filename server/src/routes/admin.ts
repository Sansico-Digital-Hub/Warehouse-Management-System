import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withApi, withUser } from '../db.js'
import { ApiError } from '../errors.js'
import { writeAuditLog } from '../auth/audit.js'
import { authUser, requireAdmin, requireRole } from '../auth/middleware.js'

const idParams = z.object({ id: z.string().uuid() })
const setUserBody = z.object({
  approved: z.boolean(),
  role: z.enum(['staff', 'admin', 'user-desktop', 'admin-pc', 'super-admin']),
})
const setCompCodeBody = z.object({
  compCode: z.string().trim().max(64),
})
const locatorBody = z.object({ locatorId: z.string().uuid() })

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/profiles',
    { preHandler: requireAdmin },
    async (request) => {
      const user = authUser(request)
      const { rows } = await withUser(user.id, (client) =>
        client.query(
          `select *
             from public.profiles
            order by approved asc, name asc`
        )
      )
      return rows
    }
  )

  app.patch(
    '/api/profiles/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const params = idParams.parse(request.params)
      const body = setUserBody.parse(request.body)
      const user = authUser(request)
      if (body.role === 'super-admin' && user.role !== 'super-admin') {
        throw new ApiError(
          403,
          'Hanya super-admin yang dapat menetapkan atau mengubah akun super-admin.',
          'FORBIDDEN'
        )
      }
      await withUser(user.id, async (client) => {
        if (user.role !== 'super-admin') {
          const { rows } = await client.query<{ role: string }>(
            'select role from public.profiles where id = $1',
            [params.id]
          )
          if (rows[0]?.role === 'super-admin') {
            throw new ApiError(
              403,
              'Hanya super-admin yang dapat menetapkan atau mengubah akun super-admin.',
              'FORBIDDEN'
            )
          }
        }
        await client.query('select public.admin_set_user($1, $2, $3)', [
          params.id,
          body.approved,
          body.role,
        ])
      })
      await writeAuditLog({
        actorId: user.id,
        action: 'admin_set_user',
        targetId: params.id,
        metadata: { approved: body.approved, role: body.role },
        ip: request.ip,
      })
      return reply.code(204).send()
    }
  )

  app.patch(
    '/api/profiles/:id/comp-code',
    { preHandler: requireRole('super-admin') },
    async (request) => {
      const params = idParams.parse(request.params)
      const body = setCompCodeBody.parse(request.body)
      const user = authUser(request)
      const { rows } = await withUser(user.id, (client) =>
        client.query<{ comp_code: string | null }>(
          'select public.admin_set_comp_code($1, $2) as comp_code',
          [params.id, body.compCode]
        )
      )
      const compCode = rows[0]?.comp_code ?? null
      await writeAuditLog({
        actorId: user.id,
        action: 'admin_set_comp_code',
        targetId: params.id,
        metadata: { compCode },
        ip: request.ip,
      })
      return { compCode }
    }
  )

  app.delete(
    '/api/profiles/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const params = idParams.parse(request.params)
      const user = authUser(request)
      await withUser(user.id, async (client) => {
        if (user.role !== 'super-admin') {
          const { rows } = await client.query<{ role: string }>(
            'select role from public.profiles where id = $1',
            [params.id]
          )
          if (rows[0]?.role === 'super-admin') {
            throw new ApiError(
              403,
              'Hanya super-admin yang dapat menghapus akun super-admin.',
              'FORBIDDEN'
            )
          }
        }
        await client.query('select public.admin_delete_user($1)', [params.id])
      })
      await writeAuditLog({
        actorId: user.id,
        action: 'admin_delete_user',
        targetId: params.id,
        ip: request.ip,
      })
      return reply.code(204).send()
    }
  )

  app.post(
    '/api/admin/users/:id/force-logout',
    { preHandler: requireRole('super-admin') },
    async (request, reply) => {
      const params = idParams.parse(request.params)
      const actor = authUser(request)
      const { rowCount } = await withApi((client) =>
        client.query(
          `update public.auth_sessions
              set revoked_at = now()
            where user_id = $1
              and revoked_at is null`,
          [params.id]
        )
      )
      await writeAuditLog({
        actorId: actor.id,
        action: 'force_logout',
        targetId: params.id,
        metadata: { revokedSessions: rowCount ?? 0 },
        ip: request.ip,
      })
      return reply.code(204).send()
    }
  )

  app.post(
    '/api/admin/locators/delete',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const body = locatorBody.parse(request.body)
      const user = authUser(request)
      await withUser(user.id, (client) =>
        client.query('select public.admin_delete_locator($1)', [body.locatorId])
      )
      await writeAuditLog({
        actorId: user.id,
        action: 'admin_delete_locator',
        targetId: body.locatorId,
        ip: request.ip,
      })
      return reply.code(204).send()
    }
  )
}
