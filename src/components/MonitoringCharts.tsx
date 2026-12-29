import { useEffect, useMemo, useRef, useState } from 'react'

interface DonutDatum {
  name: string
  value: number
  color: string
}

interface TrendSeries {
  key: string
  color: string
}

type TrendRow = Record<string, string | number> & { date: string }

interface Point {
  x: number
  y: number
}

const EASE_OUT_EXPO = 'cubic-bezier(0.22, 1, 0.36, 1)'

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3
}

function useAnimatedNumber(target: number, durationMs = 520): number {
  const [value, setValue] = useState(target)
  const currentRef = useRef(target)

  useEffect(() => {
    const startVal = currentRef.current
    if (startVal === target) return

    if (prefersReducedMotion()) {
      currentRef.current = target
      setValue(target)
      return
    }

    let rafId = 0
    const startTime = performance.now()

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs)
      const eased = easeOutCubic(progress)
      const next = startVal + (target - startVal) * eased
      currentRef.current = next
      setValue(next)
      if (progress < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        currentRef.current = target
        setValue(target)
      }
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [target, durationMs])

  return value
}

function niceMax(value: number): number {
  if (value <= 0) return 1
  const magnitude = 10 ** Math.floor(Math.log10(value))
  const normalized = value / magnitude
  if (normalized <= 1) return magnitude
  if (normalized <= 2) return 2 * magnitude
  if (normalized <= 5) return 5 * magnitude
  return 10 * magnitude
}

function formatShortDate(date: string): string {
  if (date.length >= 10) return `${date.slice(8, 10)}/${date.slice(5, 7)}`
  return date
}

function formatTooltipDate(date: string): string {
  if (date.length < 10) return date
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ]
  const monthIdx = Number(date.slice(5, 7)) - 1
  const monthLabel = months[monthIdx] ?? date.slice(5, 7)
  return `${date.slice(8, 10)} ${monthLabel} ${date.slice(0, 4)}`
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Fritsch-Carlson monotone cubic Bezier interpolation.
 * Produces smooth curves that never overshoot or dip below the baseline.
 */
function buildSmoothPath(points: Point[], minY: number, maxY: number): string {
  const n = points.length
  if (n < 2) return ''
  if (n === 2) {
    return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)} L ${points[1].x.toFixed(2)} ${points[1].y.toFixed(2)}`
  }

  const dx: number[] = new Array(n - 1)
  const dy: number[] = new Array(n - 1)
  const m: number[] = new Array(n - 1)

  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = points[i + 1].x - points[i].x
    dy[i] = points[i + 1].y - points[i].y
    m[i] = dx[i] === 0 ? 0 : dy[i] / dx[i]
  }

  const tangents: number[] = new Array(n)
  tangents[0] = m[0]
  tangents[n - 1] = m[n - 2]

  for (let i = 1; i < n - 1; i += 1) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0
    } else {
      tangents[i] = (m[i - 1] + m[i]) / 2
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    if (Math.abs(m[i]) < 1e-6) {
      tangents[i] = 0
      tangents[i + 1] = 0
    } else {
      const a = tangents[i] / m[i]
      const b = tangents[i + 1] / m[i]
      const s = a * a + b * b
      if (s > 9) {
        const tau = 3 / Math.sqrt(s)
        tangents[i] = tau * a * m[i]
        tangents[i + 1] = tau * b * m[i]
      }
    }
  }

  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i] / 3
    const cp1x = points[i].x + h
    const cp1y = clamp(points[i].y + tangents[i] * h, minY, maxY)
    const cp2x = points[i + 1].x - h
    const cp2y = clamp(points[i + 1].y - tangents[i + 1] * h, minY, maxY)
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${points[i + 1].x.toFixed(2)} ${points[i + 1].y.toFixed(2)}`
  }

  return d
}

export function ActivityDonut({
  data,
  formatNumber,
  isLoading = false,
  activeKey = null,
  onHoverChange,
}: {
  data: DonutDatum[]
  formatNumber: (value: number) => string
  isLoading?: boolean
  activeKey?: string | null
  onHoverChange?: (key: string | null) => void
}) {
  const [mounted, setMounted] = useState(() => prefersReducedMotion())
  const [localHover, setLocalHover] = useState<string | null>(null)

  useEffect(() => {
    if (mounted) return
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setMounted(true))
    })
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
    }
  }, [mounted])

  const hoveredKey = activeKey ?? localHover
  const total = data.reduce((sum, entry) => sum + entry.value, 0)
  const animatedTotal = useAnimatedNumber(total, 520)

  const radius = 70
  const strokeWidth = 22
  const activeStrokeWidth = 26
  const circumference = 2 * Math.PI * radius

  const activeEntry = hoveredKey
    ? data.find((entry) => entry.name === hoveredKey && entry.value > 0) ?? null
    : null
  const activePercent =
    activeEntry && total > 0 ? Math.round((activeEntry.value / total) * 100) : 0

  const setHover = (key: string | null) => {
    setLocalHover(key)
    onHoverChange?.(key)
  }

  if (isLoading && total === 0) {
    return (
      <div className="h-64 mt-2 flex items-center justify-center">
        <svg
          viewBox="0 0 200 200"
          className="h-full w-full animate-pulse"
          role="img"
          aria-label="Loading activity mix chart"
        >
          <circle
            cx="100"
            cy="100"
            r={radius}
            fill="none"
            stroke="#e2e8f0"
            strokeWidth={strokeWidth}
          />
          <rect x="76" y="88" width="48" height="8" rx="4" fill="#e2e8f0" />
          <rect x="68" y="102" width="64" height="14" rx="4" fill="#cbd5e1" />
        </svg>
      </div>
    )
  }

  let offset = 0

  return (
    <div
      className={`h-64 mt-2 flex items-center justify-center transition-opacity duration-200 ${
        isLoading && total > 0 ? 'opacity-75' : 'opacity-100'
      }`}
    >
      <svg
        viewBox="0 0 200 200"
        className="h-full w-full overflow-visible"
        role="img"
        aria-label="Activity mix donut chart"
      >
        <circle
          cx="100"
          cy="100"
          r={radius}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth={strokeWidth}
        />
        {data.map((entry) => {
          const hasValue = total > 0 && entry.value > 0
          const dash = mounted && total > 0 ? (entry.value / total) * circumference : 0
          const currentOffset = mounted ? offset : 0
          const isHovered = hoveredKey === entry.name && hasValue
          const isDimmed = activeEntry !== null && !isHovered
          const opacity = !hasValue ? 0 : isDimmed ? 0.35 : 1

          const segment = (
            <circle
              key={entry.name}
              cx="100"
              cy="100"
              r={radius}
              fill="none"
              stroke={entry.color}
              strokeWidth={isHovered ? activeStrokeWidth : strokeWidth}
              strokeDasharray={`${dash} ${circumference}`}
              strokeDashoffset={-currentOffset}
              transform="rotate(-90 100 100)"
              className={hasValue ? 'cursor-pointer' : 'pointer-events-none'}
              style={{
                opacity,
                transition: `stroke-dasharray 620ms ${EASE_OUT_EXPO}, stroke-dashoffset 620ms ${EASE_OUT_EXPO}, stroke-width 220ms ${EASE_OUT_EXPO}, opacity 220ms ${EASE_OUT_EXPO}`,
              }}
              onMouseEnter={() => {
                if (hasValue) setHover(entry.name)
              }}
              onMouseLeave={() => setHover(null)}
            >
              <title>{`${entry.name}: ${formatNumber(entry.value)}`}</title>
            </circle>
          )

          offset += dash
          return segment
        })}
        <text
          x="100"
          y="91"
          textAnchor="middle"
          fontSize="10"
          fontWeight="700"
          fill={activeEntry ? activeEntry.color : '#64748b'}
          style={{ transition: `fill 180ms ${EASE_OUT_EXPO}` }}
        >
          {activeEntry ? activeEntry.name : 'Total'}
        </text>
        <text
          x="100"
          y="112"
          textAnchor="middle"
          fontSize="16"
          fontWeight="700"
          fill="#0f172a"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
        >
          {formatNumber(
            activeEntry ? activeEntry.value : Math.round(animatedTotal)
          )}
        </text>
        <text
          x="100"
          y="126"
          textAnchor="middle"
          fontSize="9.5"
          fontWeight="600"
          fill="#94a3b8"
          style={{
            opacity: activeEntry ? 1 : 0,
            transition: `opacity 180ms ${EASE_OUT_EXPO}`,
          }}
        >
          {activeEntry ? `${activePercent}%` : ''}
        </text>
      </svg>
    </div>
  )
}

export function ActivityTrend({
  data,
  series,
  formatNumber,
  isLoading = false,
}: {
  data: TrendRow[]
  series: TrendSeries[]
  formatNumber: (value: number) => string
  isLoading?: boolean
}) {
  const width = 640
  const height = 240
  const padding = { top: 16, right: 16, bottom: 30, left: 48 }
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const baselineY = padding.top + plotHeight

  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [hoveredSeries, setHoveredSeries] = useState<string | null>(null)
  const [lockedSeries, setLockedSeries] = useState<string | null>(null)

  const focusSeries = hoveredSeries ?? lockedSeries

  const dateKey = useMemo(() => data.map((row) => row.date).join('|'), [data])
  const seriesKey = useMemo(() => series.map((entry) => entry.key).join('|'), [series])

  const targetMatrix = useMemo(
    () =>
      series.map((entry) =>
        data.map((row) => Number(row[entry.key] ?? 0))
      ),
    [data, series]
  )

  const targetMax = useMemo(() => {
    const flat = targetMatrix.flat()
    return niceMax(Math.max(0, ...flat))
  }, [targetMatrix])

  const [rendered, setRendered] = useState<{
    values: number[][]
    max: number
  }>(() => {
    if (prefersReducedMotion()) {
      return { values: targetMatrix, max: targetMax }
    }
    return {
      values: targetMatrix.map((row) => row.map(() => 0)),
      max: targetMax,
    }
  })

  const renderedRef = useRef(rendered)
  const prevShapeRef = useRef({ dateKey: '', seriesKey: '' })

  useEffect(() => {
    if (data.length === 0 || series.length === 0) {
      prevShapeRef.current = { dateKey, seriesKey }
      const empty = { values: [], max: 1 }
      renderedRef.current = empty
      setRendered(empty)
      return
    }

    const sameShape =
      prevShapeRef.current.dateKey === dateKey &&
      prevShapeRef.current.seriesKey === seriesKey

    prevShapeRef.current = { dateKey, seriesKey }

    if (prefersReducedMotion()) {
      const snapped = { values: targetMatrix, max: targetMax }
      renderedRef.current = snapped
      setRendered(snapped)
      return
    }

    const startValues = sameShape
      ? renderedRef.current.values
      : targetMatrix.map((row) => row.map(() => 0))
    const wasAllZero = startValues.every((row) => row.every((v) => v <= 0))
    const startMax = sameShape && !wasAllZero ? renderedRef.current.max : targetMax

    let rafId = 0
    const duration = 520
    const startTime = performance.now()

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration)
      const eased = easeOutCubic(progress)

      const nextValues = targetMatrix.map((row, sIdx) =>
        row.map((targetVal, dIdx) => {
          const fromVal = startValues[sIdx]?.[dIdx] ?? 0
          return fromVal + (targetVal - fromVal) * eased
        })
      )
      const nextMax = Math.max(1, startMax + (targetMax - startMax) * eased)
      const snapshot = { values: nextValues, max: nextMax }
      renderedRef.current = snapshot
      setRendered(snapshot)

      if (progress < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        const finalState = { values: targetMatrix, max: Math.max(1, targetMax) }
        renderedRef.current = finalState
        setRendered(finalState)
      }
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [dateKey, seriesKey, targetMatrix, targetMax, data.length, series.length])

  useEffect(() => {
    setHoveredIdx((prev) => (prev !== null && prev >= data.length ? null : prev))
  }, [data.length])

  const safeMax = Math.max(1, rendered.max)
  const xFor = (index: number) =>
    padding.left +
    (data.length <= 1 ? plotWidth / 2 : (index / (data.length - 1)) * plotWidth)
  const yFor = (value: number) =>
    clamp(padding.top + (1 - value / safeMax) * plotHeight, padding.top, baselineY)

  const labelStep = Math.max(1, Math.ceil(data.length / 6))

  if (isLoading && data.length === 0) {
    return (
      <div className="mt-2 h-64 rounded-xl bg-slate-50/70 p-4 flex flex-col justify-between animate-pulse">
        <div className="flex-1 flex flex-col justify-between">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-px w-full bg-slate-200" />
          ))}
        </div>
        <div className="mt-3 flex justify-between">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-2.5 w-10 rounded bg-slate-200" />
          ))}
        </div>
      </div>
    )
  }

  const activeHoveredRow =
    hoveredIdx !== null && data[hoveredIdx] ? data[hoveredIdx] : null
  const tooltipX = hoveredIdx !== null ? xFor(hoveredIdx) : 0
  const tooltipOnLeft = tooltipX > width * 0.62
  const tooltipBoxWidth = 136
  const tooltipBoxHeight = 26 + series.length * 15
  const tooltipLeft = tooltipOnLeft
    ? Math.max(padding.left, tooltipX - tooltipBoxWidth - 10)
    : Math.min(width - padding.right - tooltipBoxWidth, tooltipX + 10)
  const tooltipTop = padding.top + 4

  return (
    <div className="mt-2 relative">
      {/* Thin indeterminate top progress bar during refetch */}
      <div
        className={`pointer-events-none absolute inset-x-0 -top-1 h-[2px] overflow-hidden rounded-full bg-slate-100 transition-opacity duration-200 ${
          isLoading && data.length > 0 ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="progress-bar-indeterminate h-full w-1/3 rounded-full bg-[#1E3A8A]" />
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={`h-64 w-full transition-opacity duration-200 ${
          isLoading && data.length > 0 ? 'opacity-75' : 'opacity-100'
        }`}
        role="img"
        aria-label="Activity trend line chart"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <defs>
          {series.map((entry) => (
            <linearGradient
              key={`grad-${entry.key}`}
              id={`trend-area-${entry.key}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop offset="0%" stopColor={entry.color} stopOpacity={0.18} />
              <stop offset="100%" stopColor={entry.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>

        {Array.from({ length: 5 }, (_, index) => {
          const value = safeMax - (safeMax / 4) * index
          const y = padding.top + (plotHeight / 4) * index
          return (
            <g key={index}>
              <line
                x1={padding.left}
                x2={width - padding.right}
                y1={y}
                y2={y}
                stroke="#e2e8f0"
                strokeDasharray="3 3"
              />
              <text
                x={padding.left - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="#94a3b8"
              >
                {formatNumber(Math.round(value))}
              </text>
            </g>
          )
        })}

        {data.map((row, index) => {
          const show =
            index === 0 || index === data.length - 1 || index % labelStep === 0
          if (!show) return null
          return (
            <text
              key={row.date}
              x={xFor(index)}
              y={height - 8}
              textAnchor="middle"
              fontSize="10"
              fill={hoveredIdx === index ? '#0f172a' : '#94a3b8'}
              fontWeight={hoveredIdx === index ? '700' : '400'}
              style={{ transition: `fill 150ms ${EASE_OUT_EXPO}` }}
            >
              {formatShortDate(row.date)}
            </text>
          )
        })}

        {/* Smooth hover crosshair */}
        <line
          x1={0}
          x2={0}
          y1={padding.top}
          y2={baselineY}
          stroke="#94a3b8"
          strokeWidth={1}
          strokeDasharray="3 3"
          style={{
            transform: `translateX(${tooltipX}px)`,
            opacity: hoveredIdx !== null ? 0.7 : 0,
            transition: `transform 120ms ${EASE_OUT_EXPO}, opacity 150ms ${EASE_OUT_EXPO}`,
          }}
        />

        {/* Smooth curves & optional area fill */}
        {series.map((entry, sIdx) => {
          const seriesValues = rendered.values[sIdx] ?? data.map(() => 0)
          const points: Point[] = data.map((_, dIdx) => ({
            x: xFor(dIdx),
            y: yFor(seriesValues[dIdx] ?? 0),
          }))
          const pathD = buildSmoothPath(points, padding.top, baselineY)
          const isActive = focusSeries === entry.key
          const isDimmed = focusSeries !== null && !isActive
          const areaD =
            pathD && points.length >= 2
              ? `${pathD} L ${points[points.length - 1].x.toFixed(2)} ${baselineY.toFixed(2)} L ${points[0].x.toFixed(2)} ${baselineY.toFixed(2)} Z`
              : ''

          return (
            <g
              key={entry.key}
              style={{
                opacity: isDimmed ? 0.2 : 1,
                transition: `opacity 200ms ${EASE_OUT_EXPO}`,
              }}
            >
              {areaD && (
                <path
                  d={areaD}
                  fill={`url(#trend-area-${entry.key})`}
                  style={{
                    opacity: isActive ? 1 : 0,
                    transition: `opacity 220ms ${EASE_OUT_EXPO}`,
                  }}
                />
              )}
              {pathD && (
                <path
                  d={pathD}
                  fill="none"
                  stroke={entry.color}
                  strokeWidth={isActive ? 2.8 : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  style={{
                    transition: `stroke-width 180ms ${EASE_OUT_EXPO}`,
                  }}
                />
              )}
              {points.map((pt, dIdx) => {
                const isPointHovered = hoveredIdx === dIdx
                const showSingle = data.length === 1
                const r = isPointHovered ? 4.5 : showSingle || isActive ? 3 : 2.2
                return (
                  <circle
                    key={`${entry.key}-${data[dIdx].date}`}
                    cx={pt.x}
                    cy={pt.y}
                    r={r}
                    fill={entry.color}
                    stroke={isPointHovered ? '#ffffff' : 'none'}
                    strokeWidth={isPointHovered ? 2 : 0}
                    style={{
                      transition: `r 150ms ${EASE_OUT_EXPO}`,
                    }}
                  />
                )
              })}
            </g>
          )
        })}

        {/* Hit zones per date column */}
        {data.map((row, index) => {
          const colWidth =
            data.length <= 1 ? plotWidth : plotWidth / (data.length - 1)
          const left =
            data.length <= 1
              ? padding.left
              : Math.max(padding.left, xFor(index) - colWidth / 2)
          const right =
            data.length <= 1
              ? width - padding.right
              : Math.min(width - padding.right, xFor(index) + colWidth / 2)
          return (
            <rect
              key={`hit-${row.date}`}
              x={left}
              y={padding.top}
              width={Math.max(4, right - left)}
              height={plotHeight}
              fill="transparent"
              onMouseEnter={() => setHoveredIdx(index)}
            />
          )
        })}

        {/* Floating tooltip inside SVG */}
        {activeHoveredRow && (
          <g
            className="pointer-events-none"
            style={{
              transform: `translate(${tooltipLeft}px, ${tooltipTop}px)`,
              transition: `transform 120ms ${EASE_OUT_EXPO}`,
            }}
          >
            <rect
              width={tooltipBoxWidth}
              height={tooltipBoxHeight}
              rx={8}
              fill="rgba(15, 23, 42, 0.92)"
            />
            <text
              x={10}
              y={16}
              fontSize="10"
              fontWeight="700"
              fill="#f8fafc"
            >
              {formatTooltipDate(activeHoveredRow.date)}
            </text>
            {series.map((entry, idx) => {
              const rawVal = Number(activeHoveredRow[entry.key] ?? 0)
              const rowY = 31 + idx * 15
              return (
                <g key={`tip-${entry.key}`}>
                  <circle cx={14} cy={rowY - 3.5} r={3} fill={entry.color} />
                  <text x={22} y={rowY} fontSize="10" fill="#cbd5e1" fontWeight="600">
                    {entry.key}
                  </text>
                  <text
                    x={tooltipBoxWidth - 10}
                    y={rowY}
                    textAnchor="end"
                    fontSize="10"
                    fill="#ffffff"
                    fontWeight="700"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
                  >
                    {formatNumber(rawVal)}
                  </text>
                </g>
              )
            })}
          </g>
        )}
      </svg>

      {/* Interactive legend pills */}
      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-600">
        {series.map((entry) => {
          const isLocked = lockedSeries === entry.key
          const isActive = focusSeries === entry.key
          const isDimmed = focusSeries !== null && !isActive
          return (
            <button
              key={entry.key}
              type="button"
              aria-pressed={isLocked}
              onMouseEnter={() => setHoveredSeries(entry.key)}
              onMouseLeave={() => setHoveredSeries(null)}
              onClick={() =>
                setLockedSeries((prev) => (prev === entry.key ? null : entry.key))
              }
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 transition-all duration-150 ${
                isLocked
                  ? 'border-slate-300 bg-slate-100 text-slate-900 shadow-xs'
                  : 'border-transparent bg-transparent hover:bg-slate-100'
              } ${isDimmed ? 'opacity-45' : 'opacity-100'}`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: entry.color }}
              />
              {entry.key}
            </button>
          )
        })}
      </div>
    </div>
  )
}
