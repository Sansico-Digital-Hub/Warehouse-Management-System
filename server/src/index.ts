import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import compress from '@fastify/compress'
import { ZodError } from 'zod'
import { config } from './config.js'
import { pool } from './db.js'
import { ApiError, mapPgError } from './errors.js'
import { authRoutes } from './routes/auth.js'
import { locatorRoutes } from './routes/locators.js'
import { itemRoutes } from './routes/items.js'
import { partRoutes } from './routes/parts.js'
import { labelRoutes } from './routes/labels.js'
import { logRoutes } from './routes/logs.js'
import { adminRoutes } from './routes/admin.js'
import { rpcRoutes } from './routes/rpc.js'

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

function isAllowedOrigin(origin: string, hostHeader: string | undefined): boolean {
  if (config.allowedOrigins.length > 0) {
    return config.allowedOrigins.includes(origin)
  }
  if (!hostHeader) return false
  try {
    return new URL(origin).host === hostHeader
  } catch {
    return false
  }
}

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
    },
    trustProxy: config.trustProxy,
  })

  await app.register(cookie)

  await app.register(compress, {
    global: true,
    threshold: 1024,
    encodings: ['gzip', 'deflate'],
  })

  app.addHook('onRequest', async (request) => {
    if (!MUTATING_METHODS.has(request.method)) return
    const origin = request.headers.origin
    if (!origin) return

    const forwardedHost = request.headers['x-forwarded-host']
    const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ?? request.headers.host
    if (!isAllowedOrigin(origin, host)) {
      throw new ApiError(403, 'Origin tidak diizinkan.', 'CSRF_FORBIDDEN')
    }
  })

  app.addHook('onSend', async (_request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin')
    reply.header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()')
  })

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      const first = error.issues[0]
      return reply.code(400).send({
        error: first?.message ?? 'Input tidak valid.',
        code: 'VALIDATION_ERROR',
      })
    }

    if (error instanceof ApiError) {
      return reply.code(error.status).send({ error: error.message, code: error.code })
    }

    const mapped = mapPgError(error)
    if (mapped.status >= 500) {
      request.log.error(error)
    }
    return reply.code(mapped.status).send({ error: mapped.message, code: mapped.code })
  })

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({ error: 'Endpoint tidak ditemukan.' })
  })

  app.get('/api/health', async () => {
    const { rows } = await pool.query('select now() as now')
    return { ok: true, now: rows[0]?.now ?? null }
  })

  await authRoutes(app)
  await locatorRoutes(app)
  await itemRoutes(app)
  await partRoutes(app)
  await labelRoutes(app)
  await logRoutes(app)
  await adminRoutes(app)
  await rpcRoutes(app)

  app.addHook('onClose', async () => {
    await pool.end()
  })

  return app
}

async function main() {
  const app = await buildApp()
  await app.listen({ port: config.port, host: '0.0.0.0' })
}

const isDirectRun = process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js')
if (isDirectRun) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
