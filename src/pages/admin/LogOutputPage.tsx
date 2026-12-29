import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react'
import { getLogData, getLogFacets, type ExportRow } from '../../lib/api'
import { EXPIRED_LABEL } from '../../lib/md'
import { exportRowsToExcel } from '../../lib/exportExcel'
import { useAuth } from '../../contexts/AuthContext'
import { useVirtualRows } from '../../hooks/useVirtualRows'

type ColumnKey = keyof ExportRow

type PopoverState = {
  column: ColumnKey
  top: number
  left: number
  search: string
  selected: string[]
}

type Toast = { kind: 'success' | 'error'; text: string }

const TABLE_COLUMNS: ReadonlyArray<ColumnKey> = [
  'Part',
  'Qty',
  'Unique',
  'Locator',
  'Time',
  'Notes',
  'MD',
  'Status',
  'NIK',
  'User Name',
]

const COLUMN_LABELS: Record<ColumnKey, string> = {
  Part: 'PART',
  Qty: 'QTY',
  Unique: 'UNIQUE',
  Locator: 'LOCATOR',
  Time: 'TIME',
  Notes: 'NOTES',
  MD: 'MD',
  Status: 'STATUS',
  NIK: 'NIK',
  'User Name': 'USER NAME',
}

const DEFAULT_VISIBLE_COLUMNS: ReadonlyArray<ColumnKey> = [
  'Part',
  'Qty',
  'Locator',
  'Time',
  'Notes',
  'MD',
  'Status',
]

const COLUMN_WIDTHS: Record<ColumnKey, number> = {
  Part: 150,
  Qty: 90,
  Unique: 220,
  Locator: 150,
  Time: 184,
  Notes: 180,
  MD: 64,
  Status: 112,
  NIK: 120,
  'User Name': 120,
}

function formatNumber(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

function statusLabel(row: ExportRow): string {
  return row.Status === EXPIRED_LABEL ? 'Expired' : row.Status || 'Active'
}

function formatLocalDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function renderLogCell(
  column: ColumnKey,
  row: ExportRow,
  isExpired: boolean,
  isInactive: boolean
) {
  switch (column) {
    case 'Part':
      return (
        <td
          key={column}
          title={row.Part}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] font-bold whitespace-nowrap"
        >
          {row.Part}
        </td>
      )
    case 'Qty':
      return (
        <td
          key={column}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 text-center font-mono text-[11px] tabular-nums whitespace-nowrap"
        >
          {row.Qty}
        </td>
      )
    case 'Unique':
      return (
        <td
          key={column}
          title={row.Unique}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap"
        >
          {row.Unique || '—'}
        </td>
      )
    case 'Locator':
      return (
        <td
          key={column}
          title={row.Locator}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap"
        >
          {row.Locator}
        </td>
      )
    case 'Time':
      return (
        <td
          key={column}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] tabular-nums whitespace-nowrap"
        >
          {row.Time}
        </td>
      )
    case 'Notes':
      return (
        <td
          key={column}
          title={row.Notes}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 text-xs whitespace-nowrap"
        >
          {row.Notes || '—'}
        </td>
      )
    case 'MD':
      return (
        <td
          key={column}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 text-center font-mono text-[11px] whitespace-nowrap"
        >
          {row.MD || '—'}
        </td>
      )
    case 'Status':
      return (
        <td
          key={column}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 text-center whitespace-nowrap"
        >
          <span
            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${isExpired
              ? 'bg-red-600 text-white'
              : isInactive
                ? 'bg-slate-400 text-white'
                : 'bg-emerald-100 text-emerald-800'
              }`}
          >
            {statusLabel(row)}
          </span>
        </td>
      )
    case 'NIK':
      return (
        <td
          key={column}
          title={row.NIK}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap"
        >
          {row.NIK || '—'}
        </td>
      )
    case 'User Name':
      return (
        <td
          key={column}
          title={row['User Name']}
          className="overflow-hidden text-ellipsis px-2.5 py-1 text-xs whitespace-nowrap"
        >
          {row['User Name'] || '—'}
        </td>
      )
  }
}

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00`)
  date.setDate(date.getDate() + days)
  return formatLocalDate(date)
}

function weekEndingOf(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00`)
  const daysUntilSaturday = (6 - date.getDay() + 7) % 7
  date.setDate(date.getDate() + daysUntilSaturday)
  return formatLocalDate(date)
}

function rangeStart(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00`).toISOString()
}

function rangeEnd(isoDate: string): string {
  return new Date(`${isoDate}T23:59:59.999`).toISOString()
}

function skeletonWidthForCell(column: ColumnKey, rowIndex: number): string {
  const hash = (rowIndex * 7 + column.length * 3) % 4
  switch (column) {
    case 'Qty':
      return ['44%', '52%', '48%', '56%'][hash]
    case 'MD':
      return ['54%', '62%', '50%', '60%'][hash]
    case 'Status':
      return ['64%', '72%', '68%', '60%'][hash]
    case 'Part':
      return ['64%', '76%', '70%', '62%'][hash]
    case 'Locator':
      return ['58%', '70%', '62%', '74%'][hash]
    case 'Unique':
      return ['78%', '88%', '82%', '85%'][hash]
    case 'Time':
      return ['80%', '86%', '84%', '78%'][hash]
    case 'Notes':
      return ['52%', '78%', '64%', '72%'][hash]
    case 'NIK':
      return ['60%', '68%', '64%', '72%'][hash]
    case 'User Name':
      return ['56%', '72%', '66%', '80%'][hash]
  }
}

const SKELETON_ROW_COUNT = 14

export function LogOutputPage() {
  const { user } = useAuth()
  const [rows, setRows] = useState<ExportRow[]>([])
  const [isInitialLoading, setIsInitialLoading] = useState(true)
  const [isFetching, setIsFetching] = useState(false)
  const [dataVersion, setDataVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [globalSearch, setGlobalSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [filters, setFilters] = useState<Partial<Record<ColumnKey, string[]>>>({})
  const [facetValues, setFacetValues] = useState<Partial<Record<ColumnKey, string[]>>>({})
  const [facetLoading, setFacetLoading] = useState<ColumnKey | null>(null)
  const [popover, setPopover] = useState<PopoverState | null>(null)
  const [columnsMenu, setColumnsMenu] = useState<{ top: number; left: number } | null>(null)
  const [visibleColumns, setVisibleColumns] = useState<ReadonlyArray<ColumnKey>>(
    () => TABLE_COLUMNS.filter((column) => DEFAULT_VISIBLE_COLUMNS.includes(column))
  )
  const [from, setFrom] = useState(() => {
    const saturday = weekEndingOf(formatLocalDate(new Date()))
    return addDays(saturday, -7)
  })
  const [to, setTo] = useState(() => weekEndingOf(formatLocalDate(new Date())))
  const [toast, setToast] = useState<Toast | null>(null)

  const canSeeUserStatus = Boolean(user?.isAdmin || user?.isSuperAdmin)

  const initialLoadRef = useRef(true)
  const requestSeqRef = useRef(0)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(globalSearch), 300)
    return () => window.clearTimeout(timer)
  }, [globalSearch])

  const hasActiveFilter =
    debouncedSearch.trim().length > 0 || Object.keys(filters).length > 0

  const loadData = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent)
    const isInitial = initialLoadRef.current
    if (isInitial) setIsInitialLoading(true)
    else if (!silent) setIsFetching(true)
    setError(null)
    const requestId = ++requestSeqRef.current
    try {
      const data = await getLogData({
        from: from ? rangeStart(from) : undefined,
        to: to ? rangeEnd(to) : undefined,
        markDeletedUsers: canSeeUserStatus,
        q: debouncedSearch.trim() || undefined,
        filters,
      })
      if (requestId !== requestSeqRef.current) return
      setRows(data)
      if (!silent) {
        setDataVersion((v) => v + 1)
      }
    } catch (err) {
      if (requestId !== requestSeqRef.current) return
      setError(err instanceof Error ? err.message : 'Failed to load log')
    } finally {
      if (requestId === requestSeqRef.current) {
        initialLoadRef.current = false
        setIsInitialLoading(false)
        setIsFetching(false)
      }
    }
  }, [from, to, canSeeUserStatus, debouncedSearch, filters])

  useEffect(() => {
    void loadData()
  }, [loadData])

  // Polling: refresh the log silently while the tab is visible.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      void loadData({ silent: true })
    }

    const interval = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)

    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [loadData])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const valuesForColumn = useCallback(
    (column: ColumnKey) => facetValues[column] ?? [],
    [facetValues]
  )

  const filteredRows = useMemo(() => {
    const allowedStatus = filters.Status
    if (!allowedStatus || !allowedStatus.includes('Non-Active')) return rows
    return rows.filter((row) => allowedStatus.includes(statusLabel(row)))
  }, [rows, filters])

  const totalQty = useMemo(
    () => filteredRows.reduce((sum, row) => sum + row.Qty, 0),
    [filteredRows]
  )

  const setShortcut = (offset: number) => {
    const currentSaturday = weekEndingOf(formatLocalDate(new Date()))
    setFrom(addDays(currentSaturday, offset - 7))
    setTo(addDays(currentSaturday, offset))
  }

  const handleFromChange = (value: string) => {
    setFrom(value)
  }

  const handleToChange = (value: string) => {
    setTo(value)
  }

  const resetFilters = () => {
    setGlobalSearch('')
    setDebouncedSearch('')
    setFilters({})
    setPopover(null)
  }

  const toggleColumnVisibility = (column: ColumnKey) => {
    setVisibleColumns((prev) => {
      if (prev.includes(column)) {
        if (prev.length === 1) return prev
        return prev.filter((value) => value !== column)
      }
      return TABLE_COLUMNS.filter(
        (value) => prev.includes(value) || value === column
      )
    })
    setFilters((prev) => {
      if (!prev[column]) return prev
      const next = { ...prev }
      delete next[column]
      return next
    })
    setPopover((prev) => (prev?.column === column ? null : prev))
  }

  const openColumnsMenu = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setPopover(null)
    setColumnsMenu({
      top: rect.bottom + 4,
      left: Math.max(16, Math.min(rect.left, window.innerWidth - 260)),
    })
  }

  const openPopover = (column: ColumnKey, event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const cached = facetValues[column]
    setColumnsMenu(null)
    setPopover({
      column,
      top: rect.bottom + 4,
      left: Math.max(16, Math.min(rect.left, window.innerWidth - 272)),
      search: '',
      selected: filters[column] ?? cached ?? [],
    })
    if (cached) return
    setFacetLoading(column)
    void getLogFacets(column)
      .then((values) => {
        const nextValues =
          column === 'Status' && canSeeUserStatus && !values.includes('Non-Active')
            ? [...values, 'Non-Active']
            : values
        setFacetValues((prev) => ({ ...prev, [column]: nextValues }))
        setPopover((prev) => {
          if (!prev || prev.column !== column) return prev
          return { ...prev, selected: filters[column] ?? nextValues }
        })
      })
      .catch(() => {
        setFacetValues((prev) => {
          const next = { ...prev }
          delete next[column]
          return next
        })
      })
      .finally(() => {
        setFacetLoading((prev) => (prev === column ? null : prev))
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
      if (allValues.length > 0 && popover.selected.length === allValues.length) {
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

  const handleExport = async () => {
    if (filteredRows.length === 0) {
      setToast({ kind: 'error', text: 'No data available to export.' })
      return
    }
    const now = new Date()
    const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
    try {
      exportRowsToExcel(filteredRows, `log_${dateStr}.xlsx`)
      setToast({ kind: 'success', text: `log_${dateStr}.xlsx is ready to download.` })
    } catch (err) {
      setToast({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to export data.',
      })
    }
  }

  const popoverValues = useMemo(
    () =>
      popover
        ? valuesForColumn(popover.column).filter((value) =>
          value.toLowerCase().includes(popover.search.trim().toLowerCase())
        )
        : [],
    [popover, valuesForColumn]
  )

  const virtual = useVirtualRows({
    count: filteredRows.length,
    rowHeight: 32,
    overscan: 12,
  })

  useEffect(() => {
    if (dataVersion > 1) {
      virtual.containerRef.current?.scrollTo({ top: 0 })
    }
  }, [dataVersion, virtual.containerRef])
  const allPopoverValuesSelected =
    popover !== null &&
    popoverValues.length > 0 &&
    popoverValues.every((value) => popover.selected.includes(value))

  const modeLabel = hasActiveFilter ? ' (filtered range)' : ''

  const orderedVisibleColumns = useMemo(
    () => TABLE_COLUMNS.filter((column) => visibleColumns.includes(column)),
    [visibleColumns]
  )

  const tableMinWidth = useMemo(
    () => orderedVisibleColumns.reduce((sum, column) => sum + COLUMN_WIDTHS[column], 0),
    [orderedVisibleColumns]
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-900">
      <header className="shrink-0 z-20 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold text-slate-900">Log</h2>
          <span className="rounded bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-[#1E3A8A]">
            ADMIN
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative w-64">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-lg text-slate-500 pointer-events-none">
              search
            </span>
            <input
              type="search"
              value={globalSearch}
              onChange={(event) => setGlobalSearch(event.target.value)}
              placeholder="Search..."
              className="h-12 w-full rounded-md border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
            />
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="h-12 shrink-0 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            Reset Filters
          </button>
          <button
            type="button"
            onClick={() => void loadData({ silent: false })}
            disabled={isInitialLoading || isFetching}
            aria-label="Refresh"
            title="Refresh"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            <span
              className={`material-symbols-outlined text-lg ${isInitialLoading || isFetching ? 'animate-spin' : ''}`}
            >
              refresh
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport()}
            className="flex h-12 shrink-0 items-center gap-2 rounded-md bg-[#1E3A8A] px-4 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <span className="material-symbols-outlined text-lg">table_view</span>
            <span>Download Excel (.xlsx)</span>
          </button>
        </div>
      </header>

      <main className="flex flex-1 min-h-0 flex-col gap-4 p-5 overflow-hidden">
        {toast && (
          <div
            className={`shrink-0 flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm font-semibold ${toast.kind === 'success'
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

        <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 rounded-md border border-slate-300 bg-white p-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[11px] font-semibold text-slate-500">
              Time Range:
            </span>
            <label className="flex items-center gap-1.5 text-xs">
              <span>From</span>
              <input
                type="date"
                value={from}
                onChange={(event) => handleFromChange(event.target.value)}
                className="rounded border border-slate-300 px-2 py-1 font-mono text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs">
              <span>To</span>
              <input
                type="date"
                value={to}
                onChange={(event) => handleToChange(event.target.value)}
                className="rounded border border-slate-300 px-2 py-1 font-mono text-xs"
              />
            </label>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={openColumnsMenu}
              aria-haspopup="true"
              aria-expanded={columnsMenu !== null}
              className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span className="material-symbols-outlined text-sm">view_column</span>
              <span>Columns ({orderedVisibleColumns.length}/{TABLE_COLUMNS.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setShortcut(0)}
              className="rounded border border-[#1E3A8A] bg-blue-100 px-2.5 py-1 text-[11px] font-semibold text-[#1E3A8A]"
            >
              This Week
            </button>
            <button
              type="button"
              onClick={() => setShortcut(-7)}
              className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600"
            >
              Last Week
            </button>
          </div>
        </div>

        <div className="relative flex flex-1 min-h-0 flex-col overflow-hidden rounded-md border border-slate-300 bg-white">
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 top-0 z-30 h-[2.5px] overflow-hidden bg-blue-100/70 transition-opacity duration-150 ${
              isFetching ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="progress-bar-indeterminate h-full w-1/3 rounded-full bg-gradient-to-r from-[#1E3A8A] via-[#2563EB] to-[#1E3A8A]" />
          </div>
          <div
            ref={virtual.containerRef}
            onScroll={virtual.onScroll}
            className="flex-1 min-h-0 overflow-auto"
          >
            <table
              className="w-full table-fixed border-collapse text-left"
              style={{ minWidth: tableMinWidth }}
            >
              <colgroup>
                {orderedVisibleColumns.map((column) => (
                  <col key={column} style={{ width: `${COLUMN_WIDTHS[column]}px` }} />
                ))}
              </colgroup>
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="border-b border-slate-200">
                  {orderedVisibleColumns.map((column) => {
                    const isFiltered = Boolean(filters[column]?.length)
                    return (
                      <th
                        key={column}
                        scope="col"
                        className={`border-r border-slate-200 px-2.5 py-2 last:border-r-0 ${
                          column === 'Qty' || column === 'MD' || column === 'Status'
                            ? 'text-center'
                            : ''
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
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${isFiltered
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
              {isInitialLoading ? (
                <tbody className="divide-y divide-slate-100">
                  {Array.from({ length: SKELETON_ROW_COUNT }, (_, rowIndex) => (
                    <tr key={`skeleton-${rowIndex}`} className="h-8 bg-white">
                      {orderedVisibleColumns.map((column) => (
                        <td
                          key={column}
                          className="border-r border-slate-200 px-2.5 py-1 last:border-r-0"
                        >
                          <div
                            className={`skeleton-shimmer h-3 rounded ${
                              column === 'Qty' || column === 'MD' || column === 'Status'
                                ? 'mx-auto'
                                : ''
                            }`}
                            style={{ width: skeletonWidthForCell(column, rowIndex) }}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ) : filteredRows.length === 0 ? (
                <tbody className="divide-y divide-slate-100 animate-fade-in">
                  <tr>
                    <td
                      colSpan={orderedVisibleColumns.length}
                      className="px-4 py-16 text-center text-sm text-slate-500"
                    >
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined text-4xl text-slate-300">
                          table_rows
                        </span>
                        <p className="font-bold text-slate-700">
                          {hasActiveFilter
                            ? 'No data matches your filters'
                            : 'No log entries for this range'}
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
                </tbody>
              ) : (
                <tbody
                  key={dataVersion}
                  className={`divide-y divide-slate-100 transition-opacity duration-150 ${
                    isFetching ? 'opacity-55' : 'opacity-100 animate-log-rows-enter'
                  }`}
                >
                  {virtual.padTop > 0 && (
                    <tr aria-hidden="true" style={{ height: virtual.padTop, borderTopWidth: 0 }}>
                      <td colSpan={orderedVisibleColumns.length} style={{ padding: 0 }} />
                    </tr>
                  )}
                  {filteredRows.slice(virtual.start, virtual.end).map((row, offset) => {
                    const index = virtual.start + offset
                    const isExpired = row.Status === EXPIRED_LABEL
                    const isInactive = row.Status === 'Non-Active'
                    return (
                      <tr
                        key={`${row.Unique || row.Part}-${row.Time}-${index}`}
                        className={`h-8 ${isExpired
                          ? 'bg-red-50 text-red-900 hover:bg-red-100'
                          : isInactive
                            ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            : 'bg-white hover:bg-slate-50'
                          }`}
                      >
                        {orderedVisibleColumns.map((column) =>
                          renderLogCell(column, row, isExpired, isInactive)
                        )}
                      </tr>
                    )
                  })}
                  {virtual.padBottom > 0 && (
                    <tr aria-hidden="true" style={{ height: virtual.padBottom, borderTopWidth: 0 }}>
                      <td colSpan={orderedVisibleColumns.length} style={{ padding: 0 }} />
                    </tr>
                  )}
                </tbody>
              )}
            </table>
          </div>

          <div className="mt-auto shrink-0 flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2">
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-600 tabular-nums">
                Showing {filteredRows.length} rows{modeLabel}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-[#1E3A8A] transition-opacity duration-150 ${
                  isFetching ? 'opacity-100' : 'pointer-events-none opacity-0'
                }`}
              >
                <span className="material-symbols-outlined animate-spin text-xs">
                  progress_activity
                </span>
                <span>Updating...</span>
              </span>
            </div>
            <span className="font-mono text-[11px] font-semibold text-[#1E3A8A] tabular-nums">
              Total Qty: {formatNumber(totalQty)} pcs
            </span>
          </div>
        </div>
      </main>

      {columnsMenu && (
        <>
          <button
            type="button"
            aria-label="Close columns menu"
            onClick={() => setColumnsMenu(null)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            className="fixed z-50 flex w-60 flex-col gap-2 rounded-md border border-slate-300 bg-white p-3 shadow-xl animate-pop-in"
            style={{ top: columnsMenu.top, left: columnsMenu.left }}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-900">
                Show Columns
              </span>
              <button
                type="button"
                onClick={() => setColumnsMenu(null)}
                aria-label="Close columns menu"
                className="text-slate-500 hover:text-slate-900"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="flex max-h-72 flex-col gap-1 overflow-y-auto rounded border border-slate-200 bg-slate-50/50 p-1.5">
              {TABLE_COLUMNS.map((column) => {
                const isChecked = visibleColumns.includes(column)
                return (
                  <label
                    key={column}
                    className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs text-slate-900 hover:bg-white"
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={isChecked && visibleColumns.length === 1}
                      onChange={() => toggleColumnVisibility(column)}
                      className="h-3.5 w-3.5 rounded border-slate-300 accent-[#1E3A8A]"
                    />
                    <span>{COLUMN_LABELS[column]}</span>
                  </label>
                )
              })}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-1.5">
              <button
                type="button"
                onClick={() => setVisibleColumns(TABLE_COLUMNS)}
                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Show All
              </button>
              <button
                type="button"
                onClick={() =>
                  setVisibleColumns(
                    TABLE_COLUMNS.filter((column) =>
                      DEFAULT_VISIBLE_COLUMNS.includes(column)
                    )
                  )
                }
                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Default
              </button>
            </div>
          </div>
        </>
      )}

      {popover && (
        <>
          <button
            type="button"
            aria-label="Close column filter"
            onClick={() => setPopover(null)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            className="fixed z-50 flex w-64 flex-col gap-2.5 rounded-md border border-slate-300 bg-white p-3 shadow-xl animate-pop-in"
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
              <span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-base text-slate-500 pointer-events-none">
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
              {facetLoading === popover.column ? (
                <p className="p-2 text-center text-xs text-slate-500">Loading values...</p>
              ) : popoverValues.length === 0 ? (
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
                disabled={facetLoading === popover.column}
                className="rounded bg-[#1E3A8A] px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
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