import React, { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Html5Qrcode } from 'html5-qrcode'
import { createLocator, getLocatorByCode, type Locator } from '../lib/api'
import { playSuccessBeep, playErrorTone } from '../lib/audio'

interface Props {
  isOpen: boolean
  onClose: () => void
  onSuccess?: (locator: Locator) => void
  mode?: 'in' | 'move'
}

export function AddLocatorModal({ isOpen, onClose, onSuccess, mode: locatorMode = 'in' }: Props) {
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [existingLocator, setExistingLocator] = useState<Locator | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isCameraActive, setIsCameraActive] = useState(false)
  const [mode, setMode] = useState<'choose' | 'scan' | 'manual'>('choose')

  const html5QrCodeRef = useRef<Html5Qrcode | null>(null)
  const manualInputRef = useRef<HTMLInputElement>(null)

  const stopCamera = async () => {
    if (html5QrCodeRef.current) {
      try {
        if (html5QrCodeRef.current.isScanning) {
          await html5QrCodeRef.current.stop()
        }
        html5QrCodeRef.current.clear()
      } catch (err) {
        console.error('Camera stop error:', err)
      } finally {
        html5QrCodeRef.current = null
        setIsCameraActive(false)
      }
    }
  }

  const startCamera = async () => {
    setError(null)
    setIsCameraActive(true)

    setTimeout(async () => {
      try {
        if (html5QrCodeRef.current) {
          try {
            if (html5QrCodeRef.current.isScanning) {
              await html5QrCodeRef.current.stop()
            }
            html5QrCodeRef.current.clear()
          } catch {}
          html5QrCodeRef.current = null
        }

        const qrScanner = new Html5Qrcode('locator-camera-viewfinder')
        html5QrCodeRef.current = qrScanner

        await qrScanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decodedText) => {
            const trimmed = decodedText.trim()
            if (trimmed) {
              playSuccessBeep()
              setCode(trimmed)
              stopCamera()
            }
          },
          () => {}
        )
      } catch (err) {
        console.error(err)
        setIsCameraActive(false)
        playErrorTone()
        setError('Camera could not be accessed')
      }
    }, 80)
  }

  useEffect(() => {
    if (isOpen) {
      setCode('')
      setError(null)
      setExistingLocator(null)
      setMode('choose')
    } else {
      stopCamera()
    }
    return () => {
      stopCamera()
    }
  }, [isOpen])

  const enterScanMode = () => {
    setMode('scan')
    setError(null)
    startCamera()
  }

  const enterManualMode = () => {
    stopCamera()
    setMode('manual')
    setError(null)
    setTimeout(() => manualInputRef.current?.focus(), 60)
  }

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    const trimmedCode = code.trim()

    if (!trimmedCode) {
      setError('Please scan a locator barcode')
      return
    }

    setIsLoading(true)
    setError(null)
    setExistingLocator(null)

    try {
      // First check if it already exists
      const existing = await getLocatorByCode(trimmedCode)
      if (existing) {
        setExistingLocator(existing)
        setIsLoading(false)
        return
      }

      const created = await createLocator(trimmedCode)
      if (onSuccess) onSuccess(created)
      onClose()
      navigate(`/locators/${created.id}?mode=${locatorMode}`)
    } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (err?.code === '23505') {
        const found = await getLocatorByCode(trimmedCode)
        if (found) {
          setExistingLocator(found)
        } else {
          setError('Locator code already exists')
        }
      } else {
        setError(err?.message || 'Failed to add locator')
      }
    } finally {
      setIsLoading(false)
    }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-xs transition-opacity">
      <div
        className="w-full max-w-lg rounded-t-3xl bg-white p-6 shadow-bottom-sheet animate-slide-up"
        role="dialog"
        aria-modal="true"
      >
        {/* Drag pill handle */}
        <div className="mx-auto h-1.5 w-12 rounded-full bg-[#CBD5E1] mb-4" />

        <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0]">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[#1E3A8A] text-[24px]">
              photo_camera
            </span>
            <h2 className="text-base font-bold text-[#0F172A]">Scan New Locator</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-[#475569] hover:bg-[#F8FAFC] active:scale-95"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Existing Locator Warning Banner */}
        {existingLocator && (
          <div className="mt-4 rounded-xl bg-[#FEF3C7] p-4 border border-[#D97706]/30 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[#92400E] font-semibold text-sm">
              <span className="material-symbols-outlined text-[20px]">warning</span>
              <span>Locator already exists</span>
            </div>
            <p className="text-xs text-[#0F172A]">
              Locator <strong>{existingLocator.code}</strong> is already registered.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose()
                navigate(`/locators/${existingLocator.id}?mode=${locatorMode}`)
              }}
              className="mt-1 flex items-center justify-center gap-2 rounded-xl bg-[#1E3A8A] px-4 py-2.5 text-xs font-semibold text-white active:scale-95 shadow-sm"
            >
              <span className="material-symbols-outlined text-[16px]">folder_open</span>
              Open Folder
            </button>
          </div>
        )}

        {/* Error message */}
        {error && (
          <div className="mt-3 rounded-xl bg-[#FEE2E2] px-3 py-2 text-xs text-[#DC2626] flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[16px]">error</span>
            <span>{error}</span>
          </div>
        )}

        {/* Mode Chooser */}
        {mode === 'choose' && (
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={enterScanMode}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-[#1E3A8A]/20 bg-[#DBEAFE]/30 p-5 text-[#1E3A8A] hover:bg-[#DBEAFE]/60 active:scale-[0.98] transition"
            >
              <span className="material-symbols-outlined text-[32px]">
                qr_code_scanner
              </span>
              <span className="text-sm font-bold">Scan</span>
            </button>

            <button
              type="button"
              onClick={enterManualMode}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-[#CBD5E1] bg-[#F8FAFC] p-5 text-[#0F172A] hover:bg-[#F1F5F9] active:scale-[0.98] transition"
            >
              <span className="material-symbols-outlined text-[32px] text-[#475569]">
                keyboard
              </span>
              <span className="text-sm font-bold">Manual Input</span>
            </button>
          </div>
        )}

        {/* Camera container */}
        <div
          className={`mt-4 overflow-hidden rounded-2xl border border-[#CBD5E1] relative bg-black ${
            mode === 'scan' && isCameraActive ? 'block' : 'hidden'
          }`}
        >
          <div id="locator-camera-viewfinder" className="w-full min-h-[220px]" />
          <button
            type="button"
            onClick={stopCamera}
            className="absolute top-2 right-2 rounded-full bg-black/60 p-1.5 text-white shadow backdrop-blur-sm z-10"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Scan mode fallback when camera stopped without code */}
        {mode === 'scan' && !code && !isCameraActive && (
          <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3">
            <button
              type="button"
              onClick={startCamera}
              className="flex-1 rounded-lg bg-[#1E3A8A] px-3 py-2 text-xs font-semibold text-white active:scale-95"
            >
              Start Camera
            </button>
            <button
              type="button"
              onClick={enterManualMode}
              className="flex-1 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold text-[#475569] active:scale-95"
            >
              Manual Input
            </button>
          </div>
        )}

        {/* Scanned code result (scan) OR focused manual input (manual) */}
        {((mode === 'scan' && code && !isCameraActive) || mode === 'manual') && (
          <div className="mt-4 p-4 rounded-xl bg-[#DBEAFE]/40 border border-[#1E3A8A]/30 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <span className="text-[11px] font-semibold text-[#1E3A8A] uppercase">
                {mode === 'manual' ? 'Locator Code (Manual)' : 'Scanned Code'}
              </span>
              {mode === 'manual' ? (
                <input
                  ref={manualInputRef}
                  type="text"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value)
                    setError(null)
                    setExistingLocator(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && code.trim() && !isLoading) {
                      e.preventDefault()
                      void handleSubmit()
                    }
                  }}
                  placeholder="Example: A1-01"
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-base font-bold text-[#0F172A] focus:border-[#1E3A8A] focus:outline-none"
                  disabled={isLoading}
                />
              ) : (
                <p className="font-mono text-base font-bold text-[#0F172A] truncate">
                  {code}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={enterScanMode}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#CBD5E1] text-[#1E3A8A] text-xs font-semibold shrink-0 hover:bg-[#F8FAFC]"
            >
              {mode === 'manual' ? 'Scan' : 'Scan Again'}
            </button>
          </div>
        )}

        {/* Action Buttons */}
        <div className="pt-5 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="flex-1 h-12 rounded-xl border border-[#CBD5E1] bg-white text-[#475569] font-semibold text-sm hover:bg-[#F8FAFC] active:scale-[0.98] transition-transform"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => handleSubmit()}
            disabled={isLoading || !code.trim()}
            className="flex-1 h-12 rounded-xl bg-[#1E3A8A] text-white font-semibold text-sm disabled:opacity-50 active:scale-[0.98] transition-transform flex items-center justify-center gap-2 shadow-sm"
          >
            {isLoading ? (
              <>
                <span className="material-symbols-outlined animate-spin text-[18px]">
                  progress_activity
                </span>
                Saving...
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-[18px]">check</span>
                Save Locator
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
