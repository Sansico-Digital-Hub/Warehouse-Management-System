import React, { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { http } from '../lib/http'
import { normalizeNik } from '../lib/auth'

export interface AuthUser {
  id: string
  name: string
  nik: string
  role: 'staff' | 'admin' | 'user-desktop' | 'admin-pc' | 'super-admin'
  approved: boolean
  compCode: string | null
  isAdmin: boolean
  isAdminPc: boolean
  isSuperAdmin: boolean
  isUserDesktop: boolean
}

export interface UserProfile {
  id: string
  name: string
  nik: string
  role: AuthUser['role']
  approved: boolean
  compCode: string | null
  mustChangePassword: boolean
}

export interface AuthSession {
  user: { id: string }
}

export interface SignUpResult {
  user: AuthUser | null
  needsConfirmation: boolean
}

interface ApiUser {
  id: string
  name: string
  nik: string
  role: AuthUser['role']
  approved: boolean
  compCode?: string | null
  mustChangePassword?: boolean
}

interface AuthContextValue {
  session: AuthSession | null
  loading: boolean
  user: AuthUser | null
  profile: UserProfile | null
  refreshProfile: () => Promise<UserProfile | null>
  signIn: (nik: string, password: string) => Promise<AuthUser>
  signUp: (name: string, nik: string, password: string) => Promise<SignUpResult>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  loading: true,
  user: null,
  profile: null,
  refreshProfile: async () => null,
  signIn: async () => ({ id: '', name: '', nik: '', role: 'staff', approved: false, compCode: null, isAdmin: false, isAdminPc: false, isSuperAdmin: false, isUserDesktop: false }),
  signUp: async () => ({ user: null, needsConfirmation: false }),
  signOut: async () => { },
})

function authUserFromApi(row: ApiUser | null): AuthUser | null {
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    nik: row.nik,
    role: row.role,
    approved: row.approved,
    compCode: row.compCode ?? null,
    isAdmin: row.role === 'admin' && row.approved,
    isAdminPc: row.role === 'admin-pc' && row.approved,
    isSuperAdmin: row.role === 'super-admin' && row.approved,
    isUserDesktop: row.role === 'user-desktop',
  }
}

function profileFromApi(row: ApiUser): UserProfile {
  return {
    id: row.id,
    name: row.name,
    nik: row.nik,
    role: row.role,
    approved: row.approved,
    compCode: row.compCode ?? null,
    mustChangePassword: Boolean(row.mustChangePassword),
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)

  const applyUser = useCallback((row: ApiUser | null): UserProfile | null => {
    const nextProfile = row ? profileFromApi(row) : null
    const nextUser = authUserFromApi(row)
    setProfile(nextProfile)
    setUser(nextUser)
    setSession(nextUser ? { user: { id: nextUser.id } } : null)
    return nextProfile
  }, [])

  const clear = useCallback(() => {
    setSession(null)
    setProfile(null)
    setUser(null)
  }, [])

  useEffect(() => {
    let active = true

    void (async () => {
      try {
        const data = await http.get<{ user: ApiUser }>('/api/auth/me')
        if (active) applyUser(data.user)
      } catch {
        if (active) clear()
      } finally {
        if (active) setLoading(false)
      }
    })()

    const onUnauthorized = () => clear()
    window.addEventListener('wms:unauthorized', onUnauthorized)

    return () => {
      active = false
      window.removeEventListener('wms:unauthorized', onUnauthorized)
    }
  }, [applyUser, clear])

  const refreshProfile = useCallback(async (): Promise<UserProfile | null> => {
    try {
      const data = await http.get<{ user: ApiUser }>('/api/auth/me')
      return applyUser(data.user)
    } catch {
      clear()
      return null
    }
  }, [applyUser, clear])

  const signIn = useCallback(
    async (nik: string, password: string): Promise<AuthUser> => {
      const cleanNik = normalizeNik(nik)

      if (!cleanNik || !password) {
        throw new Error('NIK and password are required')
      }

      const data = await http.authPost<{ user: ApiUser }>('/api/auth/login', {
        nik: cleanNik,
        password,
      })

      const signedIn = authUserFromApi(data.user)
      if (!signedIn) throw new Error('Invalid NIK or password')

      applyUser(data.user)
      return signedIn
    },
    [applyUser]
  )

  const signUp = useCallback(
    async (name: string, nik: string, password: string): Promise<SignUpResult> => {
      const cleanName = name.trim()
      const cleanNik = normalizeNik(nik)

      if (!cleanName || !cleanNik || !password) {
        throw new Error('Name, NIK, and password are required')
      }
      if (!/^[a-z0-9]+$/i.test(cleanNik)) {
        throw new Error('NIK may only contain letters and numbers')
      }

      const data = await http.authPost<{ user: ApiUser; needsConfirmation?: boolean }>(
        '/api/auth/signup',
        { name: cleanName, nik: cleanNik, password }
      )

      if (!data?.user) {
        return { user: null, needsConfirmation: true }
      }

      const signedUp = authUserFromApi(data.user)
      applyUser(data.user)
      return { user: signedUp, needsConfirmation: false }
    },
    [applyUser]
  )

  const signOut = useCallback(async () => {
    try {
      await http.post<void>('/api/auth/logout', {})
    } finally {
      clear()
    }
  }, [clear])

  return (
    <AuthContext.Provider
      value={{ session, loading, user, profile, refreshProfile, signIn, signUp, signOut }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
