import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityDonut,
  ActivityTrend,
} from '../../components/MonitoringCharts'
import {
  getInventoryTotals,
  getLocatorSummaries,
  getMonitoringEvents,
  type InventoryTotals,
  type LocatorSummary,
  type MonitoringEventRow,
} from '../../lib/api'
import { exportToExcel } from '../../lib/exportExcel'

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
  // Data states
  const [locators, setLocators] = useState<LocatorSummary[]>([])
  const [inventoryTotals, setInventoryTotals] = useState<InventoryTotals | null>(null)
  const [monitoringEvents, setMonitoringEvents] = useState<MonitoringEventRow[]>([])
  const [loadingMonitoring, setLoadingMonitoring] = useState(true)
  const [hasLoadedMonitoring, setHasLoadedMonitoring] = useState(false)
  const [hoveredEventType, setHoveredEventType] = useState<EventType | null>(null)
  const [isExporting, setIsExporting] = useState(false)
  const [lastSyncTime, setLastSyncTime] = useState<string>('')
  const [rangeFrom, setRangeFrom] = useState(defaultFrom)
  const [rangeTo, setRangeTo] = useState(defaultTo)
  const [shiftFilter, setShiftFilter] = useState<'all' | '1' | '2' | '3'>('all')

  // UI state
  const [toast, setToast] = useState<{ title: string; desc: string } | null>(null)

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

  // Load all locator summaries (initial load)
  const loadData = useCallback(async () => {
    try {
      const [locSummary, invTotals] = await Promise.all([
        getLocatorSummaries(),
        getInventoryTotals(),
      ])
      setLocators(locSummary)
      setInventoryTotals(invTotals)
      updateSyncTimestamp()
    } catch (err: unknown) {
      console.error('Failed to load data:', err)
      showToast('Failed to Load Data', err instanceof Error ? err.message : 'Database connection error.')
    }
  }, [showToast])

  useEffect(() => {
    void loadData()
  }, [loadData])

  // Lightweight refresh used by polling: summary only, no full item list.
  const refreshSummaries = useCallback(async () => {
    try {
      const [locSummary, invTotals] = await Promise.all([
        getLocatorSummaries(),
        getInventoryTotals(),
      ])
      setLocators(locSummary)
      setInventoryTotals(invTotals)
      updateSyncTimestamp()
    } catch (err: unknown) {
      console.error('Failed to refresh locator summaries:', err)
    }
  }, [])

  const loadMonitoring = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent)
    if (!silent) setLoadingMonitoring(true)
    try {
      const rows = await getMonitoringEvents({ from: rangeFrom, to: rangeTo })
      setMonitoringEvents(rows)
    } catch (err: unknown) {
      console.error('Failed to load monitoring data:', err)
      if (!silent) {
        showToast(
          'Failed to Load Monitoring',
          err instanceof Error ? err.message : 'Database connection error.'
        )
      }
    } finally {
      setHasLoadedMonitoring(true)
      if (!silent) setLoadingMonitoring(false)
    }
  }, [rangeFrom, rangeTo, showToast])

  useEffect(() => {
    void loadMonitoring()
  }, [loadMonitoring])

  // Polling: refresh monitoring + summary while the tab is visible.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      void loadMonitoring({ silent: true })
      void refreshSummaries()
    }

    const interval = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)

    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [loadMonitoring, refreshSummaries])

  const statsSummary = useMemo(() => {
    let totalItems = 0
    let totalQty = 0
    let expiredCount = 0
    for (const loc of locators) {
      totalItems += loc.item_count
      totalQty += loc.total_qty
      expiredCount += loc.expired_count
    }
    return {
      totalLocators: locators.length,
      totalItems,
      totalQty: inventoryTotals ? inventoryTotals.total_qty : totalQty,
      expiredCount,
    }
  }, [locators, inventoryTotals])

  const filteredEvents = useMemo(() => {
    if (shiftFilter === 'all') return monitoringEvents
    const shift = Number(shiftFilter)
    return monitoringEvents.filter((row) => row.shift === shift)
  }, [monitoringEvents, shiftFilter])

  const donutSeries = useMemo(() => {
    return EVENT_ORDER.map((type) => ({
      name: type,
      value: filteredEvents
        .filter((row) => row.event_type === type)
        .reduce((sum, row) => sum + row.total_qty, 0),
      color: EVENT_COLORS[type],
    }))
  }, [filteredEvents])

  const hasDonutActivity = useMemo(
    () => donutSeries.some((entry) => entry.value > 0),
    [donutSeries]
  )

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

  const handleExportExcel = async () => {
    setIsExporting(true)
    try {
      await exportToExcel()
      showToast(
        'Excel Downloaded',
        `Successfully exported ${locators.length} locators and ${statsSummary.totalItems} items.`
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
        <section aria-label="Warehouse Summary" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xs">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500">Total Locators</p>
              <div className="flex items-center gap-1.5 mt-1">
                <p className="text-2xl font-bold text-[#1E3A8A] font-mono">
                  {statsSummary.totalLocators}
                </p>
                {lastSyncTime && (
                  <span className="text-[10px] text-slate-400 font-mono">({lastSyncTime})</span>
                )}
              </div>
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

            {loadingMonitoring && !hasLoadedMonitoring ? (
              <ActivityDonut
                data={donutSeries}
                formatNumber={formatNumber}
                isLoading
              />
            ) : !hasDonutActivity && hasLoadedMonitoring && !loadingMonitoring ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12 text-center animate-fade-in">
                <span className="material-symbols-outlined text-4xl text-slate-300">donut_large</span>
                <p className="text-sm font-semibold text-slate-600 mt-2">No activity for this period</p>
                <p className="text-xs text-slate-400">Adjust the date range or shift filter.</p>
              </div>
            ) : (
              <ActivityDonut
                data={donutSeries}
                formatNumber={formatNumber}
                isLoading={loadingMonitoring}
                activeKey={hoveredEventType}
                onHoverChange={(key) => setHoveredEventType(key as EventType | null)}
              />
            )}

            <div className="grid grid-cols-5 gap-1.5 mt-2">
              {EVENT_ORDER.map((type) => {
                const isActive = hoveredEventType === type
                const isDimmed = hoveredEventType !== null && !isActive
                return (
                  <button
                    key={type}
                    type="button"
                    onMouseEnter={() => setHoveredEventType(type)}
                    onMouseLeave={() => setHoveredEventType(null)}
                    className={`rounded-lg px-1.5 py-2 text-center transition-all duration-200 ${
                      isActive
                        ? 'bg-slate-100 ring-1 ring-slate-300 shadow-xs -translate-y-0.5'
                        : 'bg-slate-50 hover:bg-slate-100'
                    } ${isDimmed ? 'opacity-55' : 'opacity-100'}`}
                  >
                    <span
                      className="mx-auto mb-1 block h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: EVENT_COLORS[type] }}
                    />
                    <p className="text-[10px] font-bold text-slate-500">{type}</p>
                    <p className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                      {formatNumber(monitoringTotals[type])}
                    </p>
                  </button>
                )
              })}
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
              isLoading={loadingMonitoring}
            />
          </div>
        </section>

      </main>
    </>
  )
}
