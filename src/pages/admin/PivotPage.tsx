import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import {
  getInventoryPivot,
  getInventoryPivotSuggestions,
  type InventoryPivotRow,
  type InventoryPivotSuggestion,
} from '../../lib/api'
import { useVirtualRows } from '../../hooks/useVirtualRows'

function formatNumber(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

export function PivotPage() {
  const [partInput, setPartInput] = useState('')
  const [activeQuery, setActiveQuery] = useState('')
  const [hasSearched, setHasSearched] = useState(false)
  const [rows, setRows] = useState<InventoryPivotRow[]>([])
  const [suggestions, setSuggestions] = useState<InventoryPivotSuggestion[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<number | null>(null)
  const requestSeqRef = useRef(0)
  const suggestionSeqRef = useRef(0)

  const fetchSuggestions = useCallback(async (rawQuery: string) => {
    const trimmed = rawQuery.trim()
    if (!trimmed) {
      suggestionSeqRef.current += 1
      setSuggestions([])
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
        setRows([])
        setSuggestions([])
        setError(null)
        setIsLoading(false)
        setIsLoadingSuggestions(false)
        return
      }

      const requestId = ++requestSeqRef.current
      setHasSearched(true)
      setActiveQuery(trimmed)
      setIsLoading(true)
      setError(null)

      if (options?.refreshSuggestions !== false) {
        void fetchSuggestions(trimmed)
      }

      try {
        const data = await getInventoryPivot(trimmed, { exact: options?.exact })
        if (requestId !== requestSeqRef.current) return
        setRows(data)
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
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }

    if (!value.trim()) {
      void runSearch('')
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
    void runSearch(partInput, { exact: false, refreshSuggestions: true })
  }

  const handleSelectSuggestion = (part: string) => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
    setPartInput(part)
    void runSearch(part, { exact: true, refreshSuggestions: false })
  }

  const handleReset = () => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
    requestSeqRef.current += 1
    suggestionSeqRef.current += 1
    setPartInput('')
    setActiveQuery('')
    setHasSearched(false)
    setRows([])
    setSuggestions([])
    setError(null)
    setIsLoading(false)
    setIsLoadingSuggestions(false)
    inputRef.current?.focus()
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
    <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-900">
      <header className="shrink-0 z-20 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold text-slate-900">
            Pivot Item Recomendation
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

      <main className="flex flex-1 min-h-0 flex-col overflow-hidden p-5">
        <div
          className={`flex flex-col items-center transition-[padding] duration-300 ease-out ${
            hasSearched ? 'pt-0 pb-4' : 'pt-[21vh]'
          }`}
        >
          <div
            className={`flex flex-col items-center text-center transition-all duration-300 ease-out overflow-hidden ${
              hasSearched
                ? 'max-h-0 opacity-0 -translate-y-2 mb-0 pointer-events-none'
                : 'max-h-32 opacity-100 translate-y-0 mb-5'
            }`}
          >
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Lokator Recomendation
            </h1>
            <p className="mt-1 text-sm font-medium text-slate-500">
              input part number
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className={`w-full transition-[max-width] duration-300 ease-out ${
              hasSearched ? 'max-w-full' : 'max-w-xl'
            }`}
          >
            <div className="relative flex items-center">
              <span className="material-symbols-outlined pointer-events-none absolute left-3.5 text-xl text-slate-400">
                search
              </span>
              <input
                ref={inputRef}
                type="search"
                autoFocus
                aria-label="Part Number"
                value={partInput}
                onChange={(event) => handleInputChange(event.target.value)}
                className={`w-full rounded-xl border border-slate-300 bg-white pl-11 pr-4 font-mono text-sm text-slate-900 shadow-xs focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all duration-300 ${
                  hasSearched ? 'h-11' : 'h-14 py-3.5 text-base shadow-sm'
                }`}
              />
            </div>
          </form>
        </div>

        {hasSearched && (
          <div className="animate-page-enter grid flex-1 min-h-0 grid-cols-1 gap-4 overflow-hidden lg:grid-cols-12">
            {/* Left: Compact FIFO Locator Table (not full page, all columns left-aligned) */}
            <section className="flex flex-col min-h-0 gap-3 overflow-hidden lg:col-span-7">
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
                      Locators: <strong className="font-mono text-slate-900">{formatNumber(rows.length)}</strong>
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
                  <table className="w-full border-collapse text-left">
                    <thead className="sticky top-0 z-10 bg-slate-50">
                      <tr className="border-b border-slate-200">
                        <th className="border-r border-slate-200 px-4 py-2.5 text-left text-[11px] font-bold uppercase text-slate-600">
                          LOCATOR
                        </th>
                        <th className="border-r border-slate-200 px-4 py-2.5 text-left text-[11px] font-bold uppercase text-slate-600">
                          QUANTITY
                        </th>
                        <th className="px-4 py-2.5 text-left text-[11px] font-bold uppercase text-slate-600">
                          WAKTU MASUK
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {isLoading ? (
                        <tr>
                          <td
                            colSpan={3}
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
                            colSpan={3}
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
                              <td colSpan={3} style={{ padding: 0 }} />
                            </tr>
                          )}
                          {rows.slice(virtual.start, virtual.end).map((row, offset) => {
                            const rank = virtual.start + offset + 1
                            const isOldest = rank === 1
                            return (
                              <tr
                                key={`${row.locator}-${rank}`}
                                className={`h-10 ${
                                  isOldest
                                    ? 'bg-blue-50/70 hover:bg-blue-50'
                                    : 'bg-white hover:bg-slate-50'
                                }`}
                              >
                                <td className="border-r border-slate-200 px-4 py-1.5 text-left font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                                  <div className="flex items-center gap-2">
                                    <span>{row.locator}</span>
                                    {isOldest && (
                                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-sans text-[10px] font-bold text-emerald-800">
                                        FIFO #1
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="border-r border-slate-200 px-4 py-1.5 text-left font-mono text-xs font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                                  {formatNumber(row.qty)}
                                </td>
                                <td className="px-4 py-1.5 text-left font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                                  {row.first_in_display || '—'}
                                </td>
                              </tr>
                            )
                          })}
                          {virtual.padBottom > 0 && (
                            <tr aria-hidden="true" style={{ height: virtual.padBottom, borderTopWidth: 0 }}>
                              <td colSpan={3} style={{ padding: 0 }} />
                            </tr>
                          )}
                        </>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="mt-auto shrink-0 flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2">
                  <span className="text-xs text-slate-600 tabular-nums">
                    Showing {rows.length} {rows.length === 1 ? 'locator' : 'locators'} (FIFO order)
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#1E3A8A] tabular-nums">
                    Total Qty: {formatNumber(totalQty)} pcs
                  </span>
                </div>
              </div>
            </section>

            {/* Right: Matching Part Recommendations */}
            <aside className="flex flex-col min-h-0 overflow-hidden rounded-md border border-slate-300 bg-white lg:col-span-5">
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
                            ? 'bg-blue-50/90 text-[#1E3A8A]'
                            : 'bg-white hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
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
                          <span>{item.locator_count} loc</span>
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
          </div>
        )}
      </main>
    </div>
  )
}
