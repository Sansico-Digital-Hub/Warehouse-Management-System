import 'dotenv/config'

const nodeEnv = process.env.NODE_ENV ?? 'development'
const isProduction = nodeEnv === 'production'

function readSecret(value: string | undefined, fallback: string): string {
  if (value && value.trim()) return value.trim()
  if (isProduction) {
    throw new Error('AUTH_JWT_SECRET wajib diisi di production')
  }
  return fallback
}

const databaseUrl = (process.env.DATABASE_URL ?? '').trim()
if (!databaseUrl) {
  throw new Error('DATABASE_URL wajib diisi (contoh: postgres://wms_api:...@localhost:5432/wms)')
}

const accessTokenTtlSeconds = Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900)

function parseOrigins(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function parseTrustProxy(
  raw: string | undefined
): boolean | string | string[] | ((address: string, hop: number) => boolean) {
  const trimmed = raw?.trim()
  if (!trimmed) return 'loopback, linklocal, uniquelocal'
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (/^\d+$/.test(trimmed)) {
    const maxHops = Number(trimmed)
    return (_address: string, hop: number) => hop <= maxHops
  }
  if (trimmed.includes(',')) {
    return trimmed
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
  }
  return trimmed
}

export const config = {
  nodeEnv,
  isProduction,
  port: Number(process.env.PORT ?? 8787),
  databaseUrl,
  jwtSecret: readSecret(process.env.AUTH_JWT_SECRET, 'dev-only-wms-secret-change-me'),
  emailDomain: (process.env.AUTH_EMAIL_DOMAIN ?? 'warehouse.local').trim().toLowerCase(),
  accessTokenTtlSeconds,
  refreshTokenDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 7),
  cookieSecure: (process.env.COOKIE_SECURE ?? String(isProduction)) === 'true',
  loginWindowMinutes: Number(process.env.LOGIN_WINDOW_MINUTES ?? 15),
  loginMaxFailures: Number(process.env.LOGIN_MAX_FAILURES ?? 10),
  signupWindowMinutes: Number(process.env.SIGNUP_WINDOW_MINUTES ?? 15),
  signupMaxAttempts: Number(process.env.SIGNUP_MAX_ATTEMPTS ?? 10),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  allowedOrigins: parseOrigins(process.env.CORS_ALLOWED_ORIGINS),
}
