import { useEffect, useState, useRef, useCallback, useMemo } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { Html5Qrcode } from 'html5-qrcode'
import {
  getAllLocators,
  getLocatorById,
  getItemsByLocator,
  getPartsMaster,
  createItem,
  findActiveItemByUnique,
  relocateItem,
  type Locator,
  type Item,
} from '../../lib/api'
import {
  formatScan,
  parseDirective,
  parseScan,
  type ParsedScan,
} from '../../lib/parser'
import {
  EXPIRED_LABEL,
  formatMdMonth,
  getMdDate,
  isExpired,
  toIsoDate,
} from '../../lib/md'
import { useOnlineStatus } from '../../hooks/useOnlineStatus'
import { useToday } from '../../hooks/useToday'
import { useAuth } from '../../contexts/AuthContext'
import { useDesktopOperator } from '../../contexts/DesktopOperatorContext'
import { DesktopOperatorPopup } from '../../components/DesktopOperatorPopup'
import { ScanInputBar } from '../../components/ScanInputBar'
import { LocatorSwitcher } from '../../components/LocatorSwitcher'
import { playSuccessBeep, playErrorTone, playDuplicateBuzz } from '../../lib/audio'

type PendingEntry = {
  kind: 'scan'
  tempId: string
  requestId: string
  locatorId: string
  scan: ParsedScan
  mdDate: string | null
  timestamp: number
  errorMsg?: string
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

function isTransientSyncError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  const msg =
    err instanceof Error
      ? err.message
      : String((err as { message?: string })?.message ?? '')
  return /failed to fetch|networkerror|network request failed|load failed|timeout|timed out|503|502|504|temporar|connection/i.test(
    msg
  )
}

export function LocatorPage() {
  const { id } = useParams<{ id: string }>()
  const [allLocators, setAllLocators] = useState<Locator[]>([])
  const [isLocatorsLoading, setIsLocatorsLoading] = useState(true)
  const [knownParts, setKnownParts] = useState<string[]>([])

  useEffect(() => {
    let isCurrent = true
    getAllLocators()
      .then((list) => {
        if (isCurrent) setAllLocators(list)
      })
      .catch(() => {})
      .finally(() => {
        if (isCurrent) setIsLocatorsLoading(false)
      })
    return () => {
      isCurrent = false
    }
  }, [])

  useEffect(() => {
    let isCurrent = true
    getPartsMaster()
      .then((parts) => {
        if (isCurrent) setKnownParts(parts.map((part) => part.part))
      })
      .catch(() => {})
    return () => {
      isCurrent = false
    }
  }, [])

  return (
    <LocatorPageContent
      key={id ?? 'missing'}
      id={id}
      allLocators={allLocators}
      isLocatorsLoading={isLocatorsLoading}
      knownParts={knownParts}
    />
  )
}

interface LocatorPageContentProps {
  id: string | undefined
  allLocators: Locator[]
  isLocatorsLoading: boolean
  knownParts: string[]
}

function LocatorPageContent({
  id,
  allLocators,
  isLocatorsLoading,
  knownParts,
}: LocatorPageContentProps) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const mode = searchParams.get('mode') === 'move' ? 'move' : 'in'
  const modeLabel = mode.toUpperCase()
  const isOnline = useOnlineStatus()
  const today = useToday()
  const { user } = useAuth()
  const isDesktop = user?.role === 'user-desktop'
  const {
    mode: sessionMode,
    operator,
    pendingItems,
    isSubmitting: isSubmittingPending,
    submitError,
    startSession,
    clearSession,
    addPendingItem,
    removePendingItem,
    submitPendingItems,
  } = useDesktopOperator()
  const activeOperator = sessionMode === mode ? operator : null
  const needsNik = isDesktop && !activeOperator

  const [locator, setLocator] = useState<Locator | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [isSwitcherOpen, setIsSwitcherOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Scanner state
  const [scanError, setScanError] = useState<{ raw: string; message: string } | null>(null)
  const [scanToast, setScanToast] = useState<{
    kind: 'success' | 'duplicate' | 'info'
    text: string
  } | null>(null)
  const toastTimerRef = useRef<NodeJS.Timeout | null>(null)
  const [justAddedId, setJustAddedId] = useState<string | null>(null)

  // Hardware wedge scanner refs
  const scanInputRef = useRef<HTMLInputElement>(null)
  const lastScanTimeRef = useRef<number>(0)
  const lastScanCodeRef = useRef<string>('')

  // Camera scanner
  const [isCameraActive, setIsCameraActive] = useState(false)
  const html5QrCodeRef = useRef<Html5Qrcode | null>(null)

  // Pending queue for offline / network failure scans
  const storageKey = useMemo(() => `locator_pending_v2_${id}`, [id])
  const [pendingQueue, setPendingQueue] = useState<PendingEntry[]>(() => {
    try {
      const saved =
        localStorage.getItem(`locator_pending_v2_${id}`) ??
        localStorage.getItem(`locator_pending_${id}`)
      if (!saved) return []
      const parsed = JSON.parse(saved) as Array<
        Omit<Partial<PendingEntry>, 'kind'> & { kind?: string; scan?: ParsedScan }
      >
      const entries: PendingEntry[] = []
      for (const entry of parsed) {
        if (!entry.scan) continue
        entries.push({
          kind: 'scan',
          tempId: entry.tempId ?? `legacy_${Date.now()}_${Math.random()}`,
          requestId: entry.requestId ?? createRequestId(),
          locatorId: entry.locatorId ?? id ?? '',
          scan: entry.scan,
          mdDate: entry.mdDate ?? null,
          timestamp: entry.timestamp ?? Date.now(),
          errorMsg: entry.errorMsg,
        })
      }
      return entries
    } catch {
      return []
    }
  })
  const isRetryingRef = useRef(false)

  // Sync pendingQueue to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(pendingQueue))
    } catch (err) {
      console.error('Failed to sync pending queue:', err)
    }
  }, [pendingQueue, storageKey])

  // Load locator details & items
  const loadData = useCallback(async () => {
    if (!id) return
    try {
      setError(null)
      const [locData, itemsData] = await Promise.all([
        getLocatorById(id),
        getItemsByLocator(id),
      ])
      if (!locData) {
        setError('Locator not found')
        return
      }
      setLocator(locData)
      setItems(itemsData)
    } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
      setError(err?.message || 'Failed to load data')
    } finally {
      setIsLoading(false)
    }
  }, [id])

  useEffect(() => {
    loadData()
  }, [loadData])

  const usedCapacity = useMemo(
    () => items.reduce((sum, it) => sum + (it.qty || 0), 0),
    [items]
  )
  const maxCapacity = locator?.max_capacity ?? 10000

  // Auto-retry pending scans when returning online
  useEffect(() => {
    if (isOnline && pendingQueue.length > 0) {
      retryPendingScans()
    }
  }, [isOnline]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep input focused for continuous hardware scanning
  useEffect(() => {
    if (!isCameraActive && !isSwitcherOpen && !needsNik) {
      scanInputRef.current?.focus()
    }
  }, [isCameraActive, isSwitcherOpen, needsNik, items])

  const showScanToast = (kind: 'success' | 'duplicate' | 'info', text: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setScanToast({ kind, text })
    toastTimerRef.current = setTimeout(() => setScanToast(null), 3500)
  }

  const isNetworkFailure = (err: unknown): boolean => isTransientSyncError(err)

  // Handle item scan execution
  const processScan = async (rawInput: string) => {
    if (!id || needsNik) return
    const now = Date.now()
    const trimmed = rawInput.trim()

    // 1 second debounce against double-submit
    if (
      trimmed === lastScanCodeRef.current &&
      now - lastScanTimeRef.current < 1000
    ) {
      return
    }
    lastScanTimeRef.current = now
    lastScanCodeRef.current = trimmed

    setScanError(null)

    const directive = parseDirective(trimmed, knownParts)
    if (directive.kind === 'locator') {
      showScanToast('info', `Locator ${directive.locator} recognized (${modeLabel} mode)`)
      scanInputRef.current?.focus()
      return
    }

    const result = directive.item
      ? ({ ok: true as const, value: directive.item } as const)
      : parseScan(trimmed, knownParts)
    if (!result.ok) {
      playErrorTone()
      setScanError({
        raw: trimmed,
        message: result.error.message,
      })
      return
    }

    const { item_name, qty, unique_id } = result.value
    const uniqueCode = (unique_id ?? formatScan(result.value)).trim().toUpperCase()

    try {
      const existing = await findActiveItemByUnique(uniqueCode)

      if (existing && mode === 'in') {
        playDuplicateBuzz()
        showScanToast(
          'duplicate',
          `${uniqueCode} was already scanned${existing.locatorCode ? ` (${existing.locatorCode})` : ''}`
        )
        return
      }

      if (existing && mode === 'move') {
        if (!existing.itemId || !existing.locatorId || !existing.locatorCode || existing.qty == null) {
          playErrorTone()
          setScanError({
            raw: trimmed,
            message: `${uniqueCode} already has no active stock to move`,
          })
          return
        }
        if (existing.locatorId === id) {
          playDuplicateBuzz()
          showScanToast('duplicate', `${uniqueCode} is already in locator ${existing.locatorCode}`)
          return
        }
        const queuedForThisLocator = isDesktop
          ? pendingItems
              .filter(
                (entry) =>
                  (entry.kind === 'in' && entry.locatorId === id) ||
                  (entry.kind === 'move' && entry.toLocatorId === id)
              )
              .reduce((sum, entry) => sum + entry.qty, 0)
          : 0
        if (usedCapacity + queuedForThisLocator + existing.qty > maxCapacity) {
          playErrorTone()
          setScanError({
            raw: trimmed,
            message: 'Target locator is at full capacity',
          })
          return
        }
        if (isDesktop) {
          if (pendingItems.some((entry) => entry.uniqueCode === uniqueCode)) {
            playDuplicateBuzz()
            showScanToast('duplicate', `${uniqueCode} is already in the queue`)
            return
          }
          addPendingItem({
            id: createRequestId(),
            kind: 'move',
            itemId: existing.itemId,
            fromLocatorCode: existing.locatorCode,
            toLocatorId: id,
            toLocatorCode: locator?.code ?? '',
            part: existing.itemName ?? item_name,
            qty: existing.qty,
            uniqueCode,
          })
          playSuccessBeep()
          showScanToast('success', `${existing.itemName ?? item_name} (${existing.qty} pcs) queued [MOVE]`)
          scanInputRef.current?.focus()
          return
        }
        await relocateItem({
          itemId: existing.itemId,
          toLocatorId: id,
          qty: existing.qty,
          note: `Auto move by scan ${uniqueCode}`,
        })
        playSuccessBeep()
        await loadData()
        showScanToast(
          'success',
          `Moved ${existing.qty} pcs of ${existing.itemName ?? item_name} from ${existing.locatorCode} to ${locator?.code ?? ''}`
        )
        scanInputRef.current?.focus()
        return
      }
    } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
      playErrorTone()
      setScanError({
        raw: trimmed,
        message: err?.message || 'Failed to check unique code',
      })
      return
    }

    const queuedForThisLocator = isDesktop
      ? pendingItems
          .filter(
            (entry) =>
              (entry.kind === 'in' && entry.locatorId === id) ||
              (entry.kind === 'move' && entry.toLocatorId === id)
          )
          .reduce((sum, entry) => sum + entry.qty, 0)
      : 0

    if (usedCapacity + queuedForThisLocator + qty > maxCapacity) {
      playErrorTone()
      setScanError({
        raw: trimmed,
        message: 'Target locator is at full capacity',
      })
      return
    }

    const mdDateValue = getMdDate(
      { item_name, unique_id: unique_id ?? null, md_date: null },
      new Date()
    )
    const mdDate = mdDateValue ? toIsoDate(mdDateValue) : null

    if (isDesktop) {
      if (pendingItems.some((entry) => entry.uniqueCode === uniqueCode)) {
        playDuplicateBuzz()
        showScanToast('duplicate', `${uniqueCode} is already in the queue`)
        return
      }
      addPendingItem({
        id: createRequestId(),
        kind: 'in',
        locatorId: id,
        locatorCode: locator?.code ?? '',
        part: item_name,
        qty,
        uniqueCode,
        mdDate,
        rawDisplay: formatScan(result.value),
      })
      playSuccessBeep()
      showScanToast('success', `${formatScan(result.value)} queued [${modeLabel}]`)
      scanInputRef.current?.focus()
      return
    }

    const requestId = createRequestId()
    try {
      const newItem = await createItem(id, item_name, qty, mdDate, uniqueCode)
      playSuccessBeep()
      // Add row at top (or replace if aggregated into existing row)
      setItems((prev) => [newItem, ...prev.filter((it) => it.id !== newItem.id)])
      setJustAddedId(newItem.id)
      setTimeout(() => setJustAddedId(null), 1200)

      const toastText = newItem.keterangan
        ? `${formatScan(result.value)} (${newItem.keterangan})`
        : `Item ${formatScan(result.value)} Added`
      showScanToast('success', `${toastText} [${modeLabel}]`)
      scanInputRef.current?.focus()
    } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
      playErrorTone()
      if (!isNetworkFailure(err)) {
        setScanError({
          raw: trimmed,
          message: err?.message || 'Failed to save scanned item',
        })
        return
      }
      // Network/timeout: keep scan in offline pending queue for safe retry.
      const pendingItem: Extract<PendingEntry, { kind: 'scan' }> = {
        kind: 'scan',
        tempId: `pending_${Date.now()}_${Math.random()}`,
        requestId,
        locatorId: id,
        scan: result.value,
        mdDate,
        timestamp: Date.now(),
        errorMsg: err?.message || 'Failed to connect to server',
      }
      setPendingQueue((prev) => [pendingItem, ...prev])
    }
  }

  // Retry sending all pending scans
  const retryPendingScans = async () => {
    if (pendingQueue.length === 0 || isRetryingRef.current) return
    isRetryingRef.current = true
    try {
      const queueToProcess = [...pendingQueue]
      const remainingQueue: PendingEntry[] = []
      let droppedCount = 0

      for (const entry of queueToProcess) {
        try {
          const created = await createItem(
            entry.locatorId,
            entry.scan.item_name,
            entry.scan.qty,
            entry.mdDate,
            (entry.scan.unique_id ?? formatScan(entry.scan)).trim().toUpperCase()
          )
          if (created.locator_id === id) {
            setItems((prev) => [created, ...prev.filter((it) => it.id !== created.id)])
          }
        } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
          if (isTransientSyncError(err)) {
            remainingQueue.push({
              ...entry,
              errorMsg: err?.message || 'Failed to resend',
            })
          } else {
            droppedCount += 1
            setScanError({
              raw: formatScan(entry.scan),
              message: err?.message || 'Failed to resend pending item',
            })
          }
        }
      }

      setPendingQueue(remainingQueue)
      if (queueToProcess.length > 0 && remainingQueue.length === 0 && droppedCount === 0) {
        await loadData()
      }
      if (remainingQueue.length === 0 && droppedCount > 0) {
        showScanToast(
          'info',
          `${droppedCount} pending item${droppedCount === 1 ? '' : 's'} removed (rejected by server).`
        )
      }
    } finally {
      isRetryingRef.current = false
    }
  }

  // Camera controls
  const startCamera = async () => {
    setIsCameraActive(true)
    setScanError(null)

    setTimeout(async () => {
      try {
        // If an instance was previously initialized, make sure it's cleared
        if (html5QrCodeRef.current) {
          try {
            if (html5QrCodeRef.current.isScanning) {
              await html5QrCodeRef.current.stop()
            }
            html5QrCodeRef.current.clear()
          } catch {}
          html5QrCodeRef.current = null
        }

        const scanner = new Html5Qrcode('locator-folder-camera')
        html5QrCodeRef.current = scanner
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (decodedText) => {
            processScan(decodedText)
            stopCamera()
          },
          () => {}
        )
      } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
        console.error('Camera start error:', err)
        setIsCameraActive(false)
        setScanError({
          raw: '',
          message: 'Camera could not be accessed. Ensure camera permission is granted.',
        })
      }
    }, 50)
  }

  const stopCamera = async () => {
    if (html5QrCodeRef.current) {
      try {
        if (html5QrCodeRef.current.isScanning) {
          await html5QrCodeRef.current.stop()
        }
        html5QrCodeRef.current.clear()
      } catch (err) {
        console.error(err)
      } finally {
        html5QrCodeRef.current = null
        setIsCameraActive(false)
        scanInputRef.current?.focus()
      }
    } else {
      setIsCameraActive(false)
    }
  }

  useEffect(() => {
    return () => {
      if (html5QrCodeRef.current?.isScanning) {
        html5QrCodeRef.current.stop().catch(() => {})
      }
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-surface-subtle">
        <span className="material-symbols-rounded animate-spin text-3xl text-primary-600">
          progress_activity
        </span>
      </div>
    )
  }

  if (error || !locator) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-surface-subtle p-6 text-center">
        <span className="material-symbols-rounded text-4xl text-danger">error</span>
        <h2 className="mt-2 text-base font-bold text-ink">An Issue Occurred</h2>
        <p className="mt-1 text-xs text-ink-secondary">{error}</p>
        <button
          type="button"
          onClick={() => navigate(`/locators?mode=${mode}`)}
          className="btn-primary mt-4"
        >
          Back to Locator List
        </button>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col bg-surface-subtle pb-24">
      {/* Top Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-border bg-white/95 px-2.5 sm:px-4 py-3 backdrop-blur-sm">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => navigate(`/locators?mode=${mode}`)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-white text-ink hover:bg-surface-muted active:scale-95"
            title="Back to Locator List"
          >
            <span className="material-symbols-rounded text-xl">arrow_back</span>
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <h1 className="truncate font-mono text-sm sm:text-base font-bold text-ink">
                {locator.code}
              </h1>
              <span className="shrink-0 rounded-full bg-primary-50 px-2 py-0.5 text-[10px] font-bold uppercase text-primary-700">
                {modeLabel}
              </span>
              {/* Online Dot */}
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  isOnline ? 'bg-success' : 'bg-danger animate-pulse'
                }`}
                title={isOnline ? 'Online' : 'Offline'}
              />
            </div>
            {locator.description && (
              <p className="mt-0.5 text-[11px] text-ink-secondary line-clamp-1">
                {locator.description}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <LocatorSwitcher
            locators={allLocators}
            currentLocatorId={locator.id}
            isLoading={isLocatorsLoading}
            onSelect={(target) =>
              navigate(`/locators/${target.id}?mode=${mode}`, { replace: true })
            }
            onOpenChange={setIsSwitcherOpen}
            className={isDesktop ? 'w-36 sm:w-60' : 'w-[104px] sm:w-52'}
          />
          <button
            type="button"
            onClick={() => navigate('/?tab=scan-out')}
            className="flex h-10 shrink-0 items-center gap-1 rounded-xl border border-primary-200 bg-primary-50 px-2.5 sm:px-3 text-xs font-bold text-primary-700 hover:bg-primary-100 active:scale-95 transition-colors"
            title="Open Scan OUT"
          >
            <span className="material-symbols-rounded hidden sm:inline text-base">output</span>
            <span>OUT</span>
          </button>
          {/* QR View button (hidden for user-desktop) */}
          {!isDesktop && (
            <button
              type="button"
              onClick={() => navigate(`/locators/${locator.id}/qr?mode=${mode}`)}
              className="flex h-10 shrink-0 items-center gap-1 px-2.5 sm:px-3 rounded-xl border border-border bg-white text-ink-secondary hover:text-ink active:scale-95 text-xs font-semibold"
              title="Open QR Viewer"
              aria-label="Open QR Viewer"
            >
              <span className="material-symbols-rounded text-base">qr_code</span>
              <span className="hidden sm:inline">QR</span>
            </button>
          )}
        </div>
      </header>

      {/* Validation / Scan Error Banner */}
      {scanError && (
        <div className="mx-4 mt-3 rounded-2xl bg-danger-light p-4 border border-danger/30 animate-fade-in">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-2 text-danger font-bold text-sm">
              <span className="material-symbols-rounded text-xl">error</span>
              <span>Scan Validation Error</span>
            </div>
            <button
              type="button"
              onClick={() => setScanError(null)}
              className="text-danger/70 hover:text-danger"
            >
              <span className="material-symbols-rounded text-base">close</span>
            </button>
          </div>
          <p className="mt-1 text-xs text-ink">{scanError.message}</p>
          {scanError.raw && (
            <div className="mt-2 rounded-xl bg-white/70 p-2 font-mono text-[11px] text-ink break-all border border-danger/20">
              Raw: {scanError.raw}
            </div>
          )}
          <p className="mt-1 text-[11px] text-ink-muted">
            Expected format: PART or PART.QTY (1 Part Number = 1 QR Code)
          </p>
        </div>
      )}

      {/* Hidden input keeps the hardware wedge scanner connected (regular users) */}
      {!isDesktop && (
        <input
          ref={scanInputRef}
          type="text"
          inputMode="none"
          autoComplete="off"
          className="fixed -top-96 left-0 opacity-0 pointer-events-none"
          aria-hidden="true"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const value = e.currentTarget.value
              e.currentTarget.value = ''
              if (value.trim()) processScan(value)
            }
          }}
        />
      )}

      {/* Scan result popup */}
      {scanToast && (
        <div
          role="status"
          className={`fixed inset-x-4 top-[70px] z-50 mx-auto max-w-sm animate-fade-in rounded-2xl border p-3.5 text-xs font-semibold shadow-lg ${
            scanToast.kind === 'success'
              ? 'border-success/30 bg-success-light text-success'
              : scanToast.kind === 'duplicate'
              ? 'border-danger/30 bg-danger-light text-danger'
              : 'border-primary/30 bg-primary-50 text-primary-700'
          }`}
        >
          <div className="flex items-start gap-2">
            <span className="material-symbols-rounded text-lg">
              {scanToast.kind === 'success'
                ? 'check_circle'
                : scanToast.kind === 'duplicate'
                ? 'error'
                : 'info'}
            </span>
            <span className="font-mono break-all">{scanToast.text}</span>
          </div>
        </div>
      )}

      {/* Camera viewfinder */}
      <section
        className={`fixed inset-x-0 bottom-[80px] z-40 px-4 ${
          isCameraActive ? 'block' : 'hidden'
        }`}
      >
        <div className="relative overflow-hidden rounded-2xl bg-black p-2 shadow-lg">
          <div id="locator-folder-camera" className="w-full min-h-[220px]" />
          <button
            type="button"
            onClick={stopCamera}
            className="absolute top-3 right-3 rounded-full bg-black/60 p-1.5 text-white backdrop-blur-sm z-10"
          >
            <span className="material-symbols-rounded text-lg">close</span>
          </button>
        </div>
      </section>

      {/* Pending Offline Queue Banner */}
      {pendingQueue.length > 0 && (
        <section className="mx-4 mt-2">
          <div className="rounded-2xl bg-warning-light p-3 border border-warning/30 flex items-center justify-between">
            <div className="flex items-center gap-2 text-warning">
              <span className="material-symbols-rounded text-xl animate-pulse">
                cloud_off
              </span>
              <span className="text-xs font-bold text-ink">
                {pendingQueue.length} items pending sync
              </span>
            </div>
            <button
              type="button"
              onClick={retryPendingScans}
              className="flex items-center gap-1 rounded-xl bg-warning px-3 py-1.5 text-xs font-semibold text-white active:scale-95 shadow-xs"
            >
              <span className="material-symbols-rounded text-sm">sync</span>
              Sync Now
            </button>
          </div>
        </section>
      )}

      {/* Items List */}
      <main className="px-4 pt-2 flex-1">
        <div className="flex items-center justify-between pb-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-ink-secondary">
            Items ({items.length})
          </h2>
        </div>

        {items.length === 0 ? (
          <div className="mt-8 flex flex-col items-center justify-center text-center p-6 rounded-2xl border border-dashed border-[#CBD5E1] bg-white">
            <span className="material-symbols-outlined text-3xl text-[#94A3B8]">
              qr_code_scanner
            </span>
            <h3 className="mt-2 text-sm font-bold text-[#0F172A]">Empty</h3>
          </div>
        ) : (
          <div className="space-y-2.5">
            {items.map((item) => {
              const isJustAdded = item.id === justAddedId
              const expired = isExpired(item, today)
              const mdDateValue = getMdDate(item, today)

              return (
                <div
                  key={item.id}
                  className={`card p-3.5 border transition-all flex items-center justify-between gap-3 ${
                    expired
                      ? '!bg-red-50 !border-red-300 shadow-none'
                      : 'border-border'
                  } ${isJustAdded ? 'animate-flash-green' : ''}`}
                >
                  {/* Details */}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3
                        className={`font-semibold text-sm truncate ${
                          expired ? 'text-red-800' : 'text-ink'
                        }`}
                      >
                        {item.item_name}
                      </h3>
                    </div>
                    <p className="font-mono text-[11px] text-ink-secondary truncate">
                      {item.unique_id ?? 'Canonical Part QR'}
                    </p>
                    {mdDateValue && (
                      <p className="mt-0.5 font-mono text-[10px] text-ink-muted">
                        MD: {formatMdMonth(mdDateValue)}
                      </p>
                    )}
                    {expired && (
                      <p className="mt-1 flex items-center gap-1 rounded-lg bg-red-100 px-2 py-1 text-[11px] font-bold text-red-700 border border-red-200">
                        <span className="material-symbols-rounded text-sm">
                          event_busy
                        </span>
                        {EXPIRED_LABEL}
                      </p>
                    )}
                    {item.user_name && (
                      <p className="mt-0.5 truncate text-[10px] text-ink-muted">
                        By: {item.user_name}
                        {item.user_nik ? ` · ${item.user_nik}` : ''}
                      </p>
                    )}
                  </div>

                  {/* Right: Qty Display & Move Action */}
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold border ${
                        expired
                          ? 'bg-red-100 text-red-800 border-red-300'
                          : 'bg-primary-50 text-primary-700 border-primary-200'
                      }`}
                    >
                      <span className="text-[10px] uppercase font-normal opacity-70">
                        Qty:
                      </span>
                      <span>{item.qty}</span>
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </main>

      {/* Fixed Bottom Action Buttons */}
      <footer className="fixed bottom-0 inset-x-0 z-30 border-t border-border bg-white px-4 py-3 shadow-lg">
        {isDesktop ? (
          <div className="flex flex-col gap-1.5">
            <ScanInputBar
              onScan={processScan}
              placeholder={`Scan item QR (${modeLabel})…`}
              disabled={isSwitcherOpen || needsNik}
            />
            <p className="text-center text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
              Hand scanner aktif · {modeLabel} mode
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={isCameraActive ? stopCamera : startCamera}
              className="btn-secondary w-full"
            >
              <span className="material-symbols-rounded text-lg">photo_camera</span>
              {mode === 'move' ? 'Scan Item QR to Move' : 'Scan QR Code'}
            </button>
          </div>
        )}
      </footer>

      {isDesktop && (
        <DesktopOperatorPopup
          active={isDesktop}
          mode={mode}
          operator={activeOperator}
          items={pendingItems.map((entry) => ({ id: entry.id, part: entry.part, qty: entry.qty }))}
          isSubmitting={isSubmittingPending}
          submitError={submitError}
          canRemoveItems
          onVerified={(op) => startSession(mode, op)}
          onCancelGate={() => navigate('/')}
          onCloseSession={clearSession}
          onRemoveItem={removePendingItem}
          onSubmit={() =>
            void submitPendingItems(async (result) => {
              await loadData()
              if (result.submitted > 0 && result.failed === 0) {
                showScanToast(
                  'success',
                  `${result.submitted} item${result.submitted === 1 ? '' : 's'} submitted [${modeLabel}]`
                )
              }
            })
          }
        />
      )}
    </div>
  )
}
