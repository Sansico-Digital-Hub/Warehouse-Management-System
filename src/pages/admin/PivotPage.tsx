import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from 'react'
import {
  getInventoryPivot,
  getInventoryPivotByLocator,
  getInventoryPivotItems,
  getInventoryPivotSuggestions,
  type InventoryPivotItemRow,
  type InventoryPivotSuggestion,
} from '../../lib/api'
import { useToday } from '../../hooks/useToday'
import { useVirtualRows } from '../../hooks/useVirtualRows'
import {
  getItemAlertLevelFromMd,
  getPivotAlertLevel,
  type AlertLevel,
} from '../../lib/md'

function formatNumber(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

interface PivotDisplayRow {
  label: string
  qty: number
  md: string
  first_in_at: string
  first_in_display: string
  non_md_first_in_at: string | null
}

interface ExpandedLocator {
  locator: string
  top: number
  left: number
  width: number
}

function alertRowClass(level: AlertLevel): string {
  if (level === 'danger') return 'bg-red-100 hover:bg-red-200'
  if (level === 'warning') return 'bg-yellow-100 hover:bg-yellow-200'
  return 'bg-white hover:bg-slate-50'
}

export interface PivotPageProps {
  hideHeader?: boolean
  suggestionsMode?: 'panel' | 'dropdown'
}

export function PivotPage({
  hideHeader = false,
  suggestionsMode = 'panel',
}: PivotPageProps = {}) {
  const today = useToday()
  const isDropdown = suggestionsMode === 'dropdown'
  const isUserLayout = hideHeader
  const [partInput, setPartInput] = useState('')
  const [activeQuery, setActiveQuery] = useState('')
  const [hasSearched, setHasSearched] = useState(false)
  const [resultMode, setResultMode] = useState<'part' | 'locator'>('part')
  const [rows, setRows] = useState<PivotDisplayRow[]>([])
  const [suggestions, setSuggestions] = useState<InventoryPivotSuggestion[]>([])
  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exactSearch, setExactSearch] = useState(false)
  const [expanded, setExpanded] = useState<ExpandedLocator | null>(null)
  const [expandedItems, setExpandedItems] = useState<InventoryPivotItemRow[]>([])
  const [expandedLoading, setExpandedLoading] = useState(false)
  const [expandedError, setExpandedError] = useState<string | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<number | null>(null)
  const requestSeqRef = useRef(0)
  const suggestionSeqRef = useRef(0)
  const expandedSeqRef = useRef(0)

  const fetchSuggestions = useCallback(async (rawQuery: string) => {
    const trimmed = rawQuery.trim()
      if (!trimmed) {
        suggestionSeqRef.current += 1
        setSuggestions([])
        setIsSuggestionsOpen(false)
        setIsLoadingSuggestions(false)
        return
      }

      const reqId = ++suggestionSeqRef.current
      setIsLoadingSuggestions(true)
      try {
        const items = await getInventoryPivotSuggestions(trimmed)
        if (reqId !== suggestionSeqRef.current) return
        setSuggestions(items)
      } catch {
        if (reqId !== suggestionSeqRef.current) return
        setSuggestions([])
      } finally {
      if (reqId === suggestionSeqRef.current) {
        setIsLoadingSuggestions(false)
      }
    }
  }, [])

  const runSearch = useCallback(
    async (
      rawPart: string,
      options?: { exact?: boolean; refreshSuggestions?: boolean }
    ) => {
      const trimmed = rawPart.trim()
      if (!trimmed) {
        requestSeqRef.current += 1
        suggestionSeqRef.current += 1
        setHasSearched(false)
        setActiveQuery('')
        setResultMode('part')
        setRows([])
        setSuggestions([])
        setIsSuggestionsOpen(false)
        setError(null)
        setIsLoading(false)
        setIsLoadingSuggestions(false)
        setExactSearch(false)
        setExpanded(null)
        setExpandedItems([])
        setExpandedError(null)
        setExpandedLoading(false)
        return
      }

      const requestId = ++requestSeqRef.current
      setHasSearched(true)
      setActiveQuery(trimmed)
      setExactSearch(Boolean(options?.exact))
      setIsLoading(true)
      setError(null)
      setExpanded(null)
      setExpandedItems([])
      setExpandedError(null)
      setExpandedLoading(false)

      if (options?.refreshSuggestions !== false) {
        void fetchSuggestions(trimmed)
      }

      try {
        const [partResult, locatorResult] = await Promise.allSettled([
          getInventoryPivot(trimmed, { exact: options?.exact }),
          getInventoryPivotByLocator(trimmed),
        ])
        if (requestId !== requestSeqRef.current) return

        const locatorItems =
          locatorResult.status === 'fulfilled' ? locatorResult.value : []

        if (locatorItems.length > 0) {
          setResultMode('locator')
          setRows(
            locatorItems.map((row) => ({
              label: row.part,
              qty: row.qty,
              md: row.md,
              first_in_at: row.first_in_at,
              first_in_display: row.first_in_display,
              non_md_first_in_at: row.non_md_first_in_at,
            }))
          )
        } else if (partResult.status === 'fulfilled') {
          setResultMode('part')
          setRows(
            partResult.value.map((row) => ({
              label: row.locator,
              qty: row.qty,
              md: row.md,
              first_in_at: row.first_in_at,
              first_in_display: row.first_in_display,
              non_md_first_in_at: row.non_md_first_in_at,
            }))
          )
        } else {
          throw partResult.reason
        }
      } catch (err) {
        if (requestId !== requestSeqRef.current) return
        setError(err instanceof Error ? err.message : 'Failed to load pivot recommendation')
        setRows([])
      } finally {
        if (requestId === requestSeqRef.current) {
          setIsLoading(false)
        }
      }
    },
    [fetchSuggestions]
  )

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current)
      }
    }
  }, [])

  const handleInputChange = (value: string) => {
    setPartInput(value)
    setIsSuggestionsOpen(Boolean(value.trim()))
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }

    if (!value.trim()) {
      void runSearch('')
      return
    }

    if (isDropdown) {
      requestSeqRef.current += 1
      setHasSearched(false)
      setActiveQuery('')
      setResultMode('part')
      setRows([])
      setError(null)
      setIsLoading(false)
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null
        void fetchSuggestions(value)
      }, 250)
      return
    }

    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null
      void runSearch(value, { exact: false, refreshSuggestions: true })
    }, 250)
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
    setIsSuggestionsOpen(false)
    void runSearch(partInput, {
      exact: false,
      refreshSuggestions: !isDropdown,
    })
  }

  const handleSelectSuggestion = (part: string) => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
    setPartInput(part)
    setIsSuggestionsOpen(false)
    void runSearch(part, { exact: true, refreshSuggestions: false })
  }

  const handleReset = () => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
    requestSeqRef.current += 1
    suggestionSeqRef.current += 1
    expandedSeqRef.current += 1
    setPartInput('')
    setActiveQuery('')
    setHasSearched(false)
    setResultMode('part')
    setRows([])
    setSuggestions([])
    setIsSuggestionsOpen(false)
    setError(null)
    setIsLoading(false)
    setIsLoadingSuggestions(false)
    setExactSearch(false)
    setExpanded(null)
    setExpandedItems([])
    setExpandedError(null)
    setExpandedLoading(false)
    inputRef.current?.focus()
  }

  const toggleLocatorExpanded = (
    row: PivotDisplayRow,
    event: MouseEvent<HTMLTableRowElement>
  ) => {
    if (resultMode !== 'part') return
    if (expanded?.locator === row.label) {
      expandedSeqRef.current += 1
      setExpanded(null)
      setExpandedItems([])
      setExpandedError(null)
      setExpandedLoading(false)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const width = Math.min(Math.max(rect.width, 560), window.innerWidth - 32)
    const left = Math.max(16, Math.min(rect.left, window.innerWidth - width - 16))
    setExpanded({
      locator: row.label,
      top: rect.bottom + 4,
      left,
      width,
    })
    setExpandedItems([])
    setExpandedError(null)
    setExpandedLoading(true)
    const requestId = ++expandedSeqRef.current
    void getInventoryPivotItems({
      part: activeQuery,
      locator: row.label,
      exact: exactSearch,
    })
      .then((items) => {
        if (requestId !== expandedSeqRef.current) return
        setExpandedItems(items)
      })
      .catch((err) => {
        if (requestId !== expandedSeqRef.current) return
        setExpandedItems([])
        setExpandedError(
          err instanceof Error ? err.message : 'Failed to load locator items'
        )
      })
      .finally(() => {
        if (requestId === expandedSeqRef.current) setExpandedLoading(false)
      })
  }

  const totalQty = useMemo(
    () => rows.reduce((sum, row) => sum + row.qty, 0),
    [rows]
  )

  const virtual = useVirtualRows({
    count: rows.length,
    rowHeight: 40,
    overscan: 12,
  })

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-slate-50 text-slate-900">
      {!hideHeader && (
        <header className="shrink-0 z-20 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-semibold text-slate-900">
              Pivot Recomendation
            </h2>
            <span className="rounded bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-[#1E3A8A]">
              ADMIN
            </span>
          </div>

          <button
            type="button"
            onClick={handleReset}
            disabled={!hasSearched && !partInput}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none"
          >
            <span className="material-symbols-outlined text-base">restart_alt</span>
            <span>Reset</span>
          </button>
        </header>
      )}

      <main
        className={`flex flex-1 min-h-0 flex-col overflow-hidden ${
          isUserLayout ? 'px-4 py-4 sm:px-6' : 'p-5'
        }`}
      >
        <div
          className={`flex w-full flex-col items-center transition-[padding] duration-300 ease-out ${
            hasSearched
              ? 'pt-0 pb-4'
              : isUserLayout
                ? isDropdown
                  ? 'flex-1 justify-center -translate-y-3'
                  : 'pt-[14vh] sm:pt-[18vh]'
                : 'pt-[21vh]'
          }`}
        >
          <div
            className={`flex flex-col items-center text-center transition-all duration-300 ease-out overflow-hidden ${
              hasSearched
                ? 'max-h-0 opacity-0 -translate-y-2 mb-0 pointer-events-none'
                : isUserLayout
                  ? 'max-h-40 opacity-100 translate-y-0 mb-6'
                  : 'max-h-32 opacity-100 translate-y-0 mb-5'
            }`}
          >
            <h1
              className={`font-bold tracking-tight text-slate-900 ${
                isUserLayout ? 'text-3xl sm:text-4xl' : 'text-2xl sm:text-3xl'
              }`}
            >
              Recomendation
            </h1>
            <p className="mt-1.5 text-sm font-medium text-slate-500">
              input part number or locator
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className={`w-full transition-[max-width] duration-300 ease-out ${
              isUserLayout
                ? 'max-w-2xl'
                : hasSearched
                  ? 'max-w-full'
                  : 'max-w-xl'
            }`}
          >
            <div
              className={`relative flex items-center ${
                isUserLayout
                  ? 'rounded-2xl border border-slate-200 bg-white shadow-[0_10px_30px_rgba(15,23,42,0.08)] transition-all focus-within:border-[#1E3A8A]/60 focus-within:shadow-[0_10px_30px_rgba(30,58,138,0.14)]'
                  : ''
              }`}
            >
              <span
                className={`material-symbols-outlined pointer-events-none absolute text-slate-400 ${
                  isUserLayout ? 'left-5 text-2xl' : 'left-3.5 text-xl'
                }`}
              >
                search
              </span>
              <input
                ref={inputRef}
                type="search"
                autoFocus
                aria-label="Part Number"
                value={partInput}
                onChange={(event) => handleInputChange(event.target.value)}
                className={
                  isUserLayout
                    ? 'h-14 w-full rounded-2xl border-0 bg-transparent pl-14 pr-16 font-mono text-sm text-slate-900 outline-none sm:h-16 sm:text-base'
                    : `w-full rounded-xl border border-slate-300 bg-white pl-11 pr-4 font-mono text-sm text-slate-900 shadow-xs focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all duration-300 ${
                        hasSearched ? 'h-11' : 'h-14 py-3.5 text-base shadow-sm'
                      }`
                }
              />
              {isUserLayout && (
                <button
                  type="submit"
                  aria-label="Search part number"
                  className="absolute right-2.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1E3A8A] text-white shadow-sm transition hover:bg-blue-800 active:scale-95 sm:right-3 sm:h-11 sm:w-11"
                >
                  <span className="material-symbols-outlined text-xl">
                    arrow_upward
                  </span>
                </button>
              )}
              {isDropdown && isSuggestionsOpen && partInput.trim() && (
                <div
                  role="listbox"
                  aria-label="Item Recommendations"
                  onMouseDown={(event) => event.preventDefault()}
                  className={`absolute left-0 right-0 top-full z-40 mt-2 max-h-72 overflow-y-auto border border-slate-300 bg-white text-left shadow-2xl divide-y divide-slate-100 ${
                    isUserLayout ? 'rounded-2xl' : 'rounded-xl'
                  }`}
                >
                  {isLoadingSuggestions && suggestions.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-500">
                      Loading recommendations...
                    </div>
                  ) : suggestions.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-400">
                      No matching active parts
                    </div>
                  ) : (
                    suggestions.map((item) => {
                      const isSelected =
                        activeQuery.trim().toLowerCase() === item.part.trim().toLowerCase()
                      return (
                        <button
                          key={item.part}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => handleSelectSuggestion(item.part)}
                          className={`w-full px-4 py-2.5 text-left transition-colors flex items-center justify-between gap-3 ${
                            isSelected
                              ? 'bg-blue-50 text-[#1E3A8A]'
                              : 'bg-white hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              {item.kind === 'locator' && (
                                <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-sans text-[10px] font-bold text-emerald-800 shrink-0">
                                  LOC
                                </span>
                              )}
                              <span className="font-mono text-xs font-bold truncate">
                                {item.part}
                              </span>
                              {isSelected && (
                                <span className="rounded bg-[#1E3A8A] px-1.5 py-0.5 text-[10px] font-semibold text-white shrink-0">
                                  Selected
                                </span>
                              )}
                            </div>
                            {item.description && item.description !== 'na' && (
                              <p className="mt-0.5 truncate text-[11px] text-slate-500">
                                {item.description}
                              </p>
                            )}
                          </div>
                          <div className="shrink-0 text-right font-mono text-[11px] text-slate-500 tabular-nums">
                            <span>
                              {item.locator_count} {item.kind === 'locator' ? 'part' : 'loc'}
                            </span>
                            <span className="mx-1 text-slate-300">•</span>
                            <span className="font-semibold text-slate-700">
                              {formatNumber(item.total_qty)} pcs
                            </span>
                          </div>
                        </button>
                      )
                    })
                  )}
                </div>
              )}
            </div>
          </form>
        </div>

        {hasSearched && (
          <div
            className={`animate-page-enter mx-auto grid w-full flex-1 min-h-0 grid-cols-1 gap-4 overflow-hidden lg:grid-cols-12 ${
              isUserLayout
                ? isDropdown
                  ? 'max-w-4xl'
                  : 'max-w-[1440px]'
                : ''
            }`}
          >
            {/* Left: Compact FIFO Locator Table (not full page, all columns left-aligned) */}
            <section className={`flex flex-col min-h-0 gap-3 overflow-hidden ${isDropdown ? 'lg:col-span-12' : isUserLayout ? 'lg:col-span-9' : 'lg:col-span-7'}`}>
              {error && (
                <div className="shrink-0 flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-base">error</span>
                    <span>{error}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void runSearch(activeQuery, { exact: false })}
                    className="rounded-md bg-red-600 px-3 py-1.5 text-white hover:bg-red-700"
                  >
                    Retry
                  </button>
                </div>
              )}

              {!isLoading && !error && rows.length > 0 && (
                <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-300 bg-white px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span className="inline-flex items-center rounded bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-bold text-[#1E3A8A]">
                      FIFO: Oldest → Newest
                    </span>
                    <span className="font-mono font-semibold text-slate-800">
                      {activeQuery}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-xs">
                    <span className="text-slate-600 tabular-nums">
                      {resultMode === 'locator' ? 'Parts:' : 'Locators:'}{' '}
                      <strong className="font-mono text-slate-900">{formatNumber(rows.length)}</strong>
                    </span>
                    <span className="font-mono font-semibold text-[#1E3A8A] tabular-nums">
                      Total Qty: {formatNumber(totalQty)} pcs
                    </span>
                  </div>
                </div>
              )}

              <div className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-md border border-slate-300 bg-white">
                <div
                  ref={virtual.containerRef}
                  onScroll={virtual.onScroll}
                  className="flex-1 min-h-0 overflow-auto"
                >
                  <table className="w-full table-fixed border-collapse text-left">
                    <colgroup>
                      <col />
                      <col className="w-28 sm:w-32" />
                      <col className="w-28 sm:w-32" />
                      <col className="w-32 sm:w-40" />
                    </colgroup>
                    <thead className="sticky top-0 z-10 bg-slate-50">
                      <tr className="border-b border-slate-200">
                        <th className="border-r border-slate-200 px-4 py-2.5 text-left text-[11px] font-bold uppercase text-slate-600">
                          {resultMode === 'locator' ? 'PART NUMBER' : 'LOCATOR'}
                        </th>
                        <th className="border-r border-slate-200 px-4 py-2.5 text-left text-[11px] font-bold uppercase text-slate-600">
                          QUANTITY
                        </th>
                        <th className="border-r border-slate-200 px-4 py-2.5 text-left text-[11px] font-bold uppercase text-slate-600">
                          MD
                        </th>
                        <th className="px-4 py-2.5 text-left text-[11px] font-bold uppercase text-slate-600">
                          TIME
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {isLoading ? (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-4 py-16 text-center text-sm text-slate-500"
                          >
                            <div className="flex flex-col items-center gap-2">
                              <span className="material-symbols-outlined animate-spin text-2xl text-[#1E3A8A]">
                                progress_activity
                              </span>
                              <span className="font-semibold">Searching inventory...</span>
                            </div>
                          </td>
                        </tr>
                      ) : rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-4 py-16 text-center text-sm text-slate-500"
                          >
                            <div className="flex flex-col items-center gap-2">
                              <span className="material-symbols-outlined text-4xl text-slate-300">
                                inventory_2
                              </span>
                              <p className="font-bold text-slate-700">
                                No active stock found for &ldquo;{activeQuery}&rdquo;
                              </p>
                              <p className="text-xs text-slate-400">
                                OUT and THROW items are excluded from FIFO recommendations.
                              </p>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        <>
                          {virtual.padTop > 0 && (
                            <tr aria-hidden="true" style={{ height: virtual.padTop, borderTopWidth: 0 }}>
                              <td colSpan={4} style={{ padding: 0 }} />
                            </tr>
                          )}
                          {rows.slice(virtual.start, virtual.end).map((row, offset) => {
                            const rowIndex = virtual.start + offset
                            const isLocatorRow = resultMode === 'part'
                            const isExpanded = expanded?.locator === row.label
                            const alertLevel = getPivotAlertLevel(
                              row.md,
                              row.non_md_first_in_at,
                              today
                            )
                            return (
                              <tr
                                key={`${row.label}-${rowIndex}`}
                                onClick={
                                  isLocatorRow
                                    ? (event) => toggleLocatorExpanded(row, event)
                                    : undefined
                                }
                                className={`h-10 ${alertRowClass(alertLevel)} ${
                                  isLocatorRow ? 'cursor-pointer' : ''
                                } ${isExpanded ? 'ring-1 ring-inset ring-[#1E3A8A]/40' : ''}`}
                              >
                                <td
                                  title={row.label}
                                  className="overflow-hidden text-ellipsis border-r border-slate-200 px-4 py-1.5 text-left font-mono text-xs font-bold text-slate-900 whitespace-nowrap"
                                >
                                  {row.label}
                                </td>
                                <td className="overflow-hidden text-ellipsis border-r border-slate-200 px-4 py-1.5 text-left font-mono text-xs font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                                  {formatNumber(row.qty)}
                                </td>
                                <td
                                  title={row.md}
                                  className="overflow-hidden text-ellipsis border-r border-slate-200 px-4 py-1.5 text-left font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap"
                                >
                                  {row.md || '—'}
                                </td>
                                <td className="overflow-hidden text-ellipsis px-4 py-1.5 text-left font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                                  {row.first_in_display || '—'}
                                </td>
                              </tr>
                            )
                          })}
                          {virtual.padBottom > 0 && (
                            <tr aria-hidden="true" style={{ height: virtual.padBottom, borderTopWidth: 0 }}>
                              <td colSpan={4} style={{ padding: 0 }} />
                            </tr>
                          )}
                        </>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="mt-auto shrink-0 flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2">
                  <span className="text-xs text-slate-600 tabular-nums">
                    Showing {rows.length}{' '}
                    {resultMode === 'locator'
                      ? rows.length === 1 ? 'part' : 'parts'
                      : rows.length === 1 ? 'locator' : 'locators'}{' '}
                    (FIFO order)
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#1E3A8A] tabular-nums">
                    Total Qty: {formatNumber(totalQty)} pcs
                  </span>
                </div>
              </div>
            </section>

            {/* Right: Matching Part Recommendations */}
            {!isDropdown && (
            <aside className={`flex flex-col min-h-0 overflow-hidden rounded-md border border-slate-300 bg-white ${isUserLayout ? 'lg:col-span-3' : 'lg:col-span-5'}`}>
              <div className="shrink-0 flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                <span className="text-[11px] font-bold uppercase text-slate-600">
                  Item Recommendations
                </span>
                <span className="rounded bg-slate-200/70 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                  {isLoadingSuggestions ? '...' : `${suggestions.length} part`}
                </span>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
                {isLoadingSuggestions && suggestions.length === 0 ? (
                  <div className="px-4 py-12 text-center text-xs text-slate-500">
                    Loading recommendations...
                  </div>
                ) : suggestions.length === 0 ? (
                  <div className="px-4 py-12 text-center text-xs text-slate-400">
                    No matching active parts
                  </div>
                ) : (
                  suggestions.map((item) => {
                    const isSelected =
                      activeQuery.trim().toLowerCase() === item.part.trim().toLowerCase()
                    return (
                      <button
                        key={item.part}
                        type="button"
                        onClick={() => handleSelectSuggestion(item.part)}
                        className={`w-full px-4 py-2.5 text-left transition-colors flex items-center justify-between gap-3 ${
                          isSelected
                            ? 'bg-blue-50 text-[#1E3A8A]'
                            : 'bg-white hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            {item.kind === 'locator' && (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-sans text-[10px] font-bold text-emerald-800 shrink-0">
                                LOC
                              </span>
                            )}
                            <span className="font-mono text-xs font-bold truncate">
                              {item.part}
                            </span>
                            {isSelected && (
                              <span className="rounded bg-[#1E3A8A] px-1.5 py-0.5 text-[10px] font-semibold text-white shrink-0">
                                Selected
                              </span>
                            )}
                          </div>
                          {item.description && item.description !== 'na' && (
                            <p className="mt-0.5 truncate text-[11px] text-slate-500">
                              {item.description}
                            </p>
                          )}
                        </div>
                        <div className="shrink-0 text-right font-mono text-[11px] text-slate-500 tabular-nums">
                          <span>
                            {item.locator_count} {item.kind === 'locator' ? 'part' : 'loc'}
                          </span>
                          <span className="mx-1 text-slate-300">•</span>
                          <span className="font-semibold text-slate-700">
                            {formatNumber(item.total_qty)} pcs
                          </span>
                        </div>
                      </button>
                    )
                  })
                )}
              </div>
            </aside>
            )}
          </div>
        )}
      </main>

      {expanded && (
        <>
          <button
            type="button"
            aria-label="Close locator items"
            onClick={() => {
              expandedSeqRef.current += 1
              setExpanded(null)
              setExpandedItems([])
              setExpandedError(null)
              setExpandedLoading(false)
            }}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            className="fixed z-50 flex max-h-80 flex-col overflow-hidden rounded-md border border-slate-300 bg-white shadow-xl"
            style={{
              top: Math.min(expanded.top, Math.max(16, window.innerHeight - 300)),
              left: expanded.left,
              width: expanded.width,
            }}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2">
              <span className="font-mono text-[11px] font-bold uppercase text-slate-700">
                LOCATOR: {expanded.locator}
              </span>
              <button
                type="button"
                aria-label="Close locator items"
                onClick={() => {
                  expandedSeqRef.current += 1
                  setExpanded(null)
                  setExpandedItems([])
                  setExpandedError(null)
                  setExpandedLoading(false)
                }}
                className="text-slate-500 hover:text-slate-900"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full min-w-[520px] table-fixed border-collapse text-left">
                <colgroup>
                  <col />
                  <col style={{ width: '90px' }} />
                  <col style={{ width: '100px' }} />
                  <col style={{ width: '130px' }} />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-slate-50">
                  <tr className="border-b border-slate-200">
                    <th className="border-r border-slate-200 px-4 py-2 text-[11px] font-bold uppercase text-slate-600">
                      PART NUMBER
                    </th>
                    <th className="border-r border-slate-200 px-4 py-2 text-left text-[11px] font-bold uppercase text-slate-600">
                      QUANTITY
                    </th>
                    <th className="border-r border-slate-200 px-4 py-2 text-left text-[11px] font-bold uppercase text-slate-600">
                      MD
                    </th>
                    <th className="px-4 py-2 text-left text-[11px] font-bold uppercase text-slate-600">
                      TIME
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expandedLoading ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-4 py-8 text-center text-xs text-slate-500"
                      >
                        Loading items...
                      </td>
                    </tr>
                  ) : expandedError ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-4 py-8 text-center text-xs font-semibold text-red-600"
                      >
                        {expandedError}
                      </td>
                    </tr>
                  ) : expandedItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-4 py-8 text-center text-xs text-slate-500"
                      >
                        No items in this locator
                      </td>
                    </tr>
                  ) : (
                    expandedItems.map((item) => {
                      const itemAlert = getItemAlertLevelFromMd(
                        item.md,
                        item.first_in_at,
                        today
                      )
                      return (
                      <tr key={item.id} className={`h-9 ${alertRowClass(itemAlert)}`}>
                        <td
                          title={item.part}
                          className="overflow-hidden text-ellipsis border-r border-slate-200 px-4 py-1.5 font-mono text-[11px] font-bold text-slate-900 whitespace-nowrap"
                        >
                          <span className="whitespace-pre">{'    '}</span>
                          {item.part}
                        </td>
                        <td className="overflow-hidden text-ellipsis border-r border-slate-200 px-4 py-1.5 font-mono text-[11px] tabular-nums text-slate-900 whitespace-nowrap">
                          {formatNumber(item.qty)}
                        </td>
                        <td
                          title={item.md}
                          className="overflow-hidden text-ellipsis border-r border-slate-200 px-4 py-1.5 font-mono text-[11px] tabular-nums text-slate-700 whitespace-nowrap"
                        >
                          {item.md || '—'}
                        </td>
                        <td className="overflow-hidden text-ellipsis px-4 py-1.5 font-mono text-[11px] tabular-nums text-slate-700 whitespace-nowrap">
                          {item.first_in_display || '—'}
                        </td>
                      </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
