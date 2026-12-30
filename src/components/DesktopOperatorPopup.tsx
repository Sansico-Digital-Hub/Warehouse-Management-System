import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { verifyOperatorNik, type VerifiedOperator } from '../lib/api'
import { playErrorTone, playSuccessBeep } from '../lib/audio'
import type { DesktopOperatorMode } from '../contexts/DesktopOperatorContext'

export interface OperatorQueueRow {
  id: string
  part: string
  qty: number
}

interface DesktopOperatorPopupProps {
  active: boolean
  mode: DesktopOperatorMode
  operator: VerifiedOperator | null
  items: OperatorQueueRow[]
  isSubmitting?: boolean
  submitDisabled?: boolean
  submitError?: string | null
  canRemoveItems?: boolean
  onVerified: (operator: VerifiedOperator) => void
  onCancelGate: () => void
  onCloseSession: () => void
  onRemoveItem?: (id: string) => void
  onSubmit: () => void
}

const POPUP_WIDTH = 300
const POPUP_MAX_HEIGHT = 340
const VIEWPORT_MARGIN = 8
const INITIAL_RIGHT = 16
const INITIAL_BOTTOM = 84

function clampPosition(x: number, y: number, width = POPUP_WIDTH, height = POPUP_MAX_HEIGHT) {
  const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN)
  const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN)
  return {
    x: Math.min(Math.max(VIEWPORT_MARGIN, x), maxX),
    y: Math.min(Math.max(VIEWPORT_MARGIN, y), maxY),
  }
}

function getInitialPosition() {
  if (typeof window === 'undefined') return { x: VIEWPORT_MARGIN, y: VIEWPORT_MARGIN }
  return clampPosition(
    window.innerWidth - POPUP_WIDTH - INITIAL_RIGHT,
    window.innerHeight - POPUP_MAX_HEIGHT - INITIAL_BOTTOM
  )
}

function formatNumber(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

export function DesktopOperatorPopup({
  active,
  mode,
  operator,
  items,
  isSubmitting = false,
  submitDisabled = false,
  submitError = null,
  canRemoveItems = false,
  onVerified,
  onCancelGate,
  onCloseSession,
  onRemoveItem,
  onSubmit,
}: DesktopOperatorPopupProps) {
  const [nikInput, setNikInput] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState<string | null>(null)
  const nikInputRef = useRef<HTMLInputElement>(null)

  const [position, setPosition] = useState<{ x: number; y: number }>(() => getInitialPosition())
  const popupRef = useRef<HTMLDivElement>(null)
  const dragStateRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)

  useEffect(() => {
    if (active && !operator) {
      setNikInput('')
      setVerifyError(null)
      const timer = window.setTimeout(() => {
        nikInputRef.current?.focus()
      }, 30)
      return () => window.clearTimeout(timer)
    }
  }, [active, operator])

  useEffect(() => {
    if (!active || !operator) return
    setPosition(getInitialPosition())
  }, [active, operator])

  useEffect(() => {
    if (!active || !operator) return
    const handleResize = () => {
      const rect = popupRef.current?.getBoundingClientRect()
      setPosition((prev) =>
        clampPosition(
          prev.x,
          prev.y,
          rect?.width ?? POPUP_WIDTH,
          rect?.height ?? POPUP_MAX_HEIGHT
        )
      )
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [active, operator])

  const handleVerifySubmit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault()
      if (verifying) return
      const clean = nikInput.trim().replace(/\s+/g, '')
      if (!clean) {
        playErrorTone()
        setVerifyError('Input NIK')
        nikInputRef.current?.focus()
        return
      }
      setVerifying(true)
      setVerifyError(null)
      try {
        const verified = await verifyOperatorNik(clean)
        playSuccessBeep()
        setNikInput('')
        onVerified(verified)
      } catch (err) {
        playErrorTone()
        setVerifyError(err instanceof Error ? err.message : 'NIK invalid')
        window.setTimeout(() => {
          nikInputRef.current?.focus()
          nikInputRef.current?.select()
        }, 20)
      } finally {
        setVerifying(false)
      }
    },
    [nikInput, verifying, onVerified]
  )

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement | null)?.closest('button')) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: position.x,
      originY: position.y,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const rect = popupRef.current?.getBoundingClientRect()
    const nextX = drag.originX + (event.clientX - drag.startX)
    const nextY = drag.originY + (event.clientY - drag.startY)
    setPosition(
      clampPosition(
        nextX,
        nextY,
        rect?.width ?? POPUP_WIDTH,
        rect?.height ?? POPUP_MAX_HEIGHT
      )
    )
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current?.pointerId === event.pointerId) {
      dragStateRef.current = null
    }
  }

  if (!active) return null

  if (!operator) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
        <form
          onSubmit={(event) => void handleVerifySubmit(event)}
          className="flex w-full max-w-xs flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
        >
          <label
            htmlFor="desktop-operator-nik-input"
            className="text-center text-base font-bold text-slate-900"
          >
            Input NIK
          </label>

          <input
            ref={nikInputRef}
            id="desktop-operator-nik-input"
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={nikInput}
            onChange={(event) => setNikInput(event.target.value.toUpperCase())}
            disabled={verifying}
            className="h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-center font-mono text-base font-bold uppercase text-slate-900 focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#DBEAFE] disabled:opacity-50"
          />

          {verifyError && (
            <div className="flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              <span className="material-symbols-outlined text-base shrink-0">error</span>
              <span className="truncate">{verifyError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={verifying}
              onClick={onCancelGate}
              className="h-10 rounded-xl bg-slate-100 px-4 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={verifying}
              className="h-10 rounded-xl bg-[#1E3A8A] px-5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {verifying ? '...' : 'OK'}
            </button>
          </div>
        </form>
      </div>
    )
  }

  return (
    <div
      ref={popupRef}
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        width: `${POPUP_WIDTH}px`,
        maxHeight: `${POPUP_MAX_HEIGHT}px`,
      }}
      className="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl"
    >
      {/* Fixed draggable header */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="flex shrink-0 cursor-grab items-center justify-between gap-2 border-b border-slate-200 bg-slate-900 px-3 py-2 text-white select-none active:cursor-grabbing touch-none"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="material-symbols-outlined text-base text-slate-300 shrink-0">
            drag_indicator
          </span>
          <span className="shrink-0 rounded bg-[#2563EB] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
            {mode}
          </span>
          <span
            title={`${operator.nik} · ${operator.name}`}
            className="truncate font-mono text-[11px] font-semibold text-slate-100"
          >
            {operator.nik} · {operator.name}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-full bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-white">
            {items.length}
          </span>
          <button
            type="button"
            onClick={onCloseSession}
            aria-label="Close queue"
            className="flex h-6 w-6 items-center justify-center rounded text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <span className="material-symbols-outlined text-base">close</span>
          </button>
        </div>
      </div>

      {/* Fixed queue column header */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-100 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">
        <span>Part Number</span>
        <span>Qty</span>
      </div>

      {/* Scrollable queue data rows */}
      <div className="flex-1 min-h-0 overflow-y-auto bg-white">
        {items.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-slate-400">0</div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50"
              >
                <span className="min-w-0 flex-1 truncate font-mono font-bold text-slate-900">
                  {row.part}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="font-mono font-semibold tabular-nums text-[#1E3A8A]">
                    {formatNumber(row.qty)}
                  </span>
                  {canRemoveItems && onRemoveItem && (
                    <button
                      type="button"
                      onClick={() => onRemoveItem(row.id)}
                      aria-label={`Remove ${row.part}`}
                      className="flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <span className="material-symbols-outlined text-sm">close</span>
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {submitError && (
        <div className="shrink-0 border-t border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-700 truncate">
          {submitError}
        </div>
      )}

      {/* Fixed bottom submit button */}
      <div className="shrink-0 border-t border-slate-200 bg-slate-50 p-2">
        <button
          type="button"
          onClick={onSubmit}
          disabled={isSubmitting || submitDisabled || items.length === 0}
          className="h-9 w-full rounded-lg bg-[#1E3A8A] text-xs font-bold uppercase tracking-wide text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {isSubmitting ? 'Submitting...' : 'Submit'}
        </button>
      </div>
    </div>
  )
}

