import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getAllItems, type Item } from '../../lib/api'
import { useToday } from '../../hooks/useToday'
import {
  EXPIRED_LABEL,
  formatMdDate,
  formatMdMonth,
  getMdDate,
  isExpired,
  isManualItem,
} from '../../lib/md'
import { useVirtualRows } from '../../hooks/useVirtualRows'

export function DaftarMdPage() {
  const navigate = useNavigate()
  const today = useToday()
  const [allItems, setAllItems] = useState<(Item & { locators: { code: string } | null })[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')

  const loadData = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const items = await getAllItems()
      setAllItems(items.filter((it) => it.status === 'in_storage' && it.qty > 0))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load MD list')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const expiredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return allItems
      .filter((it) => isExpired(it, today))
      .map((it) => ({
        id: it.id,
        locatorId: it.locator_id,
        item_name: it.item_name,
        unique_id: it.unique_id,
        qty: it.qty,
        isManual: isManualItem(it),
        locatorCode: it.locators?.code ?? '-',
        mdDate: getMdDate(it, today),
      }))
      .filter((it) => {
        if (!q) return true
        return (
          it.item_name.toLowerCase().includes(q) ||
          it.locatorCode.toLowerCase().includes(q) ||
          (it.unique_id?.toLowerCase().includes(q) ?? false)
        )
      })
  }, [allItems, today, searchQuery])

  const virtual = useVirtualRows({
    count: expiredItems.length,
    rowHeight: 70,
    overscan: 10,
  })

  return (
    <>
      {/* Fixed Header Bar (matching Admin Database header behavior) */}
      <header className="bg-white border-b border-slate-200 shrink-0 z-20 shadow-xs">
        <div className="px-6 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                MD Material List
              </h2>
              <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 text-xs font-semibold">
                {EXPIRED_LABEL}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 font-medium">
              Items 3 months past manufacture month (MD) as of {formatMdDate(today)} — updated automatically every day
            </p>
          </div>

          <div className="flex items-center gap-3 flex-1 justify-end max-w-md">
            <div className="w-full relative">
              <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-lg text-slate-400 pointer-events-none">
                search
              </span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search MD items or locators..."
                className="w-full min-h-[44px] pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition"
              />
            </div>

            <button
              type="button"
              onClick={() => void loadData()}
              disabled={isLoading}
              title="Reload MD list"
              className="min-h-[44px] w-[44px] rounded-xl border border-slate-200 bg-white text-slate-700 flex items-center justify-center hover:bg-slate-50 active:scale-95 transition shrink-0 disabled:opacity-50"
            >
              <span
                className={`material-symbols-outlined text-xl ${
                  isLoading ? 'animate-spin' : ''
                }`}
              >
                refresh
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto p-6 flex flex-col gap-5">
        {error && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-red-700 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-lg">error</span>
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              className="rounded-xl bg-red-600 px-3 py-1.5 text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        )}

        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-800 font-semibold flex items-center gap-2">
          <span className="material-symbols-outlined text-lg">warning</span>
          <span>
            {expiredItems.length} {expiredItems.length === 1 ? 'item' : 'items'} with {EXPIRED_LABEL} status
          </span>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          {isLoading ? (
            <div className="py-16 text-center">
              <div className="inline-block h-7 w-7 animate-spin rounded-full border-2 border-solid border-blue-600 border-r-transparent" />
              <p className="text-xs text-slate-500 mt-2 font-medium">Loading MD list...</p>
            </div>
          ) : expiredItems.length === 0 ? (
            <div className="py-16 text-center px-6">
              <span className="material-symbols-outlined text-4xl text-emerald-500 mb-2">
                check_circle
              </span>
              <p className="font-bold text-sm text-slate-900">
                No expired MD items
              </p>
              <p className="text-xs text-slate-500 mt-1">
                All materials are safe or none match your search.
              </p>
            </div>
          ) : (
            <div
              ref={virtual.containerRef}
              onScroll={virtual.onScroll}
              className="max-h-[calc(100vh-320px)] overflow-y-auto divide-y divide-slate-100"
            >
              {virtual.padTop > 0 && (
                <div aria-hidden="true" style={{ height: virtual.padTop, borderTopWidth: 0 }} />
              )}
              {expiredItems.slice(virtual.start, virtual.end).map((it) => (
                <div
                  key={it.id}
                  onClick={() => navigate(`/admin?locator=${it.locatorId}`)}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-red-50/70 cursor-pointer transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-bold text-sm text-slate-900 truncate">
                        {it.item_name}
                      </p>
                      {it.isManual && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold text-[10px]">
                          Manual
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-3 text-xs text-slate-500 font-mono">
                      <span>Locator: {it.locatorCode}</span>
                      <span>Qty: {it.qty.toLocaleString('en-US')} pcs</span>
                      {it.unique_id && <span className="truncate">{it.unique_id}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 font-bold text-xs font-mono">
                      {formatMdMonth(it.mdDate)}
                    </span>
                    <span className="material-symbols-outlined text-slate-400 text-lg">
                      chevron_right
                    </span>
                  </div>
                </div>
              ))}
              {virtual.padBottom > 0 && (
                <div aria-hidden="true" style={{ height: virtual.padBottom, borderTopWidth: 0 }} />
              )}
            </div>
          )}
        </div>
      </main>
    </>
  )
}

