import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react'
import {
  bulkMarkItemsThrow,
  getInventoryFacets,
  getInventoryListing,
  getInventoryTotals,
  type ExportRow,
  type InventoryListingRow,
  type InventoryTotals,
} from '../../lib/api'
import { exportRowsToExcel } from '../../lib/exportExcel'
import { useToday } from '../../hooks/useToday'
import { useVirtualRows } from '../../hooks/useVirtualRows'
import { getItemAlertLevelFromMd, type AlertLevel } from '../../lib/md'

type ColumnKey = 'locator' | 'part' | 'description' | 'qty' | 'md' | 'time'

type PopoverState = {
  column: ColumnKey
  top: number
  left: number
  search: string
  selected: string[]
}

type Toast = { kind: 'success' | 'error'; text: string }

const TABLE_COLUMNS: ReadonlyArray<ColumnKey> = ['locator', 'part', 'description', 'qty', 'md', 'time']

const COLUMN_LABELS: Record<ColumnKey, string> = {
  locator: 'LOCATOR',
  part: 'PART',
  description: 'DESCRIPTION',
  qty: 'QTY',
  md: 'MD',
  time: 'TIME',
}

const DEFAULT_VISIBLE_COLUMNS: ReadonlyArray<ColumnKey> = TABLE_COLUMNS

const COLUMN_WIDTHS: Record<ColumnKey, number> = {
  locator: 140,
  part: 130,
  description: 260,
  qty: 90,
  md: 80,
  time: 184,
}

const CHECKBOX_COLUMN_WIDTH = 36

const THROW_REASONS = ['ZONK', 'Refresh locator', 'EOT', 'Passing MD', 'BTP'] as const

function formatNumber(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

function inventoryRowClass(level: AlertLevel, isSelected: boolean): string {
  if (level === 'danger') return 'bg-red-50 text-red-900 hover:bg-red-100'
  if (level === 'warning') return 'bg-yellow-50 text-yellow-900 hover:bg-yellow-100'
  return isSelected ? 'bg-blue-50' : 'bg-white hover:bg-slate-50'
}

function renderInventoryCell(column: ColumnKey, row: InventoryListingRow) {
  switch (column) {
    case 'locator':
      return (
        <td
          key={column}
          title={row.locator}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap"
        >
          {row.locator}
        </td>
      )
    case 'part':
      return (
        <td
          key={column}
          title={row.part}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 font-mono text-[11px] font-bold whitespace-nowrap"
        >
          {row.part}
        </td>
      )
    case 'description':
      return (
        <td
          key={column}
          title={row.description || ''}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 text-xs whitespace-nowrap"
        >
          {row.description || '—'}
        </td>
      )
    case 'qty':
      return (
        <td
          key={column}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 text-center font-mono text-[11px] tabular-nums whitespace-nowrap"
        >
          {formatNumber(row.qty)}
        </td>
      )
    case 'md':
      return (
        <td
          key={column}
          title={row.md}
          className="overflow-hidden text-ellipsis border-r border-slate-200 px-2.5 py-1 text-center font-mono text-[11px] whitespace-nowrap"
        >
          {row.md || '—'}
        </td>
      )
    case 'time':
      return (
        <td
          key={column}
          className="overflow-hidden text-ellipsis px-2.5 py-1 font-mono text-[11px] tabular-nums whitespace-nowrap"
        >
          {row.time || '—'}
        </td>
      )
  }
}

export function InventoryPage() {
  const today = useToday()
  const [rows, setRows] = useState<InventoryListingRow[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [globalSearch, setGlobalSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [filters, setFilters] = useState<Partial<Record<ColumnKey, string[]>>>({})
  const [totals, setTotals] = useState<InventoryTotals>({ total_items: 0, total_qty: 0 })
  const [facetValues, setFacetValues] = useState<Partial<Record<ColumnKey, string[]>>>({})
  const [facetLoading, setFacetLoading] = useState<ColumnKey | null>(null)
  const [popover, setPopover] = useState<PopoverState | null>(null)
  const [columnsMenu, setColumnsMenu] = useState<{ top: number; left: number } | null>(null)
  const [visibleColumns, setVisibleColumns] = useState<ReadonlyArray<ColumnKey>>(
    () => TABLE_COLUMNS.filter((column) => DEFAULT_VISIBLE_COLUMNS.includes(column))
  )
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [isThrowModalOpen, setIsThrowModalOpen] = useState(false)
  const [throwReason, setThrowReason] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const requestSeqRef = useRef(0)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(globalSearch), 300)
    return () => window.clearTimeout(timer)
  }, [globalSearch])

  const loadData = useCallback(async (options?: {
    q?: string
    filters?: Partial<Record<ColumnKey, string[]>>
  }) => {
    const requestId = ++requestSeqRef.current
    setIsLoading(true)
    setError(null)
    try {
      const data = await getInventoryListing({
        scope: 'full',
        q: options?.q ?? (debouncedSearch.trim() || undefined),
        filters: options?.filters ?? filters,
      })
      if (requestId !== requestSeqRef.current) return
      setRows(data)
      setSelectedIds(new Set())
    } catch (err) {
      if (requestId !== requestSeqRef.current) return
      setError(err instanceof Error ? err.message : 'Failed to load inventory')
    } finally {
      if (requestId === requestSeqRef.current) setIsLoading(false)
    }
  }, [debouncedSearch, filters])

  const loadTotals = useCallback(async () => {
    try {
      setTotals(await getInventoryTotals())
    } catch (err) {
      void err
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  useEffect(() => {
    void loadTotals()
  }, [loadTotals])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const valuesForColumn = useCallback(
    (column: ColumnKey) => facetValues[column] ?? [],
    [facetValues]
  )

  const hasActiveFilter =
    debouncedSearch.trim().length > 0 || Object.keys(filters).length > 0

  const filteredRows = rows

  const totalQty = useMemo(
    () => filteredRows.reduce((sum, row) => sum + row.qty, 0),
    [filteredRows]
  )

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedIds.has(row.id)),
    [rows, selectedIds]
  )

  const allFilteredSelected =
    filteredRows.length > 0 && filteredRows.every((row) => selectedIds.has(row.id))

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
      filteredRows.forEach((row) => {
        if (checked) next.add(row.id)
        else next.delete(row.id)
      })
      return next
    })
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
    void getInventoryFacets(column)
      .then((values) => {
        setFacetValues((prev) => ({ ...prev, [column]: values }))
        setPopover((prev) => {
          if (!prev || prev.column !== column) return prev
          return { ...prev, selected: filters[column] ?? values }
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
    const data: ExportRow[] = filteredRows.map((row) => ({
      Part: row.part,
      Qty: row.qty,
      Unique: row.unique_code,
      Locator: row.locator,
      Time: row.time,
      Notes: row.keterangan || (row.is_manual ? 'Manual Input' : 'Handheld Scan'),
      MD: row.md,
      Status: 'Active',
      NIK: '',
      'User Name': '',
    }))
    const now = new Date()
    const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
    try {
      exportRowsToExcel(data, `inventory_${dateStr}.xlsx`)
      setToast({ kind: 'success', text: `inventory_${dateStr}.xlsx is ready to download.` })
    } catch (err) {
      setToast({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to export data.',
      })
    }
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
    const ids = [...selectedIds]
    const count = ids.length
    setIsSubmitting(true)
    try {
      await bulkMarkItemsThrow(ids, reason)
      setSelectedIds(new Set())
      setGlobalSearch('')
      setDebouncedSearch('')
      setFilters({})
      setFacetValues({})
      closeThrowModal()
      await Promise.all([loadData({ q: '', filters: {} }), loadTotals()])
      setToast({ kind: 'success', text: `THROW completed for ${count} item(s).` })
    } catch (err) {
      setToast({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to process THROW.',
      })
    } finally {
      setIsSubmitting(false)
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
  const allPopoverValuesSelected =
    popover !== null &&
    popoverValues.length > 0 &&
    popoverValues.every((value) => popover.selected.includes(value))

  const orderedVisibleColumns = useMemo(
    () => TABLE_COLUMNS.filter((column) => visibleColumns.includes(column)),
    [visibleColumns]
  )

  const tableMinWidth = useMemo(
    () =>
      CHECKBOX_COLUMN_WIDTH +
      orderedVisibleColumns.reduce((sum, column) => sum + COLUMN_WIDTHS[column], 0),
    [orderedVisibleColumns]
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-900">
      <header className="shrink-0 z-20 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
        <div className="flex shrink-0 items-center gap-3">
          <h2 className="text-xl font-semibold text-slate-900">Inventory (INV)</h2>
          <span className="rounded bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-[#1E3A8A]">
            ADMIN
          </span>
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-end gap-2.5">
          <div className="relative w-56 xl:w-64">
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
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={resetFilters}
              disabled={!hasActiveFilter}
              aria-label="Reset Filters"
              title="Reset Filters"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <span className="material-symbols-outlined text-lg">restart_alt</span>
            </button>
            <button
              type="button"
              onClick={() => void Promise.all([loadData(), loadTotals()])}
              disabled={isLoading}
              aria-label="Refresh"
              title="Refresh"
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
              onClick={openColumnsMenu}
              aria-haspopup="true"
              aria-expanded={columnsMenu !== null}
              aria-label={`Columns (${orderedVisibleColumns.length}/${TABLE_COLUMNS.length})`}
              title={`Columns (${orderedVisibleColumns.length}/${TABLE_COLUMNS.length})`}
              className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
            >
              <span className="material-symbols-outlined text-base leading-none">view_column</span>
              <span className="mt-0.5 font-mono text-[9px] font-semibold leading-none">
                {orderedVisibleColumns.length}/{TABLE_COLUMNS.length}
              </span>
            </button>
          </div>
          <div className="flex h-12 shrink-0 items-center gap-2 rounded-md border border-blue-200 bg-blue-50/60 px-3.5">
            <span className="font-mono text-[11px] font-semibold text-[#1E3A8A]">SUM(Qty)</span>
            <span className="font-mono text-sm font-semibold tabular-nums text-[#1E3A8A]">
              {formatNumber(totals.total_qty)}
            </span>
          </div>
          <button
            type="button"
            onClick={openThrowModal}
            disabled={selectedIds.size === 0}
            className="flex h-12 shrink-0 items-center gap-2 rounded-md bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-lg">delete_forever</span>
            <span>THROW ({selectedIds.size})</span>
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

        <div className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-md border border-slate-300 bg-white">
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
                <col style={{ width: `${CHECKBOX_COLUMN_WIDTH}px` }} />
                {orderedVisibleColumns.map((column, index) => (
                  <col
                    key={column}
                    style={
                      index === orderedVisibleColumns.length - 1
                        ? undefined
                        : { width: `${COLUMN_WIDTHS[column]}px` }
                    }
                  />
                ))}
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
                  {orderedVisibleColumns.map((column) => {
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
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  <tr>
                    <td
                      colSpan={orderedVisibleColumns.length + 1}
                      className="px-4 py-16 text-center text-sm text-slate-500"
                    >
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined animate-spin text-2xl text-[#1E3A8A]">
                          progress_activity
                        </span>
                        <span className="font-semibold">Loading inventory...</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={orderedVisibleColumns.length + 1}
                      className="px-4 py-16 text-center text-sm text-slate-500"
                    >
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined text-4xl text-slate-300">
                          table_rows
                        </span>
                        <p className="font-bold text-slate-700">
                          {hasActiveFilter
                            ? 'No data matches your filters'
                            : 'No item data yet'}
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
                  <>
                    {virtual.padTop > 0 && (
                      <tr aria-hidden="true" style={{ height: virtual.padTop, borderTopWidth: 0 }}>
                        <td colSpan={orderedVisibleColumns.length + 1} style={{ padding: 0 }} />
                      </tr>
                    )}
                    {filteredRows.slice(virtual.start, virtual.end).map((row) => {
                      const isSelected = selectedIds.has(row.id)
                      const isOld = isOlderThanMonths(row.time_at, 3)
                      return (
                        <tr
                          key={row.id}
                          className={`h-8 ${isOld
                            ? 'bg-red-50 text-red-900 hover:bg-red-100'
                            : isSelected
                              ? 'bg-blue-50'
                              : 'bg-white hover:bg-slate-50'
                            } ${isSelected ? 'ring-1 ring-inset ring-[#1E3A8A]/40' : ''}`}
                        >
                          <td className="border-r border-slate-200 px-2 py-1 text-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(event) => toggleRow(row.id, event.target.checked)}
                              aria-label={`Select ${row.part}`}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-[#1E3A8A]"
                            />
                          </td>
                          {orderedVisibleColumns.map((column) =>
                            renderInventoryCell(column, row)
                          )}
                        </tr>
                      )
                    })}
                    {virtual.padBottom > 0 && (
                      <tr aria-hidden="true" style={{ height: virtual.padBottom, borderTopWidth: 0 }}>
                        <td colSpan={orderedVisibleColumns.length + 1} style={{ padding: 0 }} />
                      </tr>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-auto shrink-0 flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2">
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-600 tabular-nums">
                Showing {formatNumber(filteredRows.length)} rows
                {hasActiveFilter ? ' (filtered)' : ''}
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
            className="fixed z-50 flex w-60 flex-col gap-2 rounded-md border border-slate-300 bg-white p-3 shadow-xl"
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
            className="fixed z-50 flex w-64 flex-col gap-2.5 rounded-md border border-slate-300 bg-white p-3 shadow-xl"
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

      {isThrowModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-6">
          <div className="w-full max-w-2xl rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start gap-3 border-b border-slate-200 pb-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
                <span className="material-symbols-outlined text-xl">warning</span>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Confirm THROW these items?
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Item notes will be changed to THROW. Quantity stays the same and no data is deleted.
                  The reason below is recorded once for this entire throw.
                </p>
              </div>
            </div>

            <div className="mt-4 max-h-72 overflow-y-auto rounded border border-slate-200">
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
                    <th className="px-3 py-1.5 text-right text-[11px] font-bold text-slate-600">
                      Qty
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedRows.map((row) => (
                    <tr key={row.id} className="h-8">
                      <td
                        title={row.locator}
                        className="overflow-hidden text-ellipsis px-3 py-1 font-mono text-[11px]"
                      >
                        {row.locator}
                      </td>
                      <td
                        title={row.part}
                        className="overflow-hidden text-ellipsis px-3 py-1 font-mono text-[11px] font-bold"
                      >
                        {row.part}
                      </td>
                      <td className="px-3 py-1 text-center font-mono text-[11px] tabular-nums">
                        {formatNumber(row.qty)}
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
                      className={`rounded-md border px-3 py-2 text-xs font-semibold transition ${isSelected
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
                value={throwReason}
                onChange={(event) => setThrowReason(event.target.value)}
                placeholder="Or type another reason..."
                className="mt-2 h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                This reason is recorded for this whole throw as{' '}
                <span className="font-mono">THROW: &lt;reason&gt;</span> in the log.
              </p>
            </div>

            <div className="mt-4 flex items-center justify-end gap-3 border-t border-slate-200 pt-2">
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
                {isSubmitting ? 'Processing...' : `THROW (${selectedRows.length} item(s))`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
