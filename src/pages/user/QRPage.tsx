import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { CrispQRCode } from '../../components/CrispQRCode'
import { LinearBarcode } from '../../components/LinearBarcode'
import {
  getItemsByLocator,
  getLocatorById,
  getPartsMaster,
  type Item,
} from '../../lib/api'
import {
  EXPIRED_LABEL,
  formatMdMonth,
  getMdDate,
  isExpired,
} from '../../lib/md'
import { useToday } from '../../hooks/useToday'
import { useThermalPrint } from '../../hooks/useThermalPrint'
import { generateLabelUnique } from '../../lib/label'
import { QrThermalPrintRoot } from '../../components/QrThermalPrintRoot'
import { ProfileButton } from '../../components/ProfileDrawer'

interface GalleryState {
  items: Item[]
  locatorCode: string
}

function buildQrPayload(item: Item, unique: string): string {
  const part = item.item_name.trim()
  return `${part}.${item.qty}.${unique}`
}

function makeUniqueMap(items: Item[]): Record<string, string> {
  const used = new Set<string>()
  const map: Record<string, string> = {}
  for (const item of items) {
    const unique = generateLabelUnique(used)
    used.add(unique)
    map[item.id] = unique
  }
  return map
}

export function QRPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const snapshot = location.state as GalleryState | null
  const today = useToday()

  const [items, setItems] = useState<Item[]>(snapshot?.items ?? [])
  const [locatorCode, setLocatorCode] = useState(snapshot?.locatorCode ?? '')
  const [uniqueById, setUniqueById] = useState<Record<string, string>>(() =>
    makeUniqueMap(snapshot?.items ?? [])
  )
  const [bomParts, setBomParts] = useState<Set<string>>(new Set())
  const [isLoading, setIsLoading] = useState(!snapshot?.items)
  const [error, setError] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [printNotice, setPrintNotice] = useState<string | null>(null)
  const { print, job } = useThermalPrint()

  const scrollerRef = useRef<HTMLDivElement>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const targetIndexRef = useRef(0)
  const scrollSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (snapshot?.items) return
    let isCurrent = true

    async function load() {
      if (!id) return
      try {
        const [locator, list] = await Promise.all([
          getLocatorById(id),
          getItemsByLocator(id),
        ])
        if (!isCurrent) return
        if (!locator) {
          setError('Locator not found')
          return
        }
        setLocatorCode(locator.code)
        setUniqueById(makeUniqueMap(list))
        setItems(list)
      } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
        if (isCurrent) setError(err?.message || 'Failed to load QR')
      } finally {
        if (isCurrent) setIsLoading(false)
      }
    }

    load()
    return () => {
      isCurrent = false
    }
  }, [id, snapshot])

  useEffect(() => {
    let isCurrent = true
    getPartsMaster()
      .then((parts) => {
        if (!isCurrent) return
        setBomParts(new Set(parts.map((part) => part.part.trim().toUpperCase())))
      })
      .catch(() => {
        if (isCurrent) setBomParts(new Set())
      })
    return () => {
      isCurrent = false
    }
  }, [])

  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null
    let cancelled = false

    const requestLock = async () => {
      if (cancelled || typeof navigator.wakeLock === 'undefined') return
      try {
        sentinel = await navigator.wakeLock.request('screen')
      } catch {
        sentinel = null
      }
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') requestLock()
    }

    requestLock()
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', handleVisibility)
      sentinel?.release().catch(() => { })
    }
  }, [])

  const goTo = useCallback(
    (index: number) => {
      const scroller = scrollerRef.current
      if (!scroller || items.length === 0) return
      const next = Math.max(0, Math.min(items.length - 1, index))
      targetIndexRef.current = next
      setActiveIndex(next)
      scroller.scrollTo({ left: next * scroller.clientWidth, behavior: 'smooth' })
    },
    [items.length]
  )

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0]
    touchStartRef.current = { x: touch.clientX, y: touch.clientY }
  }

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current
    touchStartRef.current = null
    if (!start) return
    const touch = event.changedTouches[0]
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      goTo(targetIndexRef.current + (dx < 0 ? 1 : -1))
    }
  }

  const handleScroll = () => {
    const scroller = scrollerRef.current
    if (!scroller || scroller.clientWidth === 0) return
    if (scrollSyncTimerRef.current) clearTimeout(scrollSyncTimerRef.current)
    scrollSyncTimerRef.current = setTimeout(() => {
      const index = Math.round(scroller.scrollLeft / scroller.clientWidth)
      targetIndexRef.current = index
      setActiveIndex(index)
    }, 150)
  }

  useEffect(() => {
    return () => {
      if (scrollSyncTimerRef.current) clearTimeout(scrollSyncTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight' || event.key === 'Enter') {
        event.preventDefault()
        goTo(targetIndexRef.current + 1)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        goTo(targetIndexRef.current - 1)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [goTo])

  const handlePrint = useCallback(async () => {
    setPrintNotice(null)
    const freshUniques = makeUniqueMap(items)
    setUniqueById(freshUniques)

    let skipped = 0
    const printable = items.map((item) => {
      const inBom =
        bomParts.size === 0 || bomParts.has(item.item_name.trim().toUpperCase())
      if (!inBom) skipped += 1

      const mdDate = getMdDate(item, today)
      const unique = freshUniques[item.id]
      return {
        item_name: item.item_name,
        qty: item.qty,
        unique_id: !inBom ? null : unique,
        payload: !inBom ? undefined : buildQrPayload(item, unique),
        md_label: mdDate ? formatMdMonth(mdDate) : null,
        expired: isExpired(item, today),
      }
    })
    const started = await print({ locatorCode, labelSize: '80x80', items: printable })
    if (!started) {
      setPrintNotice('No items with printable QR codes available.')
    } else if (skipped > 0) {
      setPrintNotice(`${skipped} item(s) skipped because they are not listed in the BOM.`)
    }
  }, [items, locatorCode, print, today, bomParts])

  const handleBack = () => {
    if (id) navigate(`/locators/${id}${location.search}`)
    else navigate('/locators')
  }

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-white">
        <span className="material-symbols-rounded animate-spin text-3xl text-primary-600">
          progress_activity
        </span>
      </div>
    )
  }

  if (error || items.length === 0) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-white p-6 text-center">
        <span className="material-symbols-rounded text-4xl text-ink-muted">
          qr_code_2
        </span>
        <h2 className="mt-2 text-sm font-bold text-ink">
          {error || 'No Items Available for QR Labels'}
        </h2>
        <button type="button" onClick={handleBack} className="btn-primary mt-4">
          Back
        </button>
      </div>
    )
  }

  return (
    <div
      className="flex min-h-screen select-none flex-col bg-[#F8FAFC]"
      style={{
        touchAction: 'pan-y',
        overscrollBehavior: 'contain',
        WebkitTouchCallout: 'none',
      }}
    >
      {/* Top App Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white px-3 py-3">
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={handleBack}
              aria-label="Back"
              title="Back to item list"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#0F172A] active:bg-[#F8FAFC]"
            >
              <span className="material-symbols-rounded text-xl">arrow_back</span>
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold text-[#0F172A]">
                QR Labels
              </h1>
              <p className="truncate font-mono text-[11px] font-medium text-[#1E3A8A]">
                Locator: {locatorCode}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              aria-label="Print Thermal"
              title="Print labels to thermal printer"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#1E3A8A] active:bg-[#F8FAFC]"
            >
              <span className="material-symbols-rounded text-xl">print</span>
            </button>
            <span className="rounded-full bg-[#DBEAFE] px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-[#1E3A8A] whitespace-nowrap">
              {activeIndex + 1} / {items.length}
            </span>
            <ProfileButton />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 py-3.5">
        {printNotice && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
            {printNotice}
          </div>
        )}
        {/* Compact Locator Barcode Card (fixed above QR gallery) */}
        <section
          aria-label="Locator Barcode"
          className="flex shrink-0 flex-col items-center gap-2 rounded-xl border border-[#CBD5E1] bg-white px-4 py-3"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#475569]">
              Locator Barcode
            </span>
            <span className="font-mono text-sm font-semibold text-[#1E3A8A]">
              {locatorCode}
            </span>
          </div>

          <div className="flex w-full justify-center overflow-hidden">
            <LinearBarcode
              value={locatorCode}
              height={52}
              displayValue={false}
              margin={2}
              className="h-14 w-64 max-w-full"
            />
          </div>
        </section>

        {/* Swipeable Item QR Code Carousel */}
        <div
          ref={scrollerRef}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onScroll={handleScroll}
          className="flex w-full snap-x snap-mandatory overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]"
        >
          {items.map((item) => {
            const expired = isExpired(item, today)
            const mdDateValue = getMdDate(item, today)
            const qrPayload = buildQrPayload(
              item,
              uniqueById[item.id] ?? item.id
            )

            return (
              <section
                key={item.id}
                aria-label="QR Code Item"
                className="w-full shrink-0 snap-start"
              >
                <div
                  className={`flex flex-col items-center gap-3.5 rounded-xl border p-4 ${expired
                      ? 'border-red-300 bg-red-50'
                      : 'border-[#CBD5E1] bg-white'
                    }`}
                >
                  {expired && (
                    <div className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-100 px-3 py-1.5 text-xs font-bold text-red-700">
                      <span className="material-symbols-rounded text-base">
                        warning
                      </span>
                      {EXPIRED_LABEL}
                    </div>
                  )}

                  <div className="flex aspect-square w-52 items-center justify-center rounded-lg bg-white p-1.5 sm:w-56">
                    <CrispQRCode
                      payload={qrPayload}
                      className="h-full w-full"
                    />
                  </div>

                  {/* Item Label, Code & Qty Pill */}
                  <div className="flex w-full items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3">
                    <div className="min-w-0">
                      <h2
                        className={`truncate text-lg font-semibold leading-tight ${expired ? 'text-red-800' : 'text-[#0F172A]'
                          }`}
                      >
                        {item.item_name}
                      </h2>
                      <p className="truncate font-mono text-[11px] font-medium text-[#475569]">
                        {qrPayload}
                      </p>
                      {mdDateValue && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[10px] font-medium text-[#475569]">
                            MD: {formatMdMonth(mdDateValue)}
                          </span>
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 whitespace-nowrap rounded-full bg-[#DBEAFE] px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-[#1E3A8A]">
                      {item.qty.toLocaleString('en-US')} pcs
                    </span>
                  </div>
                </div>
              </section>
            )
          })}
        </div>

        {/* Subtle Swipe Indicator */}
        <div className="flex flex-col items-center gap-2 pt-1">
          {items.length > 1 && (
            <div className="flex items-center gap-2" aria-label="Page indicator">
              {items.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => goTo(idx)}
                  aria-label={`QR ${idx + 1}`}
                  className={`h-2.5 w-2.5 rounded-full transition-colors ${idx === activeIndex ? 'bg-[#1E3A8A]' : 'bg-[#CBD5E1]'
                    }`}
                />
              ))}
            </div>
          )}
          <p className="text-xs text-[#475569]">
            Swipe to see next QR
          </p>
        </div>
      </main>

      <QrThermalPrintRoot job={job} />
    </div>
  )
}
