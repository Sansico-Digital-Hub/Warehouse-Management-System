import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { config } from '../config.js'
import { ApiError } from '../errors.js'
import { withApi, withUser } from '../db.js'
import { hashPassword, isLegacyHash, verifyPassword } from '../auth/passwords.js'
import { signAccessToken } from '../auth/jwt.js'
import {
  clearAuthCookies,
  REFRESH_COOKIE,
  setAuthCookies,
} from '../auth/cookies.js'
import { writeAuditLog } from '../auth/audit.js'
import {
  authUser,
  requireAuth,
  requireRole,
  requireTransactionAccess,
} from '../auth/middleware.js'
import {
  createRefreshToken,
  revokeRefreshToken,
  rotateRefreshToken,
} from '../auth/session.js'

interface CredentialRow {
  user_id: string
  email: string
  password_hash: string
  name: string
  nik: string
  role: string
  approved: boolean
  must_change_password: boolean
  comp_code?: string | null
}

interface ProfileRow {
  id: string
  name: string
  nik: string
  role: string
  approved: boolean
  must_change_password: boolean
  comp_code: string | null
}

const loginSchema = z.object({
  nik: z.string().trim().min(1, 'NIK wajib diisi'),
  password: z.string().min(1, 'Password wajib diisi'),
})

const signupSchema = z.object({
  name: z.string().trim().min(1, 'Name wajib diisi'),
  nik: z.string().trim().min(1, 'NIK wajib diisi'),
  password: z.string().min(6, 'Password minimal 6 karakter'),
})

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(6, 'Password minimal 6 karakter'),
})

const resetPasswordSchema = z.object({
  password: z.string().min(6, 'Password minimal 6 karakter'),
})

const verifyOperatorSchema = z.object({
  nik: z.string().trim().min(1, 'NIK wajib diisi'),
})

const createUserSchema = z.object({
  name: z.string().trim().min(1),
  nik: z.string().trim().min(1),
  password: z.string().min(6),
  role: z.enum(['staff', 'admin', 'user-desktop', 'admin-pc', 'super-admin']),
})

function normalizeNik(value: string): string {
  return value.trim().replace(/\s+/g, '').toLowerCase()
}

function publicUser(row: CredentialRow | ProfileRow) {
  const mustChange =
    'must_change_password' in row ? row.must_change_password : false
  return {
    id: 'user_id' in row ? row.user_id : row.id,
    name: row.name,
    nik: row.nik,
    role: row.role,
    approved: row.approved,
    compCode: row.comp_code ?? null,
    mustChangePassword: mustChange,
  }
}

async function getCredentials(nik: string): Promise<CredentialRow | null> {
  const { rows } = await withApi((client) =>
    client.query<CredentialRow>('select * from public.api_get_credentials($1)', [nik])
  )
  return rows[0] ?? null
}

async function getProfile(userId: string): Promise<ProfileRow | null> {
  return withUser(userId, async (client) => {
    const { rows } = await client.query<ProfileRow>(
      `select id, name, nik, role, approved, must_change_password, comp_code
         from public.profiles
        where id = $1`,
      [userId]
    )
    return rows[0] ?? null
  })
}

async function issueSession(
  reply: FastifyReply,
  request: FastifyRequest,
  user: { id: string; name: string; nik: string; role: string; approved: boolean; mustChangePassword: boolean }
): Promise<void> {
  const accessToken = await signAccessToken({
    sub: user.id,
    role: user.role,
    approved: user.approved,
    name: user.name,
    nik: user.nik,
  })
  const refreshToken = await createRefreshToken(
    user.id,
    request.headers['user-agent'],
    request.ip
  )
  setAuthCookies(reply, accessToken, refreshToken)
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const signupAttempts = new Map<string, number[]>()

  const checkSignupRateLimit = (ip: string): void => {
    const now = Date.now()
    const windowMs = config.signupWindowMinutes * 60_000
    const cutoff = now - windowMs

    if (signupAttempts.size > 1000) {
      for (const [key, entries] of signupAttempts) {
        const recent = entries.filter((ts) => ts > cutoff)
        if (recent.length === 0) signupAttempts.delete(key)
        else signupAttempts.set(key, recent)
      }
    }

    const recent = (signupAttempts.get(ip) ?? []).filter((ts) => ts > cutoff)
    if (recent.length >= config.signupMaxAttempts) {
      signupAttempts.set(ip, recent)
      throw new ApiError(
        429,
        'Terlalu banyak percobaan pendaftaran. Coba lagi beberapa menit lagi.',
        'RATE_LIMITED'
      )
    }

    recent.push(now)
    signupAttempts.set(ip, recent)
  }

  app.post('/api/auth/login', async (request, reply) => {
    const body = loginSchema.parse(request.body)
    const nik = normalizeNik(body.nik)

    const credentials = await getCredentials(nik)
    if (!credentials) {
      throw new ApiError(401, 'Invalid NIK or password.', 'INVALID_CREDENTIALS')
    }

    if (!(await verifyPassword(body.password, credentials.password_hash))) {
      throw new ApiError(401, 'Invalid NIK or password.', 'INVALID_CREDENTIALS')
    }

    if (!credentials.approved) {
      throw new ApiError(
        403,
        'Your account is not approved yet. Wait for admin approval.',
        'NOT_APPROVED'
      )
    }

    if (isLegacyHash(credentials.password_hash)) {
      const upgraded = await hashPassword(body.password)
      await withApi((client) =>
        client.query('select public.api_set_password_hash($1, $2)', [
          credentials.user_id,
          upgraded,
        ])
      )
    }

    const profile = await getProfile(credentials.user_id)
    const user = publicUser(profile ?? credentials)
    await issueSession(reply, request, user)
    return { user }
  })

  app.post('/api/auth/signup', async (request, reply) => {
    checkSignupRateLimit(request.ip)
    const body = signupSchema.parse(request.body)
    const nik = normalizeNik(body.nik)
    if (!/^[a-z0-9]+$/i.test(nik)) {
      throw new ApiError(400, 'NIK may only contain letters and numbers.')
    }

    const existing = await getCredentials(nik)
    if (existing) {
      throw new ApiError(409, 'NIK sudah terdaftar.', 'NIK_EXISTS')
    }

    const passwordHash = await hashPassword(body.password)
    const email = `${nik}@${config.emailDomain}`

    const { rows } = await withApi((client) =>
      client.query<{ id: string }>(
        'select public.api_register_user($1, $2, $3, $4) as id',
        [email, passwordHash, body.name, nik]
      )
    )

    const userId = rows[0]?.id
    if (!userId) throw new ApiError(500, 'Gagal membuat akun.')

    const credentials = await getCredentials(nik)
    if (!credentials) throw new ApiError(500, 'Gagal membaca akun baru.')

    const profile = await getProfile(userId)
    const user = publicUser(profile ?? credentials)
    await issueSession(reply, request, user)
    return { user, needsConfirmation: false }
  })

  app.post('/api/auth/refresh', async (request, reply) => {
    const raw = request.cookies[REFRESH_COOKIE]
    if (!raw) {
      clearAuthCookies(reply)
      throw new ApiError(401, 'Session expired.', 'SESSION_EXPIRED')
    }

    const rotated = await rotateRefreshToken(raw)
    if (!rotated) {
      clearAuthCookies(reply)
      throw new ApiError(401, 'Session expired.', 'SESSION_EXPIRED')
    }

    const profile = await getProfile(rotated.userId)
    if (!profile || !profile.approved) {
      clearAuthCookies(reply)
      throw new ApiError(401, 'Session tidak valid.', 'SESSION_EXPIRED')
    }

    const accessToken = await signAccessToken({
      sub: profile.id,
      role: profile.role,
      approved: profile.approved,
      name: profile.name,
      nik: profile.nik,
    })
    setAuthCookies(reply, accessToken, rotated.token)

    return { user: publicUser(profile) }
  })

  app.post('/api/auth/logout', async (request, reply) => {
    const raw = request.cookies[REFRESH_COOKIE]
    if (raw) await revokeRefreshToken(raw)
    clearAuthCookies(reply)
    return reply.code(204).send()
  })

  app.get('/api/auth/me', { preHandler: requireAuth }, async (request) => {
    const current = authUser(request)
    const profile = await getProfile(current.id)
    if (!profile) throw new ApiError(401, 'Sesi tidak valid.', 'SESSION_EXPIRED')
    return { user: publicUser(profile) }
  })

  app.post(
    '/api/auth/change-password',
    { preHandler: requireAuth },
    async (request, reply) => {
      const current = authUser(request)
      const body = changePasswordSchema.parse(request.body)

      const credentials = await getCredentials(current.nik)
      if (!credentials) throw new ApiError(401, 'Sesi tidak valid.')

      if (!(await verifyPassword(body.currentPassword, credentials.password_hash))) {
        throw new ApiError(400, 'Password lama salah.', 'INVALID_PASSWORD')
      }

      const nextHash = await hashPassword(body.newPassword)
      await withApi((client) =>
        client.query('select public.api_set_password_hash($1, $2)', [
          current.id,
          nextHash,
        ])
      )
      await withUser(current.id, (client) =>
        client.query(
          'update public.profiles set must_change_password = false where id = $1',
          [current.id]
        )
      )

      return reply.code(204).send()
    }
  )

  app.post(
    '/api/auth/verify-operator',
    { preHandler: requireTransactionAccess },
    async (request) => {
      const body = verifyOperatorSchema.parse(request.body)
      const nik = normalizeNik(body.nik)
      if (!/^[a-z0-9]+$/i.test(nik)) {
        throw new ApiError(400, 'NIK may only contain letters and numbers.')
      }

      const credentials = await getCredentials(nik)
      if (!credentials) {
        throw new ApiError(404, 'NIK tidak ditemukan.', 'OPERATOR_NOT_FOUND')
      }
      if (!credentials.approved) {
        throw new ApiError(403, 'Akun NIK belum disetujui.', 'OPERATOR_NOT_APPROVED')
      }

      return {
        operator: {
          id: credentials.user_id,
          nik: credentials.nik.toUpperCase(),
          name: credentials.name,
        },
      }
    }
  )

  app.post(
    '/api/admin/users/:id/reset-password',
    { preHandler: requireRole('super-admin') },
    async (request, reply) => {
      const params = z.object({ id: z.string().uuid() }).parse(request.params)
      const body = resetPasswordSchema.parse(request.body)
      const actor = authUser(request)
      const nextHash = await hashPassword(body.password)

      await withApi((client) =>
        client.query('select public.api_reset_password($1, $2)', [
          params.id,
          nextHash,
        ])
      )
      await writeAuditLog({
        actorId: actor.id,
        action: 'reset_password',
        targetId: params.id,
        ip: request.ip,
      })

      return reply.code(204).send()
    }
  )

  app.post(
    '/api/admin/users',
    { preHandler: requireRole('super-admin') },
    async (request) => {
      const body = createUserSchema.parse(request.body)
      const actor = authUser(request)
      const nik = normalizeNik(body.nik)
      if (!/^[a-z0-9]+$/i.test(nik)) {
        throw new ApiError(400, 'NIK may only contain letters and numbers.')
      }

      if (await getCredentials(nik)) {
        throw new ApiError(409, 'NIK sudah terdaftar.', 'NIK_EXISTS')
      }

      const passwordHash = await hashPassword(body.password)
      const email = `${nik}@${config.emailDomain}`

      const { rows } = await withApi((client) =>
        client.query<{ id: string }>(
          'select public.api_register_user($1, $2, $3, $4) as id',
          [email, passwordHash, body.name, nik]
        )
      )
      const userId = rows[0]?.id
      if (!userId) throw new ApiError(500, 'Gagal membuat akun.')

      await withUser(actor.id, (client) =>
        client.query('select public.admin_set_user($1, $2, $3)', [
          userId,
          true,
          body.role,
        ])
      )
      await writeAuditLog({
        actorId: actor.id,
        action: 'create_user',
        targetId: userId,
        metadata: { nik, role: body.role },
        ip: request.ip,
      })

      const credentials = await getCredentials(nik)
      if (!credentials) throw new ApiError(500, 'Gagal membaca akun baru.')
      const profile = await getProfile(userId)
      return { user: publicUser(profile ?? credentials) }
    }
  )
}
