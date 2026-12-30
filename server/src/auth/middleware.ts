import type { FastifyReply, FastifyRequest } from 'fastify'
import { ApiError } from '../errors.js'
import { verifyAccessToken } from './jwt.js'
import { ACCESS_COOKIE } from './cookies.js'

export interface AuthUser {
  id: string
  role: string
  approved: boolean
  name: string
  nik: string
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser
  }
}

export async function requireAuth(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const token = request.cookies[ACCESS_COOKIE]
  if (!token) throw new ApiError(401, 'Unauthorized', 'UNAUTHENTICATED')

  try {
    const claims = await verifyAccessToken(token)
    request.authUser = {
      id: claims.sub,
      role: claims.role,
      approved: claims.approved,
      name: claims.name,
      nik: claims.nik,
    }
  } catch {
    throw new ApiError(401, 'Session expired. Please sign in again.', 'SESSION_EXPIRED')
  }
}

export async function requireApproved(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  await requireAuth(request, reply)
  if (!request.authUser?.approved) {
    throw new ApiError(403, 'Your account is not approved yet. Wait for admin approval.', 'NOT_APPROVED')
  }
}

export function requireRole(...roles: string[]) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await requireApproved(request, reply)
    const role = request.authUser?.role ?? ''
    if (!roles.includes(role)) {
      throw new ApiError(403, 'Anda tidak punya akses ke aksi ini.', 'FORBIDDEN')
    }
  }
}

export const OPERATIONAL_ROLES = ['staff', 'user-desktop', 'admin', 'super-admin'] as const
export const TRANSACTION_ROLES = ['user-desktop', 'admin', 'super-admin'] as const
export const LABEL_ROLES = ['admin-pc', 'admin'] as const
export const ADMIN_ROLES = ['admin', 'super-admin'] as const
export const BARCODE_ROLES = ['staff', 'user-desktop', 'admin', 'admin-pc', 'super-admin'] as const
export const BARCODE_WRITE_ROLES = ['admin', 'admin-pc', 'super-admin'] as const

export const requireOperational = requireRole(...OPERATIONAL_ROLES)
export const requireTransactionAccess = requireRole(...TRANSACTION_ROLES)
export const requireLabelsAccess = requireRole(...LABEL_ROLES)
export const requireAdmin = requireRole(...ADMIN_ROLES)
export const requireBarcodeAccess = requireRole(...BARCODE_ROLES)
export const requireBarcodeWrite = requireRole(...BARCODE_WRITE_ROLES)

export function authUser(request: FastifyRequest): AuthUser {
  if (!request.authUser) throw new ApiError(401, 'Unauthorized')
  return request.authUser
}
