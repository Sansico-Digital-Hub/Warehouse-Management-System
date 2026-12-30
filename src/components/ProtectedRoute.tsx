import React from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { adminHomePath } from '../lib/auth'
import { PendingApprovalPage } from '../pages/auth/PendingApprovalPage'

interface Props {
  children: React.ReactNode
  requireAdmin?: boolean
  requireAdminArea?: boolean
  adminOnly?: boolean
  superAdminOnly?: boolean
  blockSuperAdmin?: boolean
  staffOnly?: boolean
  blockDesktop?: boolean
  blockStaff?: boolean
}

export function ProtectedRoute({
  children,
  requireAdmin = false,
  requireAdminArea = false,
  adminOnly = false,
  superAdminOnly = false,
  blockSuperAdmin = false,
  staffOnly = false,
  blockDesktop = false,
  blockStaff = false,
}: Props) {
  const { session, loading, user } = useAuth()
  const location = useLocation()

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-surface-subtle">
        <span className="material-symbols-rounded animate-spin text-primary-600 text-4xl">
          progress_activity
        </span>
      </div>
    )
  }

  if (!session || !user) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  if (!user.approved) {
    return <PendingApprovalPage />
  }

  const isSuperAdmin = user.isSuperAdmin
  const adminHome = adminHomePath(user)

  if (requireAdminArea && !user.isAdmin && !user.isSuperAdmin && !user.isAdminPc) {
    return <Navigate to="/" replace />
  }

  if (requireAdmin && !user.isAdmin && !user.isSuperAdmin) {
    return <Navigate to="/" replace />
  }

  if (superAdminOnly && !isSuperAdmin) {
    return <Navigate to={adminHomePath(user)} replace />
  }

  if (blockSuperAdmin && isSuperAdmin) {
    return <Navigate to={adminHome} replace />
  }

  if (adminOnly && user.isAdminPc) {
    return <Navigate to="/admin/labels" replace />
  }

  if (staffOnly && (user.isAdmin || user.isSuperAdmin || user.isAdminPc)) {
    return <Navigate to={adminHome} replace />
  }

  if (blockDesktop && user.isUserDesktop) {
    return <Navigate to="/" replace />
  }

  if (blockStaff && user.role === 'staff') {
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}
