import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ActivityDonut,
  ActivityTrend,
} from '../../components/MonitoringCharts'
import {
  getAllItems,
  getItemsByLocator,
  getLocatorSummaries,
  getMonitoringEvents,
  type Item,
  type LocatorSummary,
  type MonitoringEventRow,
} from '../../lib/api'
import { exportToExcel } from '../../lib/exportExcel'
import { useToday } from '../../hooks/useToday'
import { useVirtualRows } from '../../hooks/useVirtualRows'
import {
  EXPIRED_LABEL,
  isExpired,
  isManualItem,
  type MdItemLike,
} from '../../lib/md'

type EventType = 'IN' | 'MOVE' | 'OUT' | 'RE' | 'THROW'

const EVENT_ORDER: EventType[] = ['IN', 'MOVE', 'OUT', 'RE', 'THROW']
const EVENT_COLORS: Record<EventType, string> = {
  IN: '#1E3A8A',
  MOVE: '#0EA5E9',
  OUT: '#F59E0B',
  RE: '#8B5CF6',
  THROW: '#EF4444',
}

const toISODate = (date: Date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const defaultTo = toISODate(new Date())
const defaultFrom = toISODate(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000))

export function AdminPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const today = useToday()

  // Data states
  const [locators, setLocators] = useState<LocatorSummary[]>([])
  const [allItems, setAllItems] = useState<(Item & { locators: { code: string } | null })[]>([])
  const [locatorItems, setLocatorItems] = useState<Item[]>([])
  const [monitoringEvents, setMonitoringEvents] = useState<MonitoringEventRow[]>([])
  const [loadingLocators, setLoadingLocators] = useState(true)
  const [loadingItems, setLoadingItems] = useState(false)
  const [loadingMonitoring, setLoadingMonitoring] = useState(true)
  const [isExporting, setIsExporting] = useState(false)
  const [searchQuery] = useState('')
  const [lastSyncTime, setLastSyncTime] = useState<string>('')
  const [rangeFrom, setRangeFrom] = useState(defaultFrom)
  const [rangeTo, setRangeTo] = useState(defaultTo)
  const [shiftFilter, setShiftFilter] = useState<'all' | '1' | '2' | '3'>('all')

  // UI state
  const [toast, setToast] = useState<{ title: string; desc: string } | null>(null)
  const [showLocatorFolders, setShowLocatorFolders] = useState(false)

  // Selected locator from URL param
  const activeLocatorId = searchParams.get('locator') ?? searchParams.get('lokator')
  const activeLocator = useMemo(
    () => locators.find((l) => l.id === activeLocatorId) ?? null,
    [locators, activeLocatorId]
  )

  const showToast = useCallback((title: string, desc: string) => {
    setToast({ title, desc })
  }, [])

  const hideToast = useCallback(() => {
    setToast(null)
  }, [])

  // Auto-dismiss toast
  useEffect(() => {
    if (toast) {
      const timer = window.setTimeout(() => setToast(null), 4000)
      return () => window.clearTimeout(timer)
    }
  }, [toast])

  const updateSyncTimestamp = () => {
    const now = new Date()
    const hh = String(now.getHours()).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')
    setLastSyncTime(`${hh}:${mm} UTC+7`)
  }

  // Load all locators & all items (initial load)
  const loadData = useCallback(async () => {
    try {
      const [locSummary, allItemsData] = await Promise.all([
        getLocatorSummaries(),
        getAllItems(),
      ])
      setLocators(locSummary)
      setAllItems(allItemsData)
      updateSyncTimestamp()
    } catch (err: unknown) {
      console.error('Failed to load data:', err)
      showToast('Failed to Load Data', err instanceof Error ? err.message : 'Database connection error.')
    } finally {
      setLoadingLocators(false)
    }
  }, [showToast])

  useEffect(() => {
    void loadData()
  }, [loadData])

  // Lightweight refresh used by polling: summary only, no full item list.
  const refreshSummaries = useCallback(async () => {
    try {
      const locSummary = await getLocatorSummaries()
      setLocators(locSummary)
      updateSyncTimestamp()
    } catch (err: unknown) {
      console.error('Failed to refresh locator summaries:', err)
    }
  }, [])

  const loadMonitoring = useCallback(async () => {
    setLoadingMonitoring(true)
    try {
      const rows = await getMonitoringEvents({ from: rangeFrom, to: rangeTo })
      setMonitoringEvents(rows)
    } catch (err: unknown) {
      console.error('Failed to load monitoring data:', err)
      showToast(
        'Failed to Load Monitoring',
        err instanceof Error ? err.message : 'Database connection error.'
      )
    } finally {
      setLoadingMonitoring(false)
    }
  }, [rangeFrom, rangeTo, showToast])

  useEffect(() => {
    void loadMonitoring()
  }, [loadMonitoring])

  // Polling: refresh monitoring + summary while the tab is visible.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      void loadMonitoring()
      void refreshSummaries()
    }

    const interval = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)

    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [loadMonitoring, refreshSummaries])

  // Load items for active locator
  const loadActiveLocatorItems = useCallback(async () => {
    if (!activeLocatorId) {
      setLocatorItems([])
      return
    }
    setLoadingItems(true)
    try {
      const rows = await getItemsByLocator(activeLocatorId)
      setLocatorItems(rows)
    } catch (err: unknown) {
      console.error('Failed to load locator items:', err)
      showToast('Failed to Load Items', err instanceof Error ? err.message : 'Database connection error.')
    } finally {
      setLoadingItems(false)
    }
  }, [activeLocatorId, showToast])

  useEffect(() => {
    void loadActiveLocatorItems()
  }, [loadActiveLocatorItems])

  const checkIsExpired = useCallback(
    (item: MdItemLike) => isExpired(item, today),
    [today]
  )
  const checkIsManual = useCallback((item: MdItemLike) => isManualItem(item), [])

  const itemsByLocator = useMemo(() => {
    const map = new Map<string, (Item & { locators: { code: string } | null })[]>()
    for (const item of allItems) {
      if (!item.locator_id) continue
      const bucket = map.get(item.locator_id)
      if (bucket) bucket.push(item)
      else map.set(item.locator_id, [item])
    }
    return map
  }, [allItems])

  const filteredLocators = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    if (!q) return locators

    return locators.filter((loc) => {
      const matchCode = loc.code.toLowerCase().includes(q)
      const matchDesc = loc.description ? loc.description.toLowerCase().includes(q) : false
      if (matchCode || matchDesc) return true
      const locItems = itemsByLocator.get(loc.id)
      if (!locItems) return false
      return locItems.some(
        (it) =>
          it.item_name.toLowerCase().includes(q) ||
          (it.unique_id?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [locators, searchQuery, itemsByLocator])

  const filteredActiveItems = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    if (!q) return locatorItems
    return locatorItems.filter(
      (it) =>
        it.item_name.toLowerCase().includes(q) ||
        (it.unique_id?.toLowerCase().includes(q) ?? false) ||
        (activeLocator?.code && activeLocator.code.toLowerCase().includes(q))
    )
  }, [locatorItems, searchQuery, activeLocator])

  const statsSummary = useMemo(() => {
    let totalItems = 0
    let totalQty = 0
    let expiredCount = 0
    let manualCount = 0
    for (const loc of locators) {
      totalItems += loc.item_count
      totalQty += loc.total_qty
      expiredCount += loc.expired_count
      manualCount += loc.manual_count
    }
    return {
      totalLocators: locators.length,
      totalItems,
      totalQty,
      expiredCount,
      manualCount,
    }
  }, [locators])

  const getLocatorStats = useCallback(
    (loc: LocatorSummary) => ({
      count: loc.item_count,
      totalQty: loc.total_qty,
      expiredCount: loc.expired_count,
      manualCount: loc.manual_count,
    }),
    []
  )

  const itemsVirtual = useVirtualRows({
    count: filteredActiveItems.length,
    rowHeight: 52,
    overscan: 10,
  })

  const filteredEvents = useMemo(() => {
    if (shiftFilter === 'all') return monitoringEvents
    const shift = Number(shiftFilter)
    return monitoringEvents.filter((row) => row.shift === shift)
  }, [monitoringEvents, shiftFilter])

  const donutData = useMemo(() => {
    return EVENT_ORDER.map((type) => ({
      name: type,
      value: filteredEvents
        .filter((row) => row.event_type === type)
        .reduce((sum, row) => sum + row.total_qty, 0),
      color: EVENT_COLORS[type],
    })).filter((entry) => entry.value > 0)
  }, [filteredEvents])

  const trendData = useMemo<
    Array<Record<string, string | number> & { date: string }>
  >(() => {
    const dates: string[] = []
    const start = new Date(`${rangeFrom}T00:00:00`)
    const end = new Date(`${rangeTo}T00:00:00`)
    const cursor = new Date(start)
    while (cursor <= end) {
      dates.push(toISODate(cursor))
      cursor.setDate(cursor.getDate() + 1)
    }

    const map = new Map<string, Record<string, number | string> & { date: string }>()
    for (const date of dates) {
      map.set(date, { date })
    }
    for (const row of filteredEvents) {
      const bucket = map.get(row.operational_date)
      if (!bucket) continue
      bucket[row.event_type] = Number(bucket[row.event_type] ?? 0) + row.total_qty
    }

    return Array.from(map.values())
  }, [filteredEvents, rangeFrom, rangeTo])

  const monitoringTotals = useMemo(() => {
    const totals: Record<EventType, number> = {
      IN: 0,
      MOVE: 0,
      OUT: 0,
      RE: 0,
      THROW: 0,
    }
    for (const row of filteredEvents) {
      totals[row.event_type] += row.total_qty
    }
    return totals
  }, [filteredEvents])

  const formatNumber = (num: number) => {
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  }

  const formatTime = (isoString: string) => {
    try {
      const d = new Date(isoString)
      const hh = String(d.getHours()).padStart(2, '0')
      const mm = String(d.getMinutes()).padStart(2, '0')
      return `${hh}:${mm} UTC+7`
    } catch {
      return '-'
    }
  }

  const handleSelectLocator = (id: string | null) => {
    if (id) {
      setSearchParams({ locator: id })
    } else {
      setSearchParams({})
      setShowLocatorFolders(true)
    }
  }

  const handleExportExcel = async () => {
    setIsExporting(true)
    try {
      await exportToExcel()
      showToast(
        'Excel Downloaded',
        `Successfully exported ${locators.length} locators and ${allItems.length} items.`
      )
    } catch (err: unknown) {
      showToast('Excel Export Failed', err instanceof Error ? err.message : 'Failed to prepare Excel data.')
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <>
      <header className="bg-white border-b border-slate-200 shrink-0 z-20 shadow-xs">
        <div className="px-6 py-4 flex flex-col gap-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">Monitoring Page</h2>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-semibold">
                  Main Warehouse
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 font-medium">
                Monitor inbound, moves, outbound, label and throw activity by date and shift
              </p>
            </div>

            <div className="flex items-center gap-3 flex-1 justify-end max-w-xl">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={isExporting}
                className="min-h-[44px] px-5 bg-[#1E3A8A] text-white rounded-xl text-sm font-semibold flex items-center gap-2 hover:bg-blue-800 active:scale-95 transition shadow-sm shrink-0 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-lg">table_view</span>
                <span>{isExporting ? 'Downloading...' : 'Excel'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">
              From
              <input
                type="date"
                value={rangeFrom}
                max={rangeTo}
                onChange={(e) => setRangeFrom(e.target.value)}
                className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">
              To
              <input
                type="date"
                value={rangeTo}
                min={rangeFrom}
                onChange={(e) => setRangeTo(e.target.value)}
                className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">
              Shift
              <select
                value={shiftFilter}
                onChange={(e) => setShiftFilter(e.target.value as 'all' | '1' | '2' | '3')}
                className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">All shifts</option>
                <option value="1">Shift 1 (07:00–15:00)</option>
                <option value="2">Shift 2 (15:00–23:00)</option>
                <option value="3">Shift 3 (23:00–07:00)</option>
              </select>
            </label>
            <p className="text-[11px] text-slate-400 font-medium">
              Shift 3 starts at 23:00 and is counted on its start date.
            </p>
          </div>
        </div>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto p-6 flex flex-col gap-6">
        {toast && (
          <div
            id="admin-toast"
            className="p-4 bg-emerald-50 text-emerald-900 rounded-2xl border border-emerald-200 flex items-center justify-between gap-4 shadow-sm animate-fade-in"
          >
            <div className="flex items-center gap-3">
              <span className="material-symbols-outlined text-2xl text-emerald-600">check_circle</span>
              <div>
                <p className="font-bold text-sm text-emerald-900">{toast.title}</p>
                <p className="text-xs text-emerald-700">{toast.desc}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={hideToast}
              aria-label="Close notification"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-emerald-700 hover:bg-emerald-100 transition"
            >
              <span className="material-symbols-outlined text-lg">close</span>
            </button>
          </div>
        )}

        {/* ─── Summary metrics ───────────────────────────────────── */}
        <section aria-label="Warehouse Summary" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xs">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500">Total Locators</p>
              <p className="text-2xl font-bold text-[#1E3A8A] font-mono mt-1">
                {statsSummary.totalLocators}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#1E3A8A] flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-xl">folder</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xs">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500">Total Item Types</p>
              <p className="text-2xl font-bold text-slate-900 font-mono mt-1">
                {statsSummary.totalItems}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-xl">inventory_2</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xs">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500">Total Quantity</p>
              <p className="text-2xl font-bold text-slate-900 font-mono mt-1">
                {formatNumber(statsSummary.totalQty)}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-xl">tag</span>
            </div>
          </div>

          <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xs">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-red-700">MD (Expired)</p>
              <p className="text-2xl font-bold text-red-800 font-mono mt-1">
                {statsSummary.expiredCount}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-xl">event_busy</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xs col-span-2 sm:col-span-1">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500">Manual Input</p>
              <div className="flex items-center gap-1.5 mt-1">
                <p className="text-2xl font-bold text-slate-900 font-mono">{statsSummary.manualCount}</p>
                {lastSyncTime && (
                  <span className="text-[10px] text-slate-400 font-mono">({lastSyncTime})</span>
                )}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-xl">edit_note</span>
            </div>
          </div>
        </section>

        {/* ─── Monitoring charts ─────────────────────────────────── */}
        <section aria-label="Activity Monitoring" className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-1 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-base text-slate-900">Activity Mix</h3>
                <p className="text-xs text-slate-500 font-medium">Total quantity by event type</p>
              </div>
              {loadingMonitoring && (
                <span className="material-symbols-outlined animate-spin text-lg text-blue-600">
                  progress_activity
                </span>
              )}
            </div>

            {donutData.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12 text-center">
                <span className="material-symbols-outlined text-4xl text-slate-300">donut_large</span>
                <p className="text-sm font-semibold text-slate-600 mt-2">No activity for this period</p>
                <p className="text-xs text-slate-400">Adjust the date range or shift filter.</p>
              </div>
            ) : (
              <ActivityDonut data={donutData} formatNumber={formatNumber} />
            )}

            <div className="grid grid-cols-5 gap-1.5 mt-2">
              {EVENT_ORDER.map((type) => (
                <div key={type} className="rounded-lg bg-slate-50 px-1.5 py-2 text-center">
                  <span
                    className="mx-auto mb-1 block h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: EVENT_COLORS[type] }}
                  />
                  <p className="text-[10px] font-bold text-slate-500">{type}</p>
                  <p className="font-mono text-xs font-bold text-slate-900">
                    {formatNumber(monitoringTotals[type])}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="xl:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-base text-slate-900">Activity Trend</h3>
                <p className="text-xs text-slate-500 font-medium">
                  Quantity per operational date{shiftFilter === 'all' ? ' (all shifts)' : ` (shift ${shiftFilter})`}
                </p>
              </div>
              {loadingMonitoring && (
                <span className="material-symbols-outlined animate-spin text-lg text-blue-600">
                  progress_activity
                </span>
              )}
            </div>

            <ActivityTrend
              data={trendData}
              series={EVENT_ORDER.map((type) => ({ key: type, color: EVENT_COLORS[type] }))}
              formatNumber={formatNumber}
            />
          </div>
        </section>

        {/* ─── Locator data ──────────────────────────────────────── */}
        {!activeLocatorId && (
          <section id="locator-grid-section" aria-label="Locator Folder Grid" className="flex flex-col gap-4">
            <button
              type="button"
              onClick={() => setShowLocatorFolders((prev) => !prev)}
              aria-expanded={showLocatorFolders}
              aria-controls="locator-folder-grid"
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-left shadow-xs transition hover:border-blue-400 hover:shadow-sm"
            >
              <div className="flex items-center gap-2.5">
                <span className="material-symbols-outlined text-xl text-[#1E3A8A]">
                  {showLocatorFolders ? 'folder_open' : 'folder'}
                </span>
                <h3 className="font-bold text-base text-slate-900">All Locator Folders</h3>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-semibold font-mono">
                  {filteredLocators.length} locators
                </span>
              </div>
              <div className="flex items-center gap-3">
                <p className="hidden text-xs text-slate-500 font-medium sm:block">
                  {showLocatorFolders
                    ? 'Click any locator card to view item details'
                    : 'Open to browse locator folders'}
                </p>
                <span className="material-symbols-outlined text-xl text-slate-400">
                  {showLocatorFolders ? 'expand_less' : 'expand_more'}
                </span>
              </div>
            </button>

            {showLocatorFolders && (
              <div id="locator-folder-grid" className="flex flex-col gap-4">
                {loadingLocators ? (
              <div className="py-20 text-center">
                <div className="inline-block h-8 w-8 animate-spin rounded-full border-4 border-solid border-blue-600 border-r-transparent"></div>
                <p className="text-sm text-slate-500 mt-2 font-medium">Loading locators...</p>
              </div>
            ) : filteredLocators.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center shadow-xs">
                <span className="material-symbols-outlined text-4xl text-slate-400 mb-2">folder_off</span>
                <p className="font-bold text-base text-slate-900">No locators found</p>
                <p className="text-sm text-slate-500 mt-1">
                  Try changing your search keywords or check the database.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
                {filteredLocators.map((loc) => {
                  const stats = getLocatorStats(loc)
                  const isFull = loc.available_capacity <= 0
                  return (
                    <article
                      key={loc.id}
                      onClick={() => handleSelectLocator(loc.id)}
                      className={`rounded-2xl p-5 hover:border-blue-500 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between gap-4 group ${
                        stats.expiredCount > 0
                          ? 'bg-red-50 border border-red-300'
                          : 'bg-white border border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-12 h-12 rounded-xl bg-blue-50 text-[#1E3A8A] flex items-center justify-center shrink-0 group-hover:bg-[#1E3A8A] group-hover:text-white transition-colors">
                            <span className="material-symbols-outlined text-2xl">folder</span>
                          </div>
                          <div className="min-w-0">
                            <h4 className="font-mono font-bold text-base text-[#1E3A8A] truncate">
                              {loc.code}
                            </h4>
                            <p className="text-xs text-slate-500 mt-0.5 truncate font-medium">
                              {loc.description || 'Standard Component Rack'}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {stats.expiredCount > 0 ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 font-semibold text-xs flex items-center gap-1">
                            <span className="material-symbols-outlined text-sm">close</span>
                            {stats.expiredCount} MD
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold text-xs flex items-center gap-1">
                            <span className="material-symbols-outlined text-sm">check_circle</span>
                            Safe
                          </span>
                        )}
                        {stats.manualCount > 0 && (
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold text-xs flex items-center gap-1">
                            <span className="material-symbols-outlined text-sm">edit_note</span>
                            {stats.manualCount} manual
                          </span>
                        )}
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-mono text-xs font-semibold ${
                            isFull
                              ? 'bg-red-100 text-red-700 border border-red-200'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {formatNumber(loc.used_capacity)} / {formatNumber(loc.max_capacity)}
                        </span>
                        {isFull && (
                          <span className="px-2 py-0.5 rounded-full bg-red-600 text-white font-bold text-[10px] uppercase">
                            Full
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800 font-semibold text-xs font-mono">
                            {stats.count} items
                          </span>
                          <span className="font-mono text-xs text-slate-600 font-semibold">
                            {formatNumber(stats.totalQty)} pcs
                          </span>
                        </div>
                        <span className="text-xs font-bold text-[#1E3A8A] flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                          Open
                          <span className="material-symbols-outlined text-base">chevron_right</span>
                        </span>
                      </div>
                    </article>
                  )
                })}
              </div>
                )}
              </div>
            )}
          </section>
        )}

        {activeLocatorId && activeLocator && (
          <section id="split-detail-section" aria-label="Locator and Item Details" className="grid grid-cols-12 gap-6 items-start">
            <div className="col-span-12 lg:col-span-4 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col shadow-xs">
              <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/50">
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-sm text-slate-900">Locator List</h3>
                  <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-mono font-semibold">
                    {locators.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectLocator(null)}
                  className="text-xs font-bold text-[#1E3A8A] hover:underline flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-sm">grid_view</span>
                  <span>Grid View</span>
                </button>
              </div>

              <div className="divide-y divide-slate-100 max-h-[700px] overflow-y-auto">
                {filteredLocators.map((loc) => {
                  const stats = getLocatorStats(loc)
                  const isActive = activeLocatorId === loc.id
                  const isFull = loc.available_capacity <= 0
                  return (
                    <div
                      key={loc.id}
                      onClick={() => handleSelectLocator(loc.id)}
                      className={`p-4 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#1E3A8A] text-white shadow-xs'
                          : 'hover:bg-slate-50 text-slate-900'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <span className="material-symbols-outlined text-xl">
                            {isActive ? 'folder_open' : 'folder'}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-sm block truncate">
                            {loc.code}
                          </span>
                          <p
                            className={`text-xs truncate font-medium mt-0.5 ${
                              isActive ? 'text-blue-100' : 'text-slate-500'
                            }`}
                          >
                            {loc.description || 'Standard Component Rack'}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold ${
                                isActive ? 'bg-white/25 text-white' : 'bg-blue-50 text-blue-800'
                              }`}
                            >
                              {stats.count} items
                            </span>
                            <span
                              className={`font-mono text-[11px] font-semibold ${
                                isActive ? 'text-blue-100' : 'text-slate-500'
                              }`}
                            >
                              {formatNumber(loc.used_capacity)} / {formatNumber(loc.max_capacity)}
                            </span>
                            {isFull && (
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                  isActive ? 'bg-red-500 text-white' : 'bg-red-600 text-white'
                                }`}
                              >
                                Full
                              </span>
                            )}
                            {stats.expiredCount > 0 ? (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-0.5 ${
                                  isActive ? 'bg-red-500 text-white' : 'bg-red-100 text-red-700'
                                }`}
                              >
                                <span className="material-symbols-outlined text-xs">close</span>
                                {stats.expiredCount} MD
                              </span>
                            ) : (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-0.5 ${
                                  isActive ? 'bg-emerald-500/30 text-white' : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                <span className="material-symbols-outlined text-xs">check_circle</span>
                                Safe
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="col-span-12 lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col shadow-xs">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-4 bg-slate-50/30 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#1E3A8A] flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-2xl">folder_open</span>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-mono font-bold text-lg text-[#1E3A8A] truncate">
                        {activeLocator.code}
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 font-mono text-xs font-semibold">
                        {filteredActiveItems.length} items
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full font-mono text-xs font-semibold ${
                          activeLocator.available_capacity <= 0
                            ? 'bg-red-100 text-red-700 border border-red-200'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        Capacity: {formatNumber(activeLocator.used_capacity)} /{' '}
                        {formatNumber(activeLocator.max_capacity)}
                      </span>
                      {activeLocator.available_capacity <= 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-red-600 text-white font-bold text-[10px] uppercase">
                          Full
                        </span>
                      )}
                      {filteredActiveItems.filter(checkIsExpired).length > 0 ? (
                        <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 font-semibold text-xs inline-flex items-center gap-1">
                          <span className="material-symbols-outlined text-sm">close</span>
                          {filteredActiveItems.filter(checkIsExpired).length} MD
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold text-xs inline-flex items-center gap-1">
                          <span className="material-symbols-outlined text-sm">check_circle</span>
                          Safe
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 truncate font-medium mt-0.5">
                      Showing all items in locator folder {activeLocator.code}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectLocator(null)}
                  aria-label="Close item panel"
                  className="w-9 h-9 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-100 flex items-center justify-center transition"
                >
                  <span className="material-symbols-outlined text-lg">close</span>
                </button>
              </div>

              <div
                ref={itemsVirtual.containerRef}
                onScroll={itemsVirtual.onScroll}
                className="overflow-auto max-h-[640px]"
              >
                <table className="w-full table-fixed text-left border-collapse">
                  <thead className="sticky top-0 z-10 bg-white">
                    <tr className="bg-slate-50/80 border-b border-slate-200/80">
                      <th className="py-3 pl-5 pr-3 text-xs font-bold text-slate-500 uppercase tracking-wider">
                        Locator
                      </th>
                      <th className="py-3 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider">
                        Item Name
                      </th>
                      <th className="py-3 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider">
                        Unique ID
                      </th>
                      <th className="py-3 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">
                        Quantity
                      </th>
                      <th className="py-3 pl-3 pr-5 text-xs font-bold text-slate-500 uppercase tracking-wider">
                        Scan Time
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loadingItems ? (
                      <tr>
                        <td colSpan={5} className="py-14 text-center">
                          <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-solid border-blue-600 border-r-transparent"></div>
                          <p className="text-xs text-slate-500 mt-2 font-medium">Loading items...</p>
                        </td>
                      </tr>
                    ) : filteredActiveItems.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-14 text-center">
                          <span className="material-symbols-outlined text-4xl text-slate-300 mb-2">
                            inventory_2
                          </span>
                          <p className="font-bold text-sm text-slate-900">No items found</p>
                          <p className="text-xs text-slate-500 mt-1">
                            No items in this locator yet or no matching results.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      <>
                        {itemsVirtual.padTop > 0 && (
                          <tr aria-hidden="true" style={{ height: itemsVirtual.padTop, borderTopWidth: 0 }}>
                            <td colSpan={5} style={{ padding: 0 }} />
                          </tr>
                        )}
                        {filteredActiveItems.slice(itemsVirtual.start, itemsVirtual.end).map((item) => {
                          const itemExpired = checkIsExpired(item)
                          const isManual = checkIsManual(item)

                          return (
                            <tr
                              key={item.id}
                              className={`transition-colors ${
                                itemExpired ? 'bg-red-50 hover:bg-red-100/70' : 'hover:bg-slate-50/70'
                              }`}
                            >
                              <td className="py-3.5 pl-5 pr-3 whitespace-nowrap">
                                <span className="px-2.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono text-xs font-bold text-[#1E3A8A]">
                                  {activeLocator.code}
                                </span>
                              </td>

                              <td className="py-3.5 px-3 whitespace-nowrap">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`font-bold text-sm ${
                                      itemExpired ? 'text-red-800' : 'text-slate-900'
                                    }`}
                                  >
                                    {item.item_name}
                                  </span>
                                  {itemExpired && (
                                    <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 font-bold text-[10px] tracking-wide">
                                      {EXPIRED_LABEL}
                                    </span>
                                  )}
                                  {isManual && (
                                    <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold text-[10px]">
                                      Manual
                                    </span>
                                  )}
                                </div>
                              </td>

                              <td className="py-3.5 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                                {item.unique_id ?? '-'}
                              </td>

                              <td className="py-3.5 px-3 text-right whitespace-nowrap">
                                <span
                                  className={`px-2.5 py-0.5 rounded-full font-mono text-xs font-bold ${
                                    itemExpired
                                      ? 'bg-red-100 text-red-800 border border-red-300'
                                      : 'bg-blue-100 text-blue-800'
                                  }`}
                                >
                                  {formatNumber(item.qty)} pcs
                                </span>
                              </td>

                              <td className="py-3.5 pl-3 pr-5 text-xs text-slate-500 font-mono whitespace-nowrap">
                                {formatTime(item.created_at)}
                              </td>
                            </tr>
                          )
                        })}
                        {itemsVirtual.padBottom > 0 && (
                          <tr aria-hidden="true" style={{ height: itemsVirtual.padBottom, borderTopWidth: 0 }}>
                            <td colSpan={5} style={{ padding: 0 }} />
                          </tr>
                        )}
                      </>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-500 font-medium">
                  Showing {filteredActiveItems.length} items
                </span>
                <span className="font-mono font-bold text-[#1E3A8A]">
                  Total:{' '}
                  {formatNumber(
                    filteredActiveItems.reduce((sum, it) => sum + (it.qty || 0), 0)
                  )}{' '}
                  pcs
                </span>
              </div>
            </div>
          </section>
        )}
      </main>
    </>
  )
}
