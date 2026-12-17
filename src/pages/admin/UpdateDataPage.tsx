import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type MouseEvent,
} from 'react'
import {
  createBarcodeData,
  deleteBarcodeData,
  getBarcodeData,
  setBarcodeDataNeedsMd,
  updateBarcodeData,
  upsertBarcodeData,
  type BarcodeDataRow,
} from '../../lib/api'
import { downloadBarcodeTemplate, parseBarcodeWorkbook } from '../../lib/barcodeExcel'
import { useVirtualRows } from '../../hooks/useVirtualRows'

type ColumnKey = 'part' | 'description' | 'qty'

type PopoverState = {
  column: ColumnKey
  top: number
  left: number
  search: string
  selected: string[]
}

const FILTER_COLUMNS: ReadonlyArray<ColumnKey> = ['part', 'description', 'qty']

const COLUMN_LABELS: Record<ColumnKey, string> = {
  part: 'Part Number',
  description: 'Description',
  qty: 'Quantity',
}

function columnValue(row: BarcodeDataRow, column: ColumnKey): string {
  if (column === 'qty') return String(row.qty)
  if (column === 'part') return row.part
  return row.description ?? ''
}

function formatNumber(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

export function UpdateDataPage() {
  const [rows, setRows] = useState<BarcodeDataRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [globalSearch, setGlobalSearch] = useState('')
  const [filters, setFilters] = useState<Partial<Record<ColumnKey, string[]>>>({})
  const [popover, setPopover] = useState<PopoverState | null>(null)

  const [newPart, setNewPart] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newQty, setNewQty] = useState('')

  const [selectedParts, setSelectedParts] = useState<string[]>([])
  const [selectionAnchorPart, setSelectionAnchorPart] = useState<string | null>(null)
  const [editingPart, setEditingPart] = useState<string | null>(null)
  const [editDesc, setEditDesc] = useState('')
  const [editQty, setEditQty] = useState('')

  const [deleteTargets, setDeleteTargets] = useState<BarcodeDataRow[] | null>(null)
  const [togglingParts, setTogglingParts] = useState<Set<string>>(() => new Set())

  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await getBarcodeData()
      setRows(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load barcode data')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const showNotice = (message: string) => {
    setNotice(message)
    window.setTimeout(() => setNotice(null), 4000)
  }

  const columnValues = useMemo(() => {
    const map = {} as Record<ColumnKey, string[]>
    for (const column of FILTER_COLUMNS) {
      const set = new Set<string>()
      for (const row of rows) set.add(columnValue(row, column))
      map[column] = Array.from(set)
    }
    return map
  }, [rows])

  const valuesForColumn = useCallback(
    (column: ColumnKey) => columnValues[column],
    [columnValues]
  )

  const hasActiveFilter = globalSearch.trim().length > 0 || Object.keys(filters).length > 0

  const filtered = useMemo(() => {
    const globalQuery = globalSearch.trim().toLowerCase()
    const activeEntries = FILTER_COLUMNS.map((column) => ({
      column,
      allowed: filters[column],
    })).filter((entry) => entry.allowed !== undefined)

    return rows.filter((row) => {
      if (
        globalQuery &&
        !row.part.toLowerCase().includes(globalQuery) &&
        !(row.description ?? '').toLowerCase().includes(globalQuery)
      ) {
        return false
      }
      return activeEntries.every(({ column, allowed }) =>
        allowed?.includes(columnValue(row, column))
      )
    })
  }, [rows, globalSearch, filters])

  const totalQty = useMemo(() => filtered.reduce((sum, row) => sum + row.qty, 0), [filtered])

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedParts.includes(row.part)),
    [rows, selectedParts]
  )

  const selectedRow = selectedRows.length === 1 ? selectedRows[0] : null

  useEffect(() => {
    const visible = new Set(filtered.map((row) => row.part))
    setSelectedParts((prev) => {
      const next = prev.filter((part) => visible.has(part))
      return next.length === prev.length ? prev : next
    })
    if (selectionAnchorPart && !visible.has(selectionAnchorPart)) {
      setSelectionAnchorPart(null)
    }
    if (editingPart && !visible.has(editingPart)) {
      setEditingPart(null)
      setEditDesc('')
      setEditQty('')
    }
  }, [filtered, selectionAnchorPart, editingPart])

  const handleRowClick = (event: MouseEvent<HTMLTableRowElement>, row: BarcodeDataRow) => {
    let nextSelection: string[]

    if (event.shiftKey && selectionAnchorPart) {
      const start = filtered.findIndex((entry) => entry.part === selectionAnchorPart)
      const end = filtered.findIndex((entry) => entry.part === row.part)
      if (start !== -1 && end !== -1) {
        const [from, to] = start < end ? [start, end] : [end, start]
        nextSelection = filtered.slice(from, to + 1).map((entry) => entry.part)
        setSelectedParts(nextSelection)
        if (editingPart && (nextSelection.length !== 1 || nextSelection[0] !== editingPart)) {
          cancelEdit()
        }
        return
      }
    }

    const wasOnlySelected = selectedParts.length === 1 && selectedParts[0] === row.part
    nextSelection = wasOnlySelected ? [] : [row.part]
    setSelectedParts(nextSelection)
    setSelectionAnchorPart(wasOnlySelected ? null : row.part)
    if (editingPart && (nextSelection.length !== 1 || nextSelection[0] !== editingPart)) {
      cancelEdit()
    }
  }

  const resetFilters = () => {
    setGlobalSearch('')
    setFilters({})
    setPopover(null)
  }

  const openPopover = (column: ColumnKey, event: MouseEvent<HTMLButtonElement>) => {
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

  const parseQty = (value: string): number | null => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) return null
    return parsed
  }

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    const part = newPart.trim().toUpperCase()
    if (!part) {
      setError('Part Number is required')
      return
    }
    const qty = parseQty(newQty)
    if (qty === null) {
      setError('Quantity must be a whole number greater than zero')
      return
    }
    if (rows.some((row) => row.part.toUpperCase() === part)) {
      setError(`Part ${part} already exists. Edit it in the table instead.`)
      return
    }

    setBusy(true)
    try {
      await createBarcodeData({ part, description: newDesc, qty })
      setNewPart('')
      setNewDesc('')
      setNewQty('')
      showNotice(`Part ${part} added.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add part')
    } finally {
      setBusy(false)
    }
  }

  const startEdit = (row: BarcodeDataRow) => {
    setEditingPart(row.part)
    setEditDesc(row.description ?? '')
    setEditQty(String(row.qty))
    setError(null)
  }

  const cancelEdit = () => {
    setEditingPart(null)
    setEditDesc('')
    setEditQty('')
  }

  const saveEdit = async (part: string) => {
    setError(null)
    const qty = parseQty(editQty)
    if (qty === null) {
      setError('Quantity must be a whole number greater than zero')
      return
    }
    setBusy(true)
    try {
      await updateBarcodeData({ part, description: editDesc, qty })
      cancelEdit()
      setSelectedParts([])
      setSelectionAnchorPart(null)
      showNotice(`Part ${part} updated.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update part')
    } finally {
      setBusy(false)
    }
  }

  const toggleNeedsMd = async (row: BarcodeDataRow) => {
    const next = !row.needs_md
    setError(null)
    setRows((previous) =>
      previous.map((entry) => (entry.part === row.part ? { ...entry, needs_md: next } : entry))
    )
    setTogglingParts((previous) => new Set(previous).add(row.part))
    try {
      await setBarcodeDataNeedsMd(row.part, next)
      showNotice(`${row.part}: MD ${next ? 'enabled' : 'disabled'}.`)
    } catch (err) {
      setRows((previous) =>
        previous.map((entry) =>
          entry.part === row.part ? { ...entry, needs_md: !next } : entry
        )
      )
      setError(
        err instanceof Error
          ? `Failed to update MD flag for ${row.part}: ${err.message}`
          : 'Failed to update MD flag'
      )
    } finally {
      setTogglingParts((previous) => {
        const nextSet = new Set(previous)
        nextSet.delete(row.part)
        return nextSet
      })
    }
  }

  const confirmDelete = async () => {
    if (!deleteTargets?.length) return
    const targets = deleteTargets
    setError(null)
    setBusy(true)
    try {
      for (const target of targets) {
        await deleteBarcodeData(target.part)
      }
      showNotice(
        targets.length === 1
          ? `Part ${targets[0].part} deleted.`
          : `${targets.length} parts deleted.`
      )
    } catch (err) {
      setError(
        err instanceof Error
          ? `Failed to delete ${
              targets.length === 1 ? targets[0].part : 'selected parts'
            }: ${err.message}`
          : 'Failed to delete part'
      )
    } finally {
      setDeleteTargets(null)
      setSelectedParts([])
      setSelectionAnchorPart(null)
      await load()
      setBusy(false)
    }
  }

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setError(null)
    setBusy(true)
    try {
      const parsed = await parseBarcodeWorkbook(file)
      if (parsed.rows.length === 0) {
        setError(
          parsed.errors.length > 0
            ? parsed.errors.join(' • ')
            : 'No valid rows found in the Excel file.'
        )
        return
      }

      const count = await upsertBarcodeData(parsed.rows)
      const skipped = parsed.errors.length
      showNotice(
        `Imported ${count} part${count === 1 ? '' : 's'} from Excel.` +
          (skipped > 0 ? ` ${skipped} row${skipped === 1 ? '' : 's'} skipped.` : '')
      )
      if (skipped > 0) setError(parsed.errors.join(' • '))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import Excel file')
    } finally {
      setBusy(false)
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
    count: filtered.length,
    rowHeight: 36,
    overscan: 12,
  })
  const allPopoverValuesSelected =
    popover !== null &&
    popoverValues.length > 0 &&
    popoverValues.every((value) => popover.selected.includes(value))

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-900">
      <header className="shrink-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold text-slate-900">Update Data</h2>
          <span className="rounded bg-fuchsia-100 px-2.5 py-0.5 text-[11px] font-bold text-fuchsia-700">
            ADMIN
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadBarcodeTemplate}
            className="flex h-10 items-center gap-2 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <span className="material-symbols-outlined text-lg">download</span>
            <span>Template</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            className="flex h-10 items-center gap-2 rounded-md bg-[#1E3A8A] px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-lg">upload_file</span>
            <span>{busy ? 'Working...' : 'Upload Excel'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={handleFile}
          />
        </div>
      </header>

      <main className="flex flex-1 min-h-0 flex-col gap-4 overflow-hidden p-5">
        {error && (
          <div className="shrink-0 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
            <span className="material-symbols-outlined text-base">error</span>
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}

        {notice && (
          <div className="shrink-0 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700">
            <span className="material-symbols-outlined text-base">check_circle</span>
            <span>{notice}</span>
          </div>
        )}

        {/* Fixed add-data panel */}
        <form
          onSubmit={handleAdd}
          className="shrink-0 grid gap-3 rounded-md border border-slate-300 bg-white p-4 sm:grid-cols-[1.2fr_2fr_0.7fr_auto] sm:items-end"
        >
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-500">Part Number</span>
            <input
              value={newPart}
              onChange={(event) => setNewPart(event.target.value)}
              placeholder="e.g. HCW15-JA10"
              className="rounded-md border border-slate-300 px-3 py-2 font-mono text-sm uppercase focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-500">Description</span>
            <input
              value={newDesc}
              onChange={(event) => setNewDesc(event.target.value)}
              placeholder="Item description"
              className="rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-500">Quantity</span>
            <input
              type="number"
              min={1}
              step={1}
              value={newQty}
              onChange={(event) => setNewQty(event.target.value)}
              placeholder="400"
              className="rounded-md border border-slate-300 px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="flex h-10 items-center justify-center gap-2 rounded-md border border-[#1E3A8A] bg-white px-4 text-sm font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-base">add</span>
            <span>Add</span>
          </button>
        </form>

        {/* Fixed toolbar / global search */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-300 bg-white px-3 py-2">
          <div className="flex items-center gap-2">
            <div className="relative w-64 max-w-full">
              <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-slate-500">
                search
              </span>
              <input
                type="search"
                value={globalSearch}
                onChange={(event) => setGlobalSearch(event.target.value)}
                placeholder="Search part or description..."
                className="min-h-[38px] w-full rounded-md border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </div>
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[38px] shrink-0 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Reset Filters
            </button>
            {editingPart ? (
              <>
                <button
                  type="button"
                  onClick={() => void saveEdit(editingPart)}
                  disabled={busy}
                  className="min-h-[38px] shrink-0 rounded-md border border-emerald-300 bg-white px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={cancelEdit}
                  className="min-h-[38px] shrink-0 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => selectedRow && startEdit(selectedRow)}
                  disabled={!selectedRow}
                  className="min-h-[38px] shrink-0 rounded-md border border-[#1E3A8A] bg-white px-3 text-xs font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => selectedRows.length > 0 && setDeleteTargets(selectedRows)}
                  disabled={selectedRows.length === 0}
                  className="min-h-[38px] shrink-0 rounded-md border border-red-200 bg-white px-3 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                >
                  Delete
                </button>
              </>
            )}
          </div>
          <span className="text-xs text-slate-500">
            {rows.length} part{rows.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Table (scrollable body, sticky header) */}
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-md border border-slate-300 bg-white">
          <div
            ref={virtual.containerRef}
            onScroll={virtual.onScroll}
            className="flex-1 min-h-0 overflow-auto"
          >
            <table className="w-full min-w-[700px] table-fixed border-collapse text-left text-xs">
              <colgroup>
                <col style={{ width: '9.09%' }} />
                <col style={{ width: '27.27%' }} />
                <col style={{ width: '36.36%' }} />
                <col style={{ width: '18.18%' }} />
                <col style={{ width: '9.09%' }} />
              </colgroup>
              <thead className="sticky top-0 z-10 border-b border-slate-300 bg-slate-50 shadow-[inset_0_-1px_0_#cbd5e1]">
                <tr>
                  <th className="border-r border-slate-200 px-3 py-2 text-center last:border-r-0">
                    <span className="text-[11px] font-bold uppercase text-slate-600">No.</span>
                  </th>
                  {FILTER_COLUMNS.map((column) => {
                    const isFiltered = Boolean(filters[column]?.length)
                    const centered = column === 'qty'
                    return (
                      <th
                        key={column}
                        className={`relative border-r border-slate-200 px-3 py-2 last:border-r-0 ${
                          centered ? 'text-center' : ''
                        }`}
                      >
                        <div
                          className={`flex items-center gap-1.5 whitespace-nowrap ${
                            centered ? 'justify-center' : 'justify-between'
                          }`}
                        >
                          <span className="text-[11px] font-bold uppercase text-slate-600">
                            {COLUMN_LABELS[column]}
                          </span>
                          <button
                            type="button"
                            onClick={(event) => openPopover(column, event)}
                            aria-label={`Filter ${COLUMN_LABELS[column]}`}
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                              centered ? 'absolute right-3 top-1/2 -translate-y-1/2' : ''
                            } ${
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
                  <th
                    className="px-3 py-2 text-center"
                    title="Needs MD: require manual Label MD (MMYY) when printing"
                  >
                    <span className="text-[11px] font-bold uppercase text-slate-600">MD</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-16 text-center text-sm text-slate-500">
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined animate-spin text-2xl text-[#1E3A8A]">
                          progress_activity
                        </span>
                        <span className="font-semibold">Loading barcode data...</span>
                      </div>
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-16 text-center text-sm text-slate-500">
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined text-4xl text-slate-300">
                          table_rows
                        </span>
                        <p className="font-bold text-slate-700">
                          {rows.length === 0
                            ? 'No barcode data yet. Add a part above or upload an Excel file.'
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
                  <>
                    {virtual.padTop > 0 && (
                      <tr aria-hidden="true" style={{ height: virtual.padTop, borderTopWidth: 0 }}>
                        <td colSpan={5} style={{ padding: 0 }} />
                      </tr>
                    )}
                    {filtered.slice(virtual.start, virtual.end).map((row, offset) => {
                    const index = virtual.start + offset
                    const isEditing = editingPart === row.part
                    const isSelected = selectedParts.includes(row.part)
                    return (
                      <tr
                        key={row.part}
                        onClick={(event) => handleRowClick(event, row)}
                        aria-selected={isSelected}
                        className={`h-9 cursor-pointer select-none ${
                          isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="border-r border-slate-200 px-3 py-1.5 text-center font-mono text-slate-500">
                          {index + 1}
                        </td>
                        <td
                          className="truncate border-r border-slate-200 px-3 py-1.5 text-left font-mono font-semibold"
                          title={row.part}
                        >
                          {row.part}
                        </td>
                        {isEditing ? (
                          <>
                            <td className="border-r border-slate-200 px-3 py-1.5 text-left">
                              <input
                                value={editDesc}
                                onClick={(event) => event.stopPropagation()}
                                onChange={(event) => setEditDesc(event.target.value)}
                                className="w-full rounded border border-slate-300 px-2 py-1 text-left text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                              />
                            </td>
                            <td className="border-r border-slate-200 px-3 py-1.5 text-center">
                              <input
                                type="number"
                                min={1}
                                step={1}
                                value={editQty}
                                onClick={(event) => event.stopPropagation()}
                                onChange={(event) => setEditQty(event.target.value)}
                                className="w-20 rounded border border-slate-300 px-2 py-1 text-center font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                              />
                            </td>
                            <td className="px-3 py-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={row.needs_md}
                                disabled={togglingParts.has(row.part)}
                                onClick={(event) => event.stopPropagation()}
                                onChange={() => void toggleNeedsMd(row)}
                                aria-label={`Needs MD for ${row.part}`}
                                title="Require manual Label MD (MMYY) when printing"
                                className="h-3.5 w-3.5 rounded border-slate-300 accent-[#1E3A8A] disabled:opacity-50"
                              />
                            </td>
                          </>
                        ) : (
                          <>
                            <td
                              className="truncate border-r border-slate-200 px-3 py-1.5 text-left text-slate-700"
                              title={row.description ?? ''}
                            >
                              {row.description || '—'}
                            </td>
                            <td className="border-r border-slate-200 px-3 py-1.5 text-center font-mono tabular-nums">
                              {row.qty}
                            </td>
                            <td className="px-3 py-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={row.needs_md}
                                disabled={togglingParts.has(row.part)}
                                onClick={(event) => event.stopPropagation()}
                                onChange={() => void toggleNeedsMd(row)}
                                aria-label={`Needs MD for ${row.part}`}
                                title="Require manual Label MD (MMYY) when printing"
                                className="h-3.5 w-3.5 rounded border-slate-300 accent-[#1E3A8A] disabled:opacity-50"
                              />
                            </td>
                          </>
                        )}
                      </tr>
                    )
                  })}
                    {virtual.padBottom > 0 && (
                      <tr aria-hidden="true" style={{ height: virtual.padBottom, borderTopWidth: 0 }}>
                        <td colSpan={5} style={{ padding: 0 }} />
                      </tr>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-auto shrink-0 flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2">
            <span className="text-xs text-slate-600 tabular-nums">
              Showing {filtered.length} / {rows.length} parts
            </span>
            <span className="font-mono text-[11px] font-semibold text-[#1E3A8A] tabular-nums">
              Total Qty: {formatNumber(totalQty)} pcs
            </span>
          </div>
        </div>
      </main>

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

      {deleteTargets && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-6 backdrop-blur-xs animate-fade-in">
          <div className="flex w-full max-w-md flex-col gap-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl animate-pop-in">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-red-100 text-red-600">
                <span className="material-symbols-outlined text-2xl">warning</span>
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Delete part{deleteTargets.length === 1 ? '' : 's'}?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {deleteTargets.length === 1 ? (
                    <>
                      Remove <strong className="font-mono">{deleteTargets[0].part}</strong> from
                      Barcode Data? Parts that are not listed here cannot be printed.
                    </>
                  ) : (
                    <>
                      Remove <strong>{deleteTargets.length}</strong> selected parts from Barcode
                      Data? Parts that are not listed here cannot be printed.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTargets(null)}
                className="min-h-[40px] rounded-xl bg-slate-100 px-5 text-xs font-bold text-slate-700 transition hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                disabled={busy}
                className="min-h-[40px] rounded-xl bg-red-600 px-5 text-xs font-bold text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
