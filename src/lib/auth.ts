export function normalizeNik(value: string): string {
  return value.trim().replace(/\s+/g, '')
}

export interface AdminRoleFlags {
  isAdmin?: boolean
  isAdminPc?: boolean
  isSuperAdmin?: boolean
}

export function adminHomePath(user: AdminRoleFlags | null | undefined): string {
  if (!user) return '/'
  if (user.isSuperAdmin) return '/admin'
  if (user.isAdmin) return '/admin/pivot'
  if (user.isAdminPc) return '/admin/labels'
  return '/'
}

export function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function getEmailDomain(): string {
  return ((import.meta.env.VITE_AUTH_EMAIL_DOMAIN as string | undefined) ?? '')
    .trim()
    .toLowerCase()
}

export function authEmailForNik(nik: string): string {
  return `${normalizeNik(nik).toLowerCase()}@${getEmailDomain()}`
}

export function describeAuthError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const lower = message.toLowerCase()
  const status = typeof error === 'object' && error !== null && 'status' in error
    ? Number((error as { status?: unknown }).status)
    : undefined
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code ?? '')
    : ''

  if (
    status === 429 ||
    code === 'RATE_LIMITED' ||
    lower.includes('rate limit')
  ) {
    return 'Too many sign-in attempts. Wait a few minutes, then try again.'
  }
  if (status === 403 || code === 'NOT_APPROVED') {
    return 'Your account is not approved yet. Wait for admin approval.'
  }
  if (lower.includes('invalid login credentials') || code === 'INVALID_CREDENTIALS') {
    return 'Invalid NIK or password.'
  }
  return message || 'Authentication failed.'
}
