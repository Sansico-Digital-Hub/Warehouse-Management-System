import {
  useEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
  type KeyboardEvent,
} from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  getLocatorSummaries,
  type LocatorSummary,
} from '../../lib/api'
import { useAuth } from '../../contexts/AuthContext'
import { adminHomePath } from '../../lib/auth'
import { useOnlineStatus } from '../../hooks/useOnlineStatus'
import { useToday } from '../../hooks/useToday'
import { AddLocatorModal } from '../../components/AddLocatorModal'
import { PrintecLogo } from '../../components/PrintecLogo'

function normalizeLocatorScan(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/^#+/, '')
    .replace(/[.\s]+$/, '')
}

const SCAN_AUTOSUBMIT_MS = 350

export function HomePage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const mode = searchParams.get('mode') === 'move' ? 'move' : 'in'
  const { user } = useAuth()
  const isOnline = useOnlineStatus()
  const today = useToday()
  const isDesktop = user?.role === 'user-desktop'

  useEffect(() => {
    if (user?.isAdminPc || user?.isAdmin || user?.isSuperAdmin) {
      navigate(adminHomePath(user), { replace: true })
    }
  }, [user, navigate])

  const [locators, setLocators] = useState<LocatorSummary[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearSearchTimer = useCallback(() => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
  }, [])

  useEffect(() => clearSearchTimer, [clearSearchTimer])

  const findLocatorMatch = useCallback(
    (value: string): LocatorSummary | null => {
      const needle = normalizeLocatorScan(value)
      if (!needle) return null
      return (
        locators.find((loc) => normalizeLocatorScan(loc.code) === needle) ?? null
      )
    },
    [locators]
  )

  const openLocatorMatch = useCallback(
    (value: string): boolean => {
      const match = findLocatorMatch(value)
      if (!match) return false
      navigate(`/locators/${match.id}?mode=${mode}`)
      return true
    },
    [findLocatorMatch, navigate, mode]
  )

  const handleSearchChange = (value: string) => {
    setSearchQuery(value)
    clearSearchTimer()
    if (!findLocatorMatch(value)) return
    searchTimerRef.current = setTimeout(() => {
      openLocatorMatch(value)
    }, SCAN_AUTOSUBMIT_MS)
  }

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    clearSearchTimer()
    openLocatorMatch(searchQuery)
  }

  const clearSearch = () => {
    clearSearchTimer()
    setSearchQuery('')
  }

  const loadData = useCallback(async () => {
    try {
      setError(null)
      const data = await getLocatorSummaries()
      setLocators(data)
    } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
      setError(err?.message || 'Failed to load locator list')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData, today])

  // Filter locators based on searchQuery
  const filteredLocators = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    if (!q) return locators
    return locators.filter(
      (loc) =>
        loc.code.toLowerCase().includes(q) ||
        (loc.description && loc.description.toLowerCase().includes(q)) ||
        (loc.last_item_name && loc.last_item_name.toLowerCase().includes(q))
    )
  }, [locators, searchQuery])

  return (
    <div className="flex min-h-screen flex-col bg-surface-subtle pb-28">
      {/* Sticky Header + Search Bar (IN / MOVE) */}
      <div className="sticky top-0 z-30 bg-surface-subtle">
        {/* Top App Header */}
        <header className="flex items-center justify-between border-b border-border bg-white/95 px-4 py-3 backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <PrintecLogo className="w-9 h-9 !rounded-xl" />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-ink">Locator List</h1>
              <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-700">
                {mode}
              </span>
              {/* Real Online connectivity dot */}
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  isOnline
                    ? 'bg-success-light text-success'
                    : 'bg-danger-light text-danger'
                }`}
                title={isOnline ? 'Connected to server' : 'Connection lost'}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isOnline ? 'bg-success' : 'bg-danger animate-ping'
                  }`}
                />
                {isOnline ? 'Online' : 'Offline'}
              </span>
            </div>
            <p className="text-[11px] text-ink-secondary">
              {user?.name ?? 'Printec Warehouse'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Back to Dashboard button */}
          <button
            type="button"
            onClick={() => navigate('/')}
            title="Back to Dashboard"
            className="flex h-10 items-center gap-1 px-3 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 active:scale-95 text-xs font-bold transition shadow-sm"
          >
            <span className="material-symbols-rounded text-lg">arrow_back</span>
            <span>Dashboard</span>
          </button>

          {/* Admin panel (admin role only) */}
          {(user?.isAdmin || user?.isSuperAdmin) && (
            <button
              type="button"
              onClick={() => navigate(adminHomePath(user))}
              title="Admin Database"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-primary-200 bg-primary-50 text-primary-700 active:scale-95"
            >
              <span className="material-symbols-rounded text-xl">
                admin_panel_settings
              </span>
            </button>
          )}
        </div>
        </header>

        {/* Search Bar (live filter only) */}
        <section className="border-b border-border bg-surface-subtle px-4 py-3">
          <div className="relative flex items-center">
            <span className="material-symbols-rounded absolute left-3.5 text-xl text-ink-muted pointer-events-none">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              autoFocus={isDesktop}
              onChange={(e) => handleSearchChange(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search or scan locator..."
              className="input-field pl-10 pr-10 font-medium"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={clearSearch}
                className="absolute right-2.5 p-1 text-ink-muted hover:text-ink"
              >
                <span className="material-symbols-rounded text-lg">cancel</span>
              </button>
            ) : null}
          </div>
        </section>
      </div>

      {/* Main Content: Locator List */}
      <main className="px-4 pt-4 flex-1">
        <div className="flex items-center justify-between pb-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-ink-secondary">
            Locators ({filteredLocators.length})
          </h2>
          <span className="text-[11px] font-medium text-ink-muted">
            {mode === 'move' ? 'Select source locator' : 'Select target locator'}
          </span>
        </div>

        {/* Loading state */}
        {isLoading && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <span className="material-symbols-rounded animate-spin text-3xl text-primary-600">
              progress_activity
            </span>
            <p className="mt-3 text-xs font-semibold text-ink-secondary">
              Loading locators...
            </p>
          </div>
        )}

        {/* Error state */}
        {error && !isLoading && (
          <div className="rounded-2xl border border-danger/20 bg-danger-light p-4 text-center">
            <span className="material-symbols-rounded text-3xl text-danger">
              error
            </span>
            <p className="mt-1 text-xs font-semibold text-danger">{error}</p>
            <button
              type="button"
              onClick={loadData}
              className="mt-3 inline-flex items-center gap-1 rounded-xl bg-danger px-3 py-1.5 text-xs font-semibold text-white"
            >
              Retry
            </button>
          </div>
        )}

        {/* Empty state (real) */}
        {!isLoading && !error && filteredLocators.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-surface-muted text-ink-muted">
              <span className="material-symbols-rounded text-3xl">folder_off</span>
            </div>
            <h3 className="mt-4 text-sm font-bold text-ink">
              {searchQuery ? 'Not Found' : 'Empty'}
            </h3>
          </div>
        )}

        {/* Locator Cards */}
        {!isLoading && !error && filteredLocators.length > 0 && (
          <div className="space-y-3">
            {filteredLocators.map((loc) => {
              const hasExpired = loc.expired_count > 0
              const isFull = loc.available_capacity <= 0
              return (
                <div
                  key={loc.id}
                  onClick={() => navigate(`/locators/${loc.id}?mode=${mode}`)}
                  className={`card p-4 transition-all hover:shadow-card-hover active:scale-[0.99] cursor-pointer border ${
                    hasExpired
                      ? '!bg-red-50 !border-red-300'
                      : 'border-border'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                          hasExpired
                            ? 'bg-red-100 text-red-700'
                            : 'bg-primary-50 text-primary-700'
                        }`}
                      >
                        <span className="material-symbols-rounded text-2xl">
                          folder
                        </span>
                      </div>
                      <div>
                        <h3 className="font-mono text-base font-bold text-ink tracking-tight">
                          {loc.code}
                        </h3>
                        {loc.description ? (
                          <p className="text-xs text-ink-secondary line-clamp-1">
                            {loc.description}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <span className="material-symbols-rounded text-ink-muted text-xl">
                      chevron_right
                    </span>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {hasExpired ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-100 px-2.5 py-0.5 text-[11px] font-bold text-red-700">
                        <span className="material-symbols-rounded text-sm">
                          close
                        </span>
                        {loc.expired_count} MD
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                        <span className="material-symbols-rounded text-sm">
                          check_circle
                        </span>
                        Safe
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                        isFull
                          ? 'bg-red-100 text-red-700 border border-red-200'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      Capacity: {loc.used_capacity} / {loc.max_capacity}
                    </span>
                    {isFull && (
                      <span className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                        Full
                      </span>
                    )}
                    {loc.manual_count > 0 && (
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                        {loc.manual_count} manual
                      </span>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-xs">
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1 font-semibold text-ink">
                        <span className="material-symbols-rounded text-sm text-ink-muted">
                          inventory_2
                        </span>
                        {loc.item_count} items
                      </span>
                      <span className="inline-flex items-center gap-1 font-semibold text-primary-700">
                        <span className="material-symbols-rounded text-sm text-primary-400">
                          tag
                        </span>
                        Qty: {loc.total_qty}
                      </span>
                    </div>

                    {loc.last_item_name && (
                      <span className="text-[11px] text-ink-muted truncate max-w-[140px]">
                        Last: {loc.last_item_name}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </main>

      {/* Floating Action Button (+ Add Locator) — hidden for user-desktop */}
      {!isDesktop && (
        <div className="fixed bottom-6 right-6 z-20">
          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            className="flex h-14 items-center gap-2 rounded-2xl bg-primary-600 px-5 text-sm font-bold text-white shadow-fab transition-transform active:scale-95"
          >
            <span className="material-symbols-rounded text-2xl">add</span>
            <span>Add Locator</span>
          </button>
        </div>
      )}

      {/* Add Locator Bottom Sheet */}
      <AddLocatorModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSuccess={() => loadData()}
      />
    </div>
  )
}
