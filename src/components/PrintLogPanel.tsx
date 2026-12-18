import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
} from 'react'
import { formatExportTime, getPrintLog, type PrintLogRow } from '../lib/api'
import { useAuth } from '../contexts/AuthContext'

type FilterColumn = 'part' | 'qty' | 'mode' | 'unique' | 'time'

type PopoverState = {
  column: FilterColumn
  top: number
  left: number
  search: string
  selected: string[]
}

interface DisplayRow {
  id: string
  part: string
  qty: number
  mode: string
  unique: string
  time: string
}

const FILTER_COLUMNS: ReadonlyArray<FilterColumn> = ['part', 'qty', 'mode', 'unique', 'time']

const COLUMN_LABELS: Record<FilterColumn, string> = {
  part: 'PART',
  qty: 'QTY',
  mode: 'MODE',
  unique: 'UNIQUE',
  time: 'TIME',
}

function formatNumber(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

function formatLocalDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

function rangeStart(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00`).toISOString()
}

function rangeEnd(isoDate: string): string {
  return new Date(`${isoDate}T23:59:59.999`).toISOString()
}

function toDisplayRow(row: PrintLogRow): DisplayRow {
  return {
    id: row.id,
    part: row.part,
    qty: row.qty,
    mode: row.mode === 'RE' ? 'RE' : 'Normal',
    unique: row.unique_code,
    time: formatExportTime(row.printed_at || row.created_at),
  }
}

interface PrintLogPanelProps {
  onClose: () => void
  variant?: 'overlay' | 'page'
}

export function PrintLogPanel({ onClose, variant = 'overlay' }: PrintLogPanelProps) {
  const { user } = useAuth()
  const isPage = variant === 'page'
  const roleLabel = user?.isSuperAdmin ? 'SUPER-ADMIN' : user?.isAdminPc ? 'ADMIN-PC' : 'ADMIN'
  const today = new Date()
  const [rows, setRows] = useState<DisplayRow[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [globalSearch, setGlobalSearch] = useState('')
  const [filters, setFilters] = useState<Partial<Record<FilterColumn, string[]>>>({})
  const [popover, setPopover] = useState<PopoverState | null>(null)
  const [from, setFrom] = useState(() => formatLocalDate(addDays(today, -6)))
  const [to, setTo] = useState(() => formatLocalDate(today))

  const loadData = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const data = await getPrintLog({
        from: from ? rangeStart(from) : undefined,
        to: to ? rangeEnd(to) : undefined,
      })
      setRows(data.map(toDisplayRow))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load print log')
    } finally {
      setIsLoading(false)
    }
  }, [from, to])

  useEffect(() => {
    void loadData()
  }, [loadData])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (popover) setPopover(null)
        else if (!isPage) onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isPage, onClose, popover])

  const valuesForColumn = useCallback(
    (column: FilterColumn) => [...new Set(rows.map((row) => String(row[column] ?? '')))],
    [rows]
  )

  const hasActiveFilter = globalSearch.trim().length > 0 || Object.keys(filters).length > 0

  const filteredRows = useMemo(() => {
    const globalQuery = globalSearch.trim().toLowerCase()
    const activeEntries = FILTER_COLUMNS.map((column) => ({
      column,
      allowed: filters[column],
    })).filter((entry) => entry.allowed !== undefined)

    return rows.filter((row) => {
      if (
        globalQuery &&
        ![row.part, row.unique, row.mode].some((value) =>
          value.toLowerCase().includes(globalQuery)
        )
      ) {
        return false
      }
      return activeEntries.every(({ column, allowed }) =>
        allowed?.includes(String(row[column] ?? ''))
      )
    })
  }, [rows, globalSearch, filters])

  const totalQty = useMemo(
    () => filteredRows.reduce((sum, row) => sum + row.qty, 0),
    [filteredRows]
  )

  const resetFilters = () => {
    setGlobalSearch('')
    setFilters({})
    setPopover(null)
  }

  const openPopover = (column: FilterColumn, event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setPopover({
      column,
      top: rect.bottom + 4,
      left: Math.max(16, Math.min(rect.left, window.innerWidth - 272)),
      search: '',
      selected: filters[column] ?? valuesForColumn(column),
    })
  }

  const togglePopoverValue = (value: string) => {
    setPopover((prev) => {
      if (!prev) return prev
      const selected = prev.selected.includes(value)
        ? prev.selected.filter((item) => item !== value)
        : [...prev.selected, value]
      return { ...prev, selected }
    })
  }

  const applyPopover = () => {
    if (!popover) return
    const allValues = valuesForColumn(popover.column)
    setFilters((prev) => {
      const next = { ...prev }
      if (popover.selected.length === allValues.length) {
        delete next[popover.column]
      } else {
        next[popover.column] = popover.selected
      }
      return next
    })
    setPopover(null)
  }

  const toggleSelectAllPopover = () => {
    setPopover((prev) => {
      if (!prev) return prev
      const query = prev.search.trim().toLowerCase()
      const visible = valuesForColumn(prev.column).filter((value) =>
        value.toLowerCase().includes(query)
      )
      const allVisibleSelected =
        visible.length > 0 && visible.every((value) => prev.selected.includes(value))
      const selected = allVisibleSelected
        ? prev.selected.filter((value) => !visible.includes(value))
        : Array.from(new Set([...prev.selected, ...visible]))
      return { ...prev, selected }
    })
  }

  const setToday = () => {
    const current = formatLocalDate(new Date())
    setFrom(current)
    setTo(current)
  }

  const setLastWeek = () => {
    const now = new Date()
    setFrom(formatLocalDate(addDays(now, -6)))
    setTo(formatLocalDate(now))
  }

  const popoverValues = popover
    ? valuesForColumn(popover.column).filter((value) =>
        value.toLowerCase().includes(popover.search.trim().toLowerCase())
      )
    : []
  const allPopoverValuesSelected =
    popover !== null &&
    popoverValues.length > 0 &&
    popoverValues.every((value) => popover.selected.includes(value))

  return (
    <div
      className={
        isPage
          ? 'flex h-full min-h-0 flex-col bg-slate-50 text-slate-900'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs'
      }
    >
      <div
        className={
          isPage
            ? 'flex h-full w-full flex-col overflow-hidden bg-slate-50 text-slate-900'
            : 'flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-slate-900 shadow-2xl'
        }
      >
        <header className="shrink-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 shadow-xs">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-semibold text-slate-900">Print Log</h2>
            <span className="rounded bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-[#1E3A8A]">
              {roleLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-56">
              <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-slate-500">
                search
              </span>
              <input
                type="search"
                value={globalSearch}
                onChange={(event) => setGlobalSearch(event.target.value)}
                placeholder="Search..."
                className="h-10 w-full rounded-md border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </div>
            <button
              type="button"
              onClick={resetFilters}
              className="h-10 shrink-0 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Reset Filters
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={isLoading}
              aria-label="Refresh"
              title="Refresh"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <span
                className={`material-symbols-outlined text-lg ${isLoading ? 'animate-spin' : ''}`}
              >
                refresh
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 shrink-0 items-center gap-2 rounded-md bg-[#1E3A8A] px-4 text-sm font-semibold text-white hover:bg-blue-700"
            >
              <span className="material-symbols-outlined text-lg">arrow_back</span>
              <span>Create Labels</span>
            </button>
          </div>
        </header>

        <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[11px] font-semibold text-slate-500">Time Range:</span>
            <label className="flex items-center gap-1.5 text-xs">
              <span>From</span>
              <input
                type="date"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
                className="rounded border border-slate-300 px-2 py-1 font-mono text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs">
              <span>To</span>
              <input
                type="date"
                value={to}
                onChange={(event) => setTo(event.target.value)}
                className="rounded border border-slate-300 px-2 py-1 font-mono text-xs"
              />
            </label>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={setToday}
              className="rounded border border-[#1E3A8A] bg-blue-100 px-2.5 py-1 text-[11px] font-semibold text-[#1E3A8A]"
            >
              Today
            </button>
            <button
              type="button"
              onClick={setLastWeek}
              className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600"
            >
              Last 7 Days
            </button>
          </div>
        </div>

        <main className="flex flex-1 min-h-0 flex-col gap-3 overflow-hidden p-4">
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
            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full min-w-[820px] table-fixed border-collapse text-left">
                <colgroup>
                  <col style={{ width: '56px' }} />
                  <col style={{ width: '150px' }} />
                  <col style={{ width: '90px' }} />
                  <col style={{ width: '84px' }} />
                  <col style={{ width: '240px' }} />
                  <col style={{ width: '200px' }} />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-slate-50">
                  <tr className="border-b border-slate-200">
                    <th className="border-r border-slate-200 px-2.5 py-2">
                      <span className="text-[11px] font-bold uppercase text-slate-600">NO.</span>
                    </th>
                    {FILTER_COLUMNS.map((column) => {
                      const isFiltered = Boolean(filters[column]?.length)
                      return (
                        <th
                          key={column}
                          scope="col"
                          className={`border-r border-slate-200 px-2.5 py-2 last:border-r-0 ${
                            column === 'qty' ? 'text-center' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 whitespace-nowrap">
                            <span className="text-[11px] font-bold uppercase text-slate-600">
                              {COLUMN_LABELS[column]}
                            </span>
                            <button
                              type="button"
                              onClick={(event) => openPopover(column, event)}
                              aria-label={`Filter ${COLUMN_LABELS[column]}`}
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                                isFiltered
                                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                                  : 'border-slate-300 bg-white text-slate-500 hover:border-[#1E3A8A] hover:text-[#1E3A8A]'
                              }`}
                            >
                              <span className="material-symbols-outlined text-sm">
                                arrow_drop_down
                              </span>
                            </button>
                          </div>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {isLoading ? (
                    <tr>
                      <td
                        colSpan={FILTER_COLUMNS.length + 1}
                        className="px-4 py-16 text-center text-sm text-slate-500"
                      >
                        <div className="flex flex-col items-center gap-2">
                          <span className="material-symbols-outlined animate-spin text-2xl text-[#1E3A8A]">
                            progress_activity
                          </span>
                          <span className="font-semibold">Loading print log...</span>
                        </div>
                      </td>
                    </tr>
                  ) : filteredRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={FILTER_COLUMNS.length + 1}
                        className="px-4 py-16 text-center text-sm text-slate-500"
                      >
                        <div className="flex flex-col items-center gap-2">
                          <span className="material-symbols-outlined text-4xl text-slate-300">
                            receipt_long
                          </span>
                          <p className="font-bold text-slate-700">
                            {rows.length === 0
                              ? 'No printed labels for this range'
                              : 'No data matches your filters'}
                          </p>
                          {hasActiveFilter && (
                            <button
                              type="button"
                              onClick={resetFilters}
                              className="rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#1E3A8A] hover:bg-slate-100"
                            >
                              Reset Filters
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row, index) => (
                      <tr
                        key={`${row.id}-${index}`}
                        className="h-8 bg-white hover:bg-slate-50"
                      >
                        <td className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] tabular-nums whitespace-nowrap text-slate-500">
                          {index + 1}
                        </td>
                        <td
                          title={row.part}
                          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] font-bold whitespace-nowrap"
                        >
                          {row.part}
                        </td>
                        <td className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 text-center font-mono text-[11px] tabular-nums whitespace-nowrap">
                          {row.qty}
                        </td>
                        <td className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 whitespace-nowrap">
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                              row.mode === 'RE'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {row.mode}
                          </span>
                        </td>
                        <td
                          title={row.unique}
                          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap"
                        >
                          {row.unique || '—'}
                        </td>
                        <td className="overflow-hidden text-ellipsis px-2.5 py-1 font-mono text-[11px] tabular-nums whitespace-nowrap">
                          {row.time || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-auto shrink-0 flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2">
              <span className="text-xs text-slate-600 tabular-nums">
                Showing {filteredRows.length} / {rows.length} labels
              </span>
              <span className="font-mono text-[11px] font-semibold text-[#1E3A8A] tabular-nums">
                Total Qty: {formatNumber(totalQty)} pcs
              </span>
            </div>
          </div>
        </main>
      </div>

      {popover && (
        <>
          <button
            type="button"
            aria-label="Close column filter"
            onClick={() => setPopover(null)}
            className="fixed inset-0 z-[60] cursor-default"
          />
          <div
            className="fixed z-[70] flex w-64 flex-col gap-2.5 rounded-md border border-slate-300 bg-white p-3 shadow-xl"
            style={{ top: popover.top, left: popover.left }}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-900">
                Filter: {COLUMN_LABELS[popover.column]}
              </span>
              <button
                type="button"
                onClick={() => setPopover(null)}
                aria-label="Close filter"
                className="text-slate-500 hover:text-slate-900"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>

            <div className="relative">
              <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-base text-slate-500">
                search
              </span>
              <input
                type="text"
                value={popover.search}
                onChange={(event) =>
                  setPopover((prev) => prev && { ...prev, search: event.target.value })
                }
                placeholder="Search values..."
                className="w-full rounded border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </div>

            <div className="flex max-h-44 flex-col gap-1 overflow-y-auto rounded border border-slate-200 bg-slate-50/50 p-1.5">
              {popoverValues.length === 0 ? (
                <p className="p-2 text-center text-xs text-slate-500">No values</p>
              ) : (
                popoverValues.map((value) => (
                  <label
                    key={value}
                    className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs text-slate-900 hover:bg-white"
                  >
                    <input
                      type="checkbox"
                      checked={popover.selected.includes(value)}
                      onChange={() => togglePopoverValue(value)}
                      className="h-3.5 w-3.5 rounded border-slate-300 accent-[#1E3A8A]"
                    />
                    <span className="truncate">{value || '—'}</span>
                  </label>
                ))
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-1.5">
              <button
                type="button"
                onClick={toggleSelectAllPopover}
                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                {allPopoverValuesSelected ? 'Unselect All' : 'Select All'}
              </button>
              <button
                type="button"
                onClick={applyPopover}
                className="rounded bg-[#1E3A8A] px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
              >
                Apply
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
