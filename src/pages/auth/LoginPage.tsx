import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { PrintecLogo } from '../../components/PrintecLogo'

const MAX_FAILED_ATTEMPTS = 5
const LOCKOUT_SECONDS = 60
const RATE_LIMIT_COOLDOWN_SECONDS = 300
const LOCKOUT_KEY = 'wms.loginLockoutUntil'

export function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { session, user, signIn } = useAuth()

  const [nik, setNik] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [failedCount, setFailedCount] = useState(0)
  const [lockoutRemaining, setLockoutRemaining] = useState(() => {
    const until = Number(localStorage.getItem(LOCKOUT_KEY) || 0)
    return Math.max(0, Math.ceil((until - Date.now()) / 1000))
  })

  const fromPath =
    (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || ''

  useEffect(() => {
    if (!session || !user || !user.approved) return
    navigate(
      fromPath ||
        (user.isAdminPc
          ? '/admin/labels'
          : user.isAdmin || user.isSuperAdmin
          ? '/admin'
          : '/'),
      { replace: true }
    )
  }, [session, user, fromPath, navigate])

  useEffect(() => {
    if (lockoutRemaining <= 0) return

    const timer = setInterval(() => {
      setLockoutRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(timer)
          localStorage.removeItem(LOCKOUT_KEY)
          setFailedCount(0)
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => clearInterval(timer)
  }, [lockoutRemaining])

  const startLockout = (seconds: number) => {
    const until = Date.now() + seconds * 1000
    localStorage.setItem(LOCKOUT_KEY, String(until))
    setLockoutRemaining(seconds)
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (lockoutRemaining > 0 || isLoading) return

    if (!nik.trim() || !password) {
      setErrorMessage('Please fill in all fields')
      return
    }

    setIsLoading(true)
    setErrorMessage(null)

    try {
      const profile = await signIn(nik, password)
      navigate(
        fromPath ||
          (profile.isAdminPc
            ? '/admin/labels'
            : profile.isAdmin || profile.isSuperAdmin
            ? '/admin'
            : '/'),
        { replace: true }
      )
    } catch (err) {
      const nextFailed = failedCount + 1
      setFailedCount(nextFailed)

      const message = err instanceof Error ? err.message : 'Sign in failed'
      const isRateLimit = /rate limit|429|too many/i.test(message)

      if (isRateLimit || nextFailed >= MAX_FAILED_ATTEMPTS) {
        startLockout(isRateLimit ? RATE_LIMIT_COOLDOWN_SECONDS : LOCKOUT_SECONDS)
      }
      setErrorMessage(message)
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC] p-4 select-none">
      <div className="w-full max-w-sm rounded-2xl bg-white p-7 border border-[#E2E8F0] shadow-sm flex flex-col items-center">
        <PrintecLogo className="w-14 h-14 mb-5" />

        <h1 className="text-xl font-bold text-[#0F172A] tracking-tight text-center">
          Warehouse Management System
        </h1>

        {lockoutRemaining > 0 && (
          <div className="mt-4 w-full rounded-xl bg-[#FEE2E2] p-3 text-xs font-semibold text-[#DC2626] text-center">
            Wait {lockoutRemaining}s before trying again.
          </div>
        )}

        {errorMessage && lockoutRemaining <= 0 && (
          <div className="mt-4 w-full rounded-xl bg-[#FEE2E2] p-3 text-xs font-semibold text-[#DC2626] flex items-center justify-center gap-1.5">
            <span className="material-symbols-outlined text-base">error</span>
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 w-full space-y-4 text-left">
          <div>
            <label className="text-xs font-semibold text-[#475569] block mb-1">NIK</label>
            <input
              type="text"
              className="w-full h-11 px-3.5 bg-white border border-[#CBD5E1] rounded-xl font-mono text-sm font-medium text-[#0F172A] focus:outline-none focus:border-[#1E3A8A] focus:ring-1 focus:ring-[#1E3A8A]"
              placeholder="NIK"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={nik}
              onChange={(e) => setNik(e.target.value)}
              disabled={isLoading || lockoutRemaining > 0}
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-[#475569] block mb-1">Password</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                className="w-full h-11 pl-3.5 pr-11 bg-white border border-[#CBD5E1] rounded-xl text-sm font-medium text-[#0F172A] focus:outline-none focus:border-[#1E3A8A] focus:ring-1 focus:ring-[#1E3A8A]"
                placeholder="Password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading || lockoutRemaining > 0}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#64748B] hover:text-[#0F172A]"
              >
                <span className="material-symbols-outlined text-lg">
                  {showPassword ? 'visibility_off' : 'visibility'}
                </span>
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading || lockoutRemaining > 0}
            className="w-full h-12 mt-2 bg-[#1E3A8A] hover:bg-[#1e40af] text-white font-semibold text-sm rounded-xl transition active:scale-[0.98] shadow-sm flex items-center justify-center gap-2"
          >
            {isLoading ? (
              <span className="material-symbols-outlined animate-spin text-lg">progress_activity</span>
            ) : (
              <span>Sign In</span>
            )}
          </button>
        </form>

        <div className="mt-6 text-xs text-[#64748B]">
          Not registered yet?{' '}
          <Link to="/signup" className="font-semibold text-[#1E3A8A] hover:underline">
            Sign Up
          </Link>
        </div>
      </div>
    </div>
  )
}
