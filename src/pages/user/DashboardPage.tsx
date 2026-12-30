import { useState, useRef, useEffect, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Html5Qrcode } from 'html5-qrcode'
import { useAuth } from '../../contexts/AuthContext'
import { useDesktopOperator } from '../../contexts/DesktopOperatorContext'
import { DesktopOperatorPopup } from '../../components/DesktopOperatorPopup'
import {
  getPartsMaster,
  submitOutScanBatch,
} from '../../lib/api'
import { parseScan } from '../../lib/parser'
import { normaliseScanLocator } from '../../lib/scanFlow'
import { createOutScanItem, type OutScanQueueItem } from '../../lib/outScan'
import { playSuccessBeep, playErrorTone, playDuplicateBuzz } from '../../lib/audio'
import { ScanInputBar } from '../../components/ScanInputBar'
import { adminHomePath } from '../../lib/auth'
import { PivotPage } from '../admin/PivotPage'
import { InventoryPage } from '../admin/InventoryPage'


type DashboardTab = 'transactions' | 'scan-out' | 'pivot' | 'inventory' | 'profile'

function parseDashboardTab(value: string | null, staffOnlyTabs = false): DashboardTab {
  if (staffOnlyTabs) {
    if (value === 'inventory' || value === 'inv') return 'inventory'
    if (value === 'profile') return 'profile'
    return 'pivot'
  }
  if (value === 'scan-out' || value === 'out') return 'scan-out'
  if (value === 'pivot') return 'pivot'
  if (value === 'inventory' || value === 'inv') return 'inventory'
  if (value === 'profile') return 'profile'
  return 'transactions'
}

export function DashboardPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user, signOut } = useAuth()
  const isStaff = user?.role === 'staff'
  const isDesktop = user?.role === 'user-desktop'
  const {
    mode: sessionMode,
    operator,
    startSession,
    clearSession,
  } = useDesktopOperator()
  const outOperator = sessionMode === 'out' ? operator : null

  // Redirect admin directly to admin dashboard
  useEffect(() => {
    if (user?.isAdminPc || user?.isAdmin || user?.isSuperAdmin) {
      navigate(adminHomePath(user), { replace: true })
    }
  }, [user, navigate])

  const [activeTab, setActiveTab] = useState<DashboardTab>(() =>
    parseDashboardTab(searchParams.get('tab'), isStaff)
  )

  useEffect(() => {
    const tabParam = searchParams.get('tab')
    if (!tabParam) return
    setActiveTab(parseDashboardTab(tabParam, isStaff))
    const next = new URLSearchParams(searchParams)
    next.delete('tab')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams, isStaff])

  useEffect(() => {
    if (isStaff && activeTab !== 'pivot' && activeTab !== 'inventory' && activeTab !== 'profile') {
      setActiveTab('pivot')
    }
  }, [isStaff, activeTab])

  // ─── STATE SCAN OUT ───────────────────────────────────────────────
  const [queue, setQueue] = useState<OutScanQueueItem[]>([])
  const queueRef = useRef<OutScanQueueItem[]>(queue)
  useEffect(() => {
    queueRef.current = queue
  }, [queue])
  const submittedKeysRef = useRef<Set<string>>(new Set())

  const [isCameraActive, setIsCameraActive] = useState(false)
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [actionFeedback, setActionFeedback] = useState<string | null>(null)

  // Scanner state (Identical to LocatorPage)
  const [scanToast, setScanToast] = useState<{
    kind: 'success' | 'duplicate' | 'error'
    text: string
  } | null>(null)
  const toastTimerRef = useRef<NodeJS.Timeout | null>(null)

  // Hardware wedge scanner refs (Identical to LocatorPage)
  const scanInputRef = useRef<HTMLInputElement>(null)
  const lastScanTimeRef = useRef<number>(0)
  const lastScanCodeRef = useRef<string>('')
  const isProcessingRef = useRef<boolean>(false)

  // Camera scanner ref
  const html5QrCodeRef = useRef<Html5Qrcode | null>(null)
  const scannerContainerId = 'stitch-camera-viewfinder'

  const showScanToast = (kind: 'success' | 'duplicate' | 'error', text: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setScanToast({ kind, text })
    toastTimerRef.current = setTimeout(() => setScanToast(null), 3500)
  }

  // IN / OUT directive input for the PC (user-desktop) role on Transactions.
  const handleTransactionScan = (raw: string) => {
    const directive = normaliseScanLocator(raw)
    if (directive === 'OUT') {
      showScanToast('success', 'OUT - opening Scan OUT')
      setActiveTab('scan-out')
      return
    }
    if (directive === 'IN') {
      navigate('/locators?mode=in')
      return
    }
    playErrorTone()
    showScanToast('error', `Unknown transaction "${raw.trim()}". Scan IN or OUT.`)
  }

  const [knownParts, setKnownParts] = useState<string[]>([])
  const knownPartsRef = useRef<string[]>([])
  useEffect(() => {
    knownPartsRef.current = knownParts
  }, [knownParts])

  useEffect(() => {
    if (isStaff) return
    let isCurrent = true
    getPartsMaster()
      .then((parts) => {
        if (isCurrent) setKnownParts(parts.map((part) => part.part))
      })
      .catch((err: unknown) => {
        if (isCurrent) {
          showScanToast(
            'error',
            err instanceof Error ? err.message : 'Failed to load parts master'
          )
        }
      })
    return () => {
      isCurrent = false
    }
  }, [isStaff])

  // Stop camera on tab switch
  useEffect(() => {
    if (activeTab !== 'scan-out') {
      if (html5QrCodeRef.current?.isScanning) {
        html5QrCodeRef.current.stop().catch(() => { })
      }
      try {
        html5QrCodeRef.current?.clear()
      } catch { }
      html5QrCodeRef.current = null
      setIsCameraActive(false)
    }
  }, [activeTab])

  // Stop camera on unmount
  useEffect(() => {
    return () => {
      if (html5QrCodeRef.current?.isScanning) {
        html5QrCodeRef.current.stop().catch(() => { })
      }
      try {
        html5QrCodeRef.current?.clear()
      } catch { }
      html5QrCodeRef.current = null
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  // Auto dismiss feedback banner
  useEffect(() => {
    if (actionFeedback) {
      const timer = setTimeout(() => setActionFeedback(null), 3000)
      return () => clearTimeout(timer)
    }
  }, [actionFeedback])

  // Keep input focused for continuous hardware scanning on Scan OUT tab (Identical to LocatorPage)
  useEffect(() => {
    if (activeTab === 'scan-out' && !isCameraActive && !isSubmitting && !isLogoutModalOpen) {
      scanInputRef.current?.focus()
    }
  }, [activeTab, isCameraActive, isSubmitting, isLogoutModalOpen, queue])

  // Keep input focused when user clicks anywhere on Scan OUT tab (unless clicking buttons/inputs)
  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      if (activeTab !== 'scan-out' || isCameraActive || isSubmitting || isLogoutModalOpen) return
      const target = e.target as HTMLElement | null
      if (target?.closest('button, a, input, select, textarea, [role="button"]')) return
      scanInputRef.current?.focus()
    }
    window.addEventListener('click', handleGlobalClick)
    return () => window.removeEventListener('click', handleGlobalClick)
  }, [activeTab, isCameraActive, isSubmitting, isLogoutModalOpen])

  // Process Item Scan (Both from wedge scanner & camera). OUT never needs a
  // locator: every scan is queued as an item and the server resolves the
  // source locator from the unique code at submit time.
  const processScanCode = useCallback(async (rawText: string) => {
    const now = Date.now()
    const trimmed = rawText.trim()
    if (!trimmed) return

    if (trimmed === lastScanCodeRef.current && now - lastScanTimeRef.current < 1000) {
      return
    }
    lastScanTimeRef.current = now
    lastScanCodeRef.current = trimmed

    if (isProcessingRef.current) return
    isProcessingRef.current = true

    try {
      const result = parseScan(trimmed, knownPartsRef.current)
      if (!result.ok) {
        playErrorTone()
        showScanToast('error', `Unrecognized scan format: "${trimmed}"`)
        return
      }

      const newItem = createOutScanItem(trimmed, result.value)

      if (submittedKeysRef.current.has(newItem.key)) {
        playDuplicateBuzz()
        showScanToast('duplicate', `${newItem.unique ?? newItem.partCode} was already submitted OUT!`)
        return
      }

      if (queueRef.current.some((queued) => queued.key === newItem.key)) {
        playDuplicateBuzz()
        showScanToast('duplicate', `${newItem.unique ?? newItem.partCode} is already in the queue!`)
        return
      }

      setQueue((prev) => {
        const next = [newItem, ...prev]
        queueRef.current = next
        return next
      })
      playSuccessBeep()
      showScanToast('success', `${newItem.part} (${newItem.qty} pcs) ready to submit`)
    } catch (err: unknown) {
      playErrorTone()
      showScanToast('error', err instanceof Error ? err.message : 'Failed to process scan.')
    } finally {
      isProcessingRef.current = false
      scanInputRef.current?.focus()
    }
  }, [])

  // Camera controls (Identical to LocatorPage system)
  const startCamera = async () => {
    setIsCameraActive(true)

    setTimeout(async () => {
      try {
        // If an instance was previously initialized, make sure it's cleared
        if (html5QrCodeRef.current) {
          try {
            if (html5QrCodeRef.current.isScanning) {
              await html5QrCodeRef.current.stop()
            }
            html5QrCodeRef.current.clear()
          } catch { }
          html5QrCodeRef.current = null
        }

        const scanner = new Html5Qrcode(scannerContainerId)
        html5QrCodeRef.current = scanner
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (decodedText) => {
            processScanCode(decodedText)
            stopCamera()
          },
          () => { }
        )
      } catch (err: any) {
        console.error('Camera start error:', err)
        setIsCameraActive(false)
        playErrorTone()
        showScanToast('error', 'Camera could not be accessed. Ensure camera permission is granted.')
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
      scanInputRef.current?.focus()
    }
  }

  // Remove single item from queue
  const removeItem = (key: string) => {
    setQueue((prev) => prev.filter((item) => item.key !== key))
  }

  // Submit every queued item in a single batch request. Each item resolves
  // the source locator by unique and removes it from that locator. Failed
  // items stay in the queue so the user can retry or remove them.
  const submitOutQueue = async () => {
    const workingQueue = queueRef.current
    if (workingQueue.length === 0 || isSubmitting) return

    setIsSubmitting(true)
    const succeededKeys = new Set<string>()
    const failures: string[] = []

    try {
      const results = await submitOutScanBatch(
        workingQueue.map((item) => ({
          part: item.part,
          qty: item.qty,
          unique: item.unique,
        })),
        isDesktop ? outOperator?.nik : undefined
      )

      for (const result of results) {
        const item = workingQueue[result.index]
        if (!item) continue
        if (result.ok) {
          succeededKeys.add(item.key)
          submittedKeysRef.current.add(item.key)
        } else {
          failures.push(`${item.part}: ${result.error ?? 'Failed to save to database.'}`)
        }
      }

      if (succeededKeys.size > 0) {
        setQueue((prev) => prev.filter((item) => !succeededKeys.has(item.key)))
      }

      if (failures.length > 0) {
        playErrorTone()
        showScanToast(
          'error',
          `${failures.length} item${failures.length === 1 ? '' : 's'} failed - ${failures[0]}`
        )
      } else if (succeededKeys.size > 0) {
        playSuccessBeep()
        showScanToast(
          'success',
          `${succeededKeys.size} item${succeededKeys.size === 1 ? '' : 's'} submitted!`
        )
        if (isDesktop) {
          submittedKeysRef.current.clear()
          clearSession()
        }
      }
    } catch (err: unknown) {
      playErrorTone()
      showScanToast(
        'error',
        err instanceof Error ? err.message : 'Failed to submit queue.'
      )
    } finally {
      setIsSubmitting(false)
      scanInputRef.current?.focus()
    }
  }

  // Helper avatar initials
  const initials = user?.name
    ? user.name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .slice(0, 2)
      .toUpperCase()
    : 'DA'

  return (
    <div
      className={`h-screen w-full bg-[#F8FAFC] text-[#0F172A] antialiased flex flex-col fixed inset-0 ${activeTab === 'scan-out' ? 'overflow-y-auto' : 'overflow-hidden'
        }`}
    >
      {/* Hidden input keeps the hardware wedge scanner connected (regular users) */}
      {!isDesktop && !isStaff && (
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
              if (value.trim()) processScanCode(value)
            }
          }}
        />
      )}

      {/* Scan result popup (Identical to LocatorPage) */}
      {scanToast && (
        <div
          role="status"
          className={`fixed inset-x-4 top-[70px] z-50 mx-auto max-w-sm animate-fade-in rounded-2xl border p-3.5 text-xs font-semibold shadow-lg ${scanToast.kind === 'success'
            ? 'border-success/30 bg-success-light text-success'
            : scanToast.kind === 'duplicate'
              ? 'border-warning/30 bg-warning-light text-warning'
              : 'border-danger/30 bg-danger-light text-danger'
            }`}
        >
          <div className="flex items-start gap-2">
            <span className="material-symbols-rounded text-lg shrink-0">
              {scanToast.kind === 'success'
                ? 'check_circle'
                : scanToast.kind === 'duplicate'
                  ? 'warning'
                  : 'error'}
            </span>
            <span className="font-mono break-all">{scanToast.text}</span>
          </div>
        </div>
      )}

      {/* ─── Top App Bar ─── */}
      <header className="bg-white border-b border-[#E2E8F0] sticky top-0 z-20 px-4 py-3.5 shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-md bg-[#1E3A8A] text-white flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]">warehouse</span>
            </div>
            <h1 className="font-bold text-[16px] text-[#0F172A] truncate">
              Warehouse Management System
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="px-2.5 py-1 rounded-full bg-[#DBEAFE] text-[#1E3A8A] font-mono text-[11px] font-semibold whitespace-nowrap">
              {user?.nik || 'MG057'}
            </span>
            <span
              className="w-3 h-3 rounded-full bg-[#059669] ring-4 ring-[#D1FAE5]"
              aria-label="Online"
            />
          </div>
        </div>
      </header>

      {/* ─── Feedback Pill ─── */}
      {actionFeedback && (
        <div className="mx-4 mt-3 p-3 bg-[#DBEAFE] text-[#1E3A8A] rounded-lg border border-[#1E3A8A]/20 flex items-center gap-2.5 text-[14px] font-semibold animate-fadeIn shadow-sm shrink-0">
          <span className="material-symbols-outlined text-[18px] text-[#1E3A8A] shrink-0">
            check_circle
          </span>
          <span className="truncate">{actionFeedback}</span>
        </div>
      )}

      {/* ─── Main Content ─── */}
      <main
        className={`flex-1 w-full ${activeTab === 'pivot' || activeTab === 'inventory'
          ? 'min-h-0 overflow-hidden flex pb-[60px]'
          : activeTab === 'scan-out'
            ? 'flex flex-col gap-4 pb-44 px-4 py-5 max-w-lg mx-auto'
            : 'flex flex-col justify-center gap-5 pb-24 overflow-hidden px-4 py-5 max-w-lg mx-auto'
          }`}
      >
        {/* ============================================================== */}
        {/* PIVOT RECOMMENDATION                                           */}
        {/* ============================================================== */}
        {activeTab === 'pivot' && (
          <div className="flex h-full w-full min-h-0 animate-fadeIn">
            <PivotPage
              hideHeader
              suggestionsMode={isDesktop ? 'panel' : 'dropdown'}
            />
          </div>
        )}

        {/* ============================================================== */}
        {/* INVENTORY (STAFF & USER-DESKTOP)                               */}
        {/* ============================================================== */}
        {(isDesktop || isStaff) && activeTab === 'inventory' && (
          <div className="flex h-full w-full min-h-0 animate-fadeIn">
            <InventoryPage embedded />
          </div>
        )}

        {/* ============================================================== */}
        {/* TRANSACTIONS (DEFAULT LANDING PAGE)                            */}
        {/* ============================================================== */}
        {!isStaff && activeTab === 'transactions' && (
          <div className="flex flex-col gap-4 w-full animate-fadeIn my-auto">
            {/* Hand scanner directive input (PC role only) */}
            {isDesktop && (
              <section aria-label="Transaction Scan" className="flex flex-col gap-2">
                <ScanInputBar
                  onScan={handleTransactionScan}
                />
                <p className="px-1 text-[11px] text-[#475569]">
                </p>
              </section>
            )}

            {/* 3 Clean Tactile Transaction Cards (Centered) */}
            <section aria-label="Transactions" className="flex flex-col gap-3.5">
              {/* 1. IN — Stock In */}
              <button
                type="button"
                onClick={() => navigate('/locators?mode=in')}
                className="w-full min-h-[80px] bg-white border border-[#CBD5E1] hover:border-[#1E3A8A] active:scale-[0.98] rounded-xl px-4 py-4 flex items-center justify-between gap-3 text-left transition-all shadow-xs"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-12 h-12 rounded-lg bg-[#DBEAFE] text-[#1E3A8A] flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[24px]">input</span>
                  </div>
                  <span className="font-bold text-[16px] text-[#0F172A] truncate">
                    IN
                  </span>
                </div>
                <span className="material-symbols-outlined text-[22px] text-[#1E3A8A] shrink-0">
                  chevron_right
                </span>
              </button>

              {/* 2. MOVE — Relocation */}
              <button
                type="button"
                onClick={() => navigate('/locators?mode=move')}
                className="w-full min-h-[80px] bg-white border border-[#CBD5E1] hover:border-[#1E3A8A] active:scale-[0.98] rounded-xl px-4 py-4 flex items-center justify-between gap-3 text-left transition-all shadow-xs"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-12 h-12 rounded-lg bg-[#DBEAFE] text-[#1E3A8A] flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[24px]">swap_horiz</span>
                  </div>
                  <span className="font-bold text-[16px] text-[#0F172A] truncate">
                    MOVE
                  </span>
                </div>
                <span className="material-symbols-outlined text-[22px] text-[#1E3A8A] shrink-0">
                  chevron_right
                </span>
              </button>

              {/* 3. OUT — Stock Out */}
              <button
                type="button"
                  onClick={() => setActiveTab('scan-out')}
                  className="w-full min-h-[80px] bg-white border border-[#CBD5E1] hover:border-[#1E3A8A] active:scale-[0.98] rounded-xl px-4 py-4 flex items-center justify-between gap-3 text-left transition-all shadow-xs"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-12 h-12 rounded-lg bg-[#DBEAFE] text-[#1E3A8A] flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-[24px]">output</span>
                  </div>
                  <span className="font-bold text-[16px] text-[#0F172A] truncate">
                    OUT
                  </span>
                </div>
                <span className="material-symbols-outlined text-[22px] text-[#1E3A8A] shrink-0">
                  chevron_right
                </span>
              </button>
            </section>
          </div>
        )}

        {/* ============================================================== */}
        {/* SCAN OUT (SCROLLABLE & CAMERA AT BOTTOM LIKE IN)               */}
        {/* ============================================================== */}
        {!isStaff && activeTab === 'scan-out' && (
          <div className="flex flex-col gap-4 animate-fadeIn">
            {/* Live Scanned Items Queue */}
            <section aria-label="Scan OUT Queue" className="flex flex-col gap-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="font-bold text-[16px] text-[#0F172A]">
                  Outbound Queue
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-[#DBEAFE] text-[#1E3A8A] text-[12px] font-semibold tabular-nums">
                  {queue.length} Items
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 px-1">
                <span className="text-[11px] text-[#475569]">
                </span>
              </div>

              <div id="queue-list" className="flex flex-col gap-3">
                {queue.length === 0 ? (
                  <div className="bg-white border border-dashed border-[#CBD5E1] rounded-xl p-8 text-center">
                    <p className="text-[14px] font-semibold text-[#475569]">
                      Queue is empty
                    </p>
                  </div>
                ) : (
                  queue.map((item, idx) => (
                    <article
                      key={`${item.key}-${idx}`}
                      className="bg-white border border-[#CBD5E1] rounded-xl p-3.5 flex items-start justify-between gap-2.5 shadow-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <h3 className="font-bold text-[15px] text-[#0F172A] truncate">
                          {item.part}
                        </h3>

                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          <span className="px-2 py-0.5 rounded-full bg-[#DBEAFE] text-[#1E3A8A] font-mono text-[11px] font-semibold whitespace-nowrap">
                            {item.qty} pcs
                          </span>
                          {item.unique && (
                            <span className="px-2 py-0.5 rounded bg-white border border-[#CBD5E1] font-mono text-[11px] text-[#475569] whitespace-nowrap">
                              unique
                            </span>
                          )}
                        </div>

                        <p className="font-mono text-[11px] text-[#475569] mt-1.5 truncate">
                          {item.unique ?? item.partCode}
                        </p>
                      </div>

                      <button
                        type="button"
                        aria-label={`Remove ${item.part}`}
                        onClick={() => removeItem(item.key)}
                        className="w-10 h-10 rounded-lg flex items-center justify-center text-[#475569] hover:bg-[#F8FAFC] shrink-0"
                      >
                        <span className="material-symbols-outlined text-[18px]">close</span>
                      </button>
                    </article>
                  ))
                )}
              </div>
            </section>

            {/* Camera viewfinder (Persistent in DOM on Tab 2, toggled via CSS just like LocatorPage) */}
            <section
              className={`fixed inset-x-0 bottom-[132px] z-40 px-4 ${isCameraActive ? 'block' : 'hidden'
                }`}
            >
              <div className="relative overflow-hidden rounded-2xl bg-black p-2 shadow-lg max-w-sm mx-auto">
                <div id={scannerContainerId} className="w-full min-h-[220px]" />
                <button
                  type="button"
                  onClick={stopCamera}
                  className="absolute top-3 right-3 rounded-full bg-black/60 p-1.5 text-white backdrop-blur-sm z-10 hover:bg-black/80"
                >
                  <span className="material-symbols-rounded text-lg">close</span>
                </button>
              </div>
            </section>
          </div>
        )}

        {/* ============================================================== */}
        {/* USER PROFILE                                                   */}
        {/* ============================================================== */}
        {activeTab === 'profile' && (
          <div className="flex flex-col gap-4 w-full animate-fadeIn my-auto">
            {/* Profile Identity Card */}
            <section
              aria-label="Identity"
              className="bg-white border border-[#CBD5E1] rounded-xl p-5 flex flex-col items-center text-center gap-3 shadow-xs"
            >
              <div className="w-16 h-16 rounded-full bg-[#1E3A8A] text-white flex items-center justify-center font-bold text-[24px]">
                {initials}
              </div>

              <div className="flex flex-col items-center gap-0.5">
                <h2 className="font-bold text-[20px] text-[#0F172A]">
                  {user?.name || 'Dani'}
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-[11px] text-[#475569]">
                  {user?.nik || 'MG057'}
                </span>
              </div>

              <div className="px-3 py-1 rounded-full bg-[#D1FAE5] text-[#065F46] text-[11px] font-semibold flex items-center gap-1.5">
                <span
                  className="material-symbols-outlined text-[14px]"
                  style={{ fontVariationSettings: "'FILL' 1" }}
                >
                  verified_user
                </span>
                <span>Active</span>
              </div>
            </section>

            {/* System Info List */}
            <section
              aria-label="System"
              className="bg-white border border-[#CBD5E1] rounded-xl divide-y divide-[#E2E8F0] overflow-hidden shadow-xs"
            >
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-[#1E3A8A]">
                    warehouse
                  </span>
                  <span className="font-semibold text-[13px] text-[#0F172A]">
                    Cikarang Plant
                  </span>
                </div>
                <span className="text-[11px] text-[#475569]">Facility</span>
              </div>

              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-[#1E3A8A]">
                    wifi
                  </span>
                  <span className="font-semibold text-[13px] text-[#0F172A]">
                    Online
                  </span>
                </div>
                <span className="w-2 h-2 rounded-full bg-[#059669]"></span>
              </div>

              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-[#1E3A8A]">
                    info
                  </span>
                  <span className="font-mono text-[11px] text-[#0F172A]">v0.1.0</span>
                </div>
                <span className="text-[11px] text-[#475569]">Version</span>
              </div>
            </section>

            {/* Logout Action */}
            <button
              type="button"
              onClick={() => setIsLogoutModalOpen(true)}
              className="w-full h-11 px-4 py-2.5 bg-[#FEE2E2] text-[#991B1B] border border-[#DC2626]/40 rounded-xl font-semibold text-[13px] flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                logout
              </span>
              <span>Sign Out</span>
            </button>
          </div>
        )}
      </main>

      {/* Fixed Bottom Actions for Scan OUT tab */}
      {!isStaff && activeTab === 'scan-out' && (
        <div className="fixed bottom-14 inset-x-0 bg-white/95 backdrop-blur-sm border-t border-[#E2E8F0] px-4 py-2.5 z-30 flex flex-col gap-2">
          {isDesktop ? (
            /* Hand scanner bar (user-desktop) */
            <ScanInputBar
              onScan={processScanCode}
              placeholder="Scan item QR…"
              disabled={isSubmitting || isLogoutModalOpen || !outOperator}
            />
          ) : (
            /* Camera Button at Bottom (regular users) */
            <button
              type="button"
              onClick={isCameraActive ? stopCamera : startCamera}
              disabled={isSubmitting}
              className="w-full h-11 px-4 bg-[#F8FAFC] border border-[#CBD5E1] text-[#1E3A8A] rounded-xl text-[13px] font-semibold flex items-center justify-center gap-2 active:bg-[#E2E8F0] shadow-2xs disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[18px]">photo_camera</span>
              <span>{isCameraActive ? 'Close Camera' : 'Scan QR Code'}</span>
            </button>
          )}

          {/* Batch Submit Button when items are queued */}
          {queue.length > 0 && (
            <button
              type="button"
              onClick={() => void submitOutQueue()}
              disabled={isSubmitting}
              className="w-full h-11 px-4 bg-[#1E3A8A] text-white rounded-xl text-[13px] font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-transform shadow-sm disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                cloud_upload
              </span>
              <span>{isSubmitting ? 'Submitting...' : `SUBMIT (${queue.length})`}</span>
            </button>
          )}
        </div>
      )}

      {/* ─── Bottom Navigation Bar (Stitch Match) ─── */}
      <nav
        aria-label="Main Navigation"
        className="fixed bottom-0 inset-x-0 bg-white border-t border-[#E2E8F0] z-30 px-2 py-1.5 shrink-0"
      >
        <div
          className={`grid ${isStaff ? 'grid-cols-3 max-w-lg' : isDesktop ? 'grid-cols-5 max-w-2xl' : 'grid-cols-4 max-w-lg'} gap-1 mx-auto`}
        >
          {!isStaff && (
            <>
              {/* Tab 1: Transactions */}
              <button
                type="button"
                onClick={() => setActiveTab('transactions')}
                className={`min-h-[48px] rounded-lg flex flex-col items-center justify-center gap-0.5 py-1.5 transition ${activeTab === 'transactions'
                  ? 'bg-[#DBEAFE]/60 text-[#1E3A8A]'
                  : 'text-[#475569] hover:bg-[#F8FAFC]'
                  }`}
              >
                <span
                  className="material-symbols-outlined text-[20px]"
                  style={{ fontVariationSettings: activeTab === 'transactions' ? "'FILL' 1" : "'FILL' 0" }}
                >
                  dashboard
                </span>
                <span className="text-[11px] font-semibold">Transactions</span>
              </button>

              {/* Tab 2: Scan OUT */}
              <button
                type="button"
                onClick={() => setActiveTab('scan-out')}
                className={`min-h-[48px] rounded-lg flex flex-col items-center justify-center gap-0.5 py-1.5 transition ${activeTab === 'scan-out'
                  ? 'bg-[#DBEAFE]/60 text-[#1E3A8A]'
                  : 'text-[#475569] hover:bg-[#F8FAFC]'
                  }`}
              >
                <span
                  className="material-symbols-outlined text-[20px]"
                  style={{ fontVariationSettings: activeTab === 'scan-out' ? "'FILL' 1" : "'FILL' 0" }}
                >
                  barcode_scanner
                </span>
                <span className="text-[11px] font-semibold">Scan OUT</span>
              </button>
            </>
          )}

          {/* Tab 3: Pivot */}
          <button
            type="button"
            onClick={() => setActiveTab('pivot')}
            className={`min-h-[48px] rounded-lg flex flex-col items-center justify-center gap-0.5 py-1.5 transition ${activeTab === 'pivot'
              ? 'bg-[#DBEAFE]/60 text-[#1E3A8A]'
              : 'text-[#475569] hover:bg-[#F8FAFC]'
              }`}
          >
            <span
              className="material-symbols-outlined text-[20px]"
              style={{ fontVariationSettings: activeTab === 'pivot' ? "'FILL' 1" : "'FILL' 0" }}
            >
              pivot_table_chart
            </span>
            <span className="text-[11px] font-semibold">Pivot</span>
          </button>

          {/* Tab 4: Inventory (staff & user-desktop) */}
          {(isDesktop || isStaff) && (
            <button
              type="button"
              onClick={() => setActiveTab('inventory')}
              className={`min-h-[48px] rounded-lg flex flex-col items-center justify-center gap-0.5 py-1.5 transition ${activeTab === 'inventory'
                ? 'bg-[#DBEAFE]/60 text-[#1E3A8A]'
                : 'text-[#475569] hover:bg-[#F8FAFC]'
                }`}
            >
              <span
                className="material-symbols-outlined text-[20px]"
                style={{ fontVariationSettings: activeTab === 'inventory' ? "'FILL' 1" : "'FILL' 0" }}
              >
                inventory_2
              </span>
              <span className="text-[11px] font-semibold">Inventory</span>
            </button>
          )}

          {/* Tab 5: Profile */}
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`min-h-[48px] rounded-lg flex flex-col items-center justify-center gap-0.5 py-1.5 transition ${activeTab === 'profile'
              ? 'bg-[#DBEAFE]/60 text-[#1E3A8A]'
              : 'text-[#475569] hover:bg-[#F8FAFC]'
              }`}
          >
            <span
              className="material-symbols-outlined text-[20px]"
              style={{ fontVariationSettings: activeTab === 'profile' ? "'FILL' 1" : "'FILL' 0" }}
            >
              person
            </span>
            <span className="text-[11px] font-semibold">Profile</span>
          </button>
        </div>
      </nav>

      {isDesktop && activeTab === 'scan-out' && (
        <DesktopOperatorPopup
          active
          mode="out"
          operator={outOperator}
          items={queue.map((item) => ({ id: item.key, part: item.part, qty: item.qty }))}
          isSubmitting={isSubmitting}
          onVerified={(op) => startSession('out', op)}
          onCancelGate={() => setActiveTab('transactions')}
          onCloseSession={() => {
            clearSession()
            setQueue([])
          }}
          onSubmit={() => void submitOutQueue()}
        />
      )}

      {/* ─── Logout Confirmation Modal ─── */}
      {isLogoutModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#CBD5E1] rounded-xl w-full max-w-sm p-5 flex flex-col gap-4 shadow-xl animate-scaleUp">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[#FEE2E2] text-[#DC2626] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]">logout</span>
              </div>
              <h3 className="font-bold text-[16px] text-[#0F172A]">Sign Out?</h3>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsLogoutModalOpen(false)}
                className="h-11 px-4 bg-white border border-[#CBD5E1] text-[#0F172A] rounded-lg text-[14px] font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsLogoutModalOpen(false)
                  signOut()
                }}
                className="h-11 px-4 bg-[#DC2626] text-white rounded-lg text-[14px] font-semibold"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
