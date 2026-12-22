import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  bulkMarkItemsThrow,
  getInventoryListing,
  type InventoryListingRow,
} from '../../lib/api'
import { useToday } from '../../hooks/useToday'
import {
  formatMdMonth,
  getInspectionCategoryFromMd,
  parseMdTag,
  type InspectionCategory,
} from '../../lib/md'
import { useVirtualRows } from '../../hooks/useVirtualRows'

interface InspectionItem {
  id: string
  locator: string
  part: string
  qty: number
  unique_code: string
  md_display: string
  time: string
  category: InspectionCategory
}

type Toast = { kind: 'success' | 'error'; text: string }

const THROW_REASONS = ['ZONK', 'Refresh locator', 'EOT', 'Passing MD', 'BTP'] as const

function formatNumber(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

export function InspectionPage() {
  const today = useToday()
  const [rows, setRows] = useState<InventoryListingRow[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [activeMode, setActiveMode] = useState<InspectionCategory>('md_expired')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [isThrowModalOpen, setIsThrowModalOpen] = useState(false)
  const [throwReason, setThrowReason] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)

  const loadData = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const data = await getInventoryListing({ scope: 'full' })
      setRows(data.filter((row) => row.qty > 0))
      setSelectedIds(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inspection data')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const inspectionItems = useMemo<InspectionItem[]>(() => {
    const items: InspectionItem[] = []
    for (const row of rows) {
      const category = getInspectionCategoryFromMd(row.md, row.time_at, today)
      if (!category) continue
      const parsedMd = row.md ? parseMdTag(row.md) : null
      items.push({
        id: row.id,
        locator: row.locator || '-',
        part: row.part,
        qty: row.qty,
        unique_code: row.unique_code,
        md_display: parsedMd ? formatMdMonth(parsedMd) : row.md || '—',
        time: row.time || '—',
        category,
      })
    }
    return items
  }, [rows, today])

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return inspectionItems.filter((item) => {
      if (item.category !== activeMode) return false
      if (!q) return true
      return (
        item.part.toLowerCase().includes(q) ||
        item.locator.toLowerCase().includes(q) ||
        item.unique_code.toLowerCase().includes(q)
      )
    })
  }, [inspectionItems, activeMode, searchQuery])

  const selectedItems = useMemo(
    () => filteredItems.filter((item) => selectedIds.has(item.id)),
    [filteredItems, selectedIds]
  )

  const allFilteredSelected =
    filteredItems.length > 0 && filteredItems.every((item) => selectedIds.has(item.id))

  const totalQty = useMemo(
    () => filteredItems.reduce((sum, item) => sum + item.qty, 0),
    [filteredItems]
  )

  const toggleMode = () => {
    setActiveMode((prev) => (prev === 'md_expired' ? 'non_md_old' : 'md_expired'))
    setSelectedIds(new Set())
  }

  const toggleRow = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      filteredItems.forEach((item) => {
        if (checked) next.add(item.id)
        else next.delete(item.id)
      })
      return next
    })
  }

  const openThrowModal = () => {
    setThrowReason('')
    setIsThrowModalOpen(true)
  }

  const closeThrowModal = () => {
    setIsThrowModalOpen(false)
    setThrowReason('')
  }

  const confirmThrow = async () => {
    const reason = throwReason.trim()
    if (!reason) {
      setToast({
        kind: 'error',
        text: 'Please select or type a reason for this throw.',
      })
      return
    }
    const ids = selectedItems.map((item) => item.id)
    if (ids.length === 0) return
    const count = ids.length
    setIsSubmitting(true)
    try {
      await bulkMarkItemsThrow(ids, reason)
      setSelectedIds(new Set())
      closeThrowModal()
      await loadData()
      setToast({ kind: 'success', text: `THROW completed for ${count} items.` })
    } catch (err) {
      setToast({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to process THROW.',
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const virtual = useVirtualRows({
    count: filteredItems.length,
    rowHeight: 32,
    overscan: 12,
  })

  const isMdMode = activeMode === 'md_expired'

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-900">
      <header className="shrink-0 z-20 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
        <h2 className="text-xl font-semibold text-slate-900">Inspection</h2>

        <div className="flex items-center gap-2.5">
          <div className="relative w-56 xl:w-64">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-lg text-slate-500 pointer-events-none">
              search
            </span>
            <input
              type="search"
              aria-label="Search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="h-12 w-full rounded-md border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
            />
          </div>

          <button
            type="button"
            onClick={toggleMode}
            className="flex h-12 min-w-[116px] shrink-0 items-center justify-center gap-2 rounded-md border border-[#1E3A8A] bg-[#1E3A8A] px-4 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <span className="material-symbols-outlined text-lg">swap_horiz</span>
            <span>{isMdMode ? 'MD' : 'Non MD'}</span>
          </button>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={isLoading}
            aria-label="Refresh"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            <span
              className={`material-symbols-outlined text-lg ${isLoading ? 'animate-spin' : ''}`}
            >
              refresh
            </span>
          </button>

          <button
            type="button"
            onClick={openThrowModal}
            disabled={selectedItems.length === 0}
            className="flex h-12 shrink-0 items-center gap-2 rounded-md bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-lg">delete_forever</span>
            <span>
              {selectedItems.length > 0 ? `THROW ${selectedItems.length}` : 'THROW'}
            </span>
          </button>
        </div>
      </header>

      <main className="flex flex-1 min-h-0 flex-col gap-4 p-5 overflow-hidden">
        {toast && (
          <div
            className={`shrink-0 flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm font-semibold ${
              toast.kind === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-lg">
                {toast.kind === 'success' ? 'check_circle' : 'error'}
              </span>
              <span>{toast.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Close notification"
              className="text-lg leading-none"
            >
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </div>
        )}

        {error && (
          <div className="shrink-0 flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-base">error</span>
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              className="rounded-md bg-red-600 px-3 py-1.5 text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        )}

        <div className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-md border border-slate-300 bg-white">
          <div
            ref={virtual.containerRef}
            onScroll={virtual.onScroll}
            className="flex-1 min-h-0 overflow-auto"
          >
            <table className="w-full min-w-[756px] table-fixed border-collapse text-left">
              <colgroup>
                <col style={{ width: '36px' }} />
                <col style={{ width: '150px' }} />
                <col style={{ width: '180px' }} />
                <col style={{ width: '100px' }} />
                <col />
                <col style={{ width: '190px' }} />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="border-b border-slate-200">
                  <th className="w-9 border-r border-slate-200 px-2 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={(event) => toggleSelectAll(event.target.checked)}
                      aria-label="Select all"
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#1E3A8A]"
                    />
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    LOCATOR
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    PART
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-center text-[11px] font-bold uppercase text-slate-600">
                    QTY
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    UNIQUE
                  </th>
                  <th className="px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    {isMdMode ? 'MD' : 'TIME'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-red-100">
                {isLoading ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-16 text-center text-sm text-slate-500"
                    >
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined animate-spin text-2xl text-[#1E3A8A]">
                          progress_activity
                        </span>
                        <span className="font-semibold">Loading inspection...</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredItems.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-16 text-center text-sm text-slate-500"
                    >
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined text-4xl text-slate-300">
                          table_rows
                        </span>
                        <p className="font-bold text-slate-700">No items found</p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <>
                    {virtual.padTop > 0 && (
                      <tr aria-hidden="true" style={{ height: virtual.padTop, borderTopWidth: 0 }}>
                        <td colSpan={6} style={{ padding: 0 }} />
                      </tr>
                    )}
                    {filteredItems.slice(virtual.start, virtual.end).map((item) => {
                      const isSelected = selectedIds.has(item.id)
                      return (
                        <tr
                          key={item.id}
                          className={`h-8 bg-red-50 text-red-900 hover:bg-red-100 ${
                            isSelected ? 'ring-1 ring-inset ring-[#1E3A8A]/40' : ''
                          }`}
                        >
                          <td className="border-r border-red-200 px-2 py-1 text-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(event) => toggleRow(item.id, event.target.checked)}
                              aria-label={`Select ${item.part}`}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-[#1E3A8A]"
                            />
                          </td>
                          <td
                            title={item.locator}
                            className="overflow-hidden text-ellipsis border-r border-red-200 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap"
                          >
                            {item.locator}
                          </td>
                          <td
                            title={item.part}
                            className="overflow-hidden text-ellipsis border-r border-red-200 px-2.5 py-1 font-mono text-[11px] font-bold whitespace-nowrap"
                          >
                            {item.part}
                          </td>
                          <td className="overflow-hidden text-ellipsis border-r border-red-200 px-2.5 py-1 text-center font-mono text-[11px] tabular-nums whitespace-nowrap">
                            {formatNumber(item.qty)}
                          </td>
                          <td
                            title={item.unique_code}
                            className="overflow-hidden text-ellipsis border-r border-red-200 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap"
                          >
                            {item.unique_code || '—'}
                          </td>
                          <td className="overflow-hidden text-ellipsis px-2.5 py-1 font-mono text-[11px] tabular-nums whitespace-nowrap">
                            {isMdMode ? item.md_display : item.time}
                          </td>
                        </tr>
                      )
                    })}
                    {virtual.padBottom > 0 && (
                      <tr aria-hidden="true" style={{ height: virtual.padBottom, borderTopWidth: 0 }}>
                        <td colSpan={6} style={{ padding: 0 }} />
                      </tr>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-auto shrink-0 flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2">
            <span className="text-xs text-slate-600 tabular-nums">
              Showing {formatNumber(filteredItems.length)} rows
            </span>
            <span className="font-mono text-[11px] font-semibold text-[#1E3A8A] tabular-nums">
              Total Qty: {formatNumber(totalQty)} pcs
            </span>
          </div>
        </div>
      </main>

      {isThrowModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-6">
          <div className="w-full max-w-2xl rounded-md border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start gap-3 border-b border-slate-200 pb-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-red-50 text-red-600">
                <span className="material-symbols-outlined text-xl">warning</span>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Confirm THROW these items?
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Item notes will be changed to THROW and updated in Inventory.
                  Quantity stays the same and no data is deleted.
                </p>
              </div>
            </div>

            <div className="mt-4 max-h-72 overflow-y-auto rounded-md border border-slate-200">
              <table className="w-full min-w-[480px] table-fixed border-collapse text-left">
                <colgroup>
                  <col style={{ width: '140px' }} />
                  <col />
                  <col style={{ width: '90px' }} />
                </colgroup>
                <thead className="border-b border-slate-200 bg-slate-50">
                  <tr>
                    <th className="px-3 py-1.5 text-[11px] font-bold text-slate-600">Locator</th>
                    <th className="px-3 py-1.5 text-[11px] font-bold text-slate-600">Part</th>
                    <th className="px-3 py-1.5 text-center text-[11px] font-bold text-slate-600">
                      Qty
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedItems.map((item) => (
                    <tr key={item.id} className="h-8">
                      <td
                        title={item.locator}
                        className="overflow-hidden text-ellipsis px-3 py-1 font-mono text-[11px]"
                      >
                        {item.locator}
                      </td>
                      <td
                        title={item.part}
                        className="overflow-hidden text-ellipsis px-3 py-1 font-mono text-[11px] font-bold"
                      >
                        {item.part}
                      </td>
                      <td className="px-3 py-1 text-center font-mono text-[11px] tabular-nums">
                        {formatNumber(item.qty)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4">
              <label className="text-xs font-bold text-slate-700">
                Reason for throw <span className="text-red-600">*</span>
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                {THROW_REASONS.map((reason) => {
                  const isSelected = throwReason.trim().toLowerCase() === reason.toLowerCase()
                  return (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setThrowReason(reason)}
                      className={`rounded-md border px-3 py-2 text-xs font-semibold transition ${
                        isSelected
                          ? 'border-red-600 bg-red-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {reason}
                    </button>
                  )
                })}
              </div>
              <input
                type="text"
                aria-label="Reason for throw"
                value={throwReason}
                onChange={(event) => setThrowReason(event.target.value)}
                className="mt-2 h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </div>

            <div className="mt-4 flex items-center justify-end gap-3 border-t border-slate-200 pt-3">
              <button
                type="button"
                autoFocus
                onClick={closeThrowModal}
                className="h-12 rounded-md bg-[#1E3A8A] px-5 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmThrow()}
                disabled={isSubmitting || !throwReason.trim()}
                className="h-12 rounded-md border border-red-600 bg-white px-5 text-sm font-semibold text-red-600 hover:bg-red-600 hover:text-white disabled:opacity-50"
              >
                {isSubmitting ? 'Processing...' : `THROW ${selectedItems.length}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
