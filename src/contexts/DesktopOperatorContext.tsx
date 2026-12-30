import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { useAuth } from './AuthContext'
import {
  createItem,
  relocateItem,
  type VerifiedOperator,
} from '../lib/api'
import { playErrorTone, playSuccessBeep } from '../lib/audio'

export type DesktopOperatorMode = 'in' | 'move' | 'out' | 'throw'

export type DesktopPendingItem =
  | {
      id: string
      kind: 'in'
      locatorId: string
      locatorCode: string
      part: string
      qty: number
      uniqueCode: string
      mdDate: string | null
      rawDisplay: string
    }
  | {
      id: string
      kind: 'move'
      itemId: string
      fromLocatorCode: string
      toLocatorId: string
      toLocatorCode: string
      part: string
      qty: number
      uniqueCode: string
    }

interface SubmitPendingResult {
  submitted: number
  failed: number
  error: string | null
}

interface DesktopOperatorContextValue {
  mode: DesktopOperatorMode | null
  operator: VerifiedOperator | null
  pendingItems: DesktopPendingItem[]
  isSubmitting: boolean
  submitError: string | null
  startSession: (mode: DesktopOperatorMode, operator: VerifiedOperator) => void
  clearSession: () => void
  addPendingItem: (item: DesktopPendingItem) => void
  removePendingItem: (id: string) => void
  submitPendingItems: (
    onComplete?: (result: SubmitPendingResult) => void | Promise<void>
  ) => Promise<SubmitPendingResult>
}

const DesktopOperatorContext = createContext<DesktopOperatorContextValue>({
  mode: null,
  operator: null,
  pendingItems: [],
  isSubmitting: false,
  submitError: null,
  startSession: () => {},
  clearSession: () => {},
  addPendingItem: () => {},
  removePendingItem: () => {},
  submitPendingItems: async () => ({ submitted: 0, failed: 0, error: null }),
})

export function DesktopOperatorProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [mode, setMode] = useState<DesktopOperatorMode | null>(null)
  const [operator, setOperator] = useState<VerifiedOperator | null>(null)
  const [pendingItems, setPendingItems] = useState<DesktopPendingItem[]>([])
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const clearSession = useCallback(() => {
    setMode(null)
    setOperator(null)
    setPendingItems([])
    setSubmitError(null)
  }, [])

  useEffect(() => {
    if (user?.role !== 'user-desktop') {
      clearSession()
    }
  }, [user?.role, clearSession])

  const startSession = useCallback(
    (nextMode: DesktopOperatorMode, nextOperator: VerifiedOperator) => {
      setMode(nextMode)
      setOperator(nextOperator)
      setPendingItems([])
      setSubmitError(null)
    },
    []
  )

  const addPendingItem = useCallback((item: DesktopPendingItem) => {
    setPendingItems((prev) => [item, ...prev])
    setSubmitError(null)
  }, [])

  const removePendingItem = useCallback((id: string) => {
    setPendingItems((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const submitPendingItems = useCallback(
    async (
      onComplete?: (result: SubmitPendingResult) => void | Promise<void>
    ): Promise<SubmitPendingResult> => {
      if (isSubmitting || pendingItems.length === 0 || !operator) {
        return { submitted: 0, failed: 0, error: null }
      }

      setIsSubmitting(true)
      setSubmitError(null)
      const succeeded = new Set<string>()
      const failures: string[] = []

      try {
        for (const item of pendingItems) {
          try {
            if (item.kind === 'in') {
              await createItem(
                item.locatorId,
                item.part,
                item.qty,
                item.mdDate,
                item.uniqueCode,
                operator.nik
              )
            } else {
              await relocateItem({
                itemId: item.itemId,
                toLocatorId: item.toLocatorId,
                qty: item.qty,
                note: `Auto move by scan ${item.uniqueCode}`,
                operatorNik: operator.nik,
              })
            }
            succeeded.add(item.id)
          } catch (err) {
            failures.push(
              `${item.part}: ${err instanceof Error ? err.message : 'Failed to submit'}`
            )
          }
        }

        if (succeeded.size > 0) {
          setPendingItems((prev) => prev.filter((item) => !succeeded.has(item.id)))
        }

        const result: SubmitPendingResult = {
          submitted: succeeded.size,
          failed: failures.length,
          error: failures.length > 0 ? failures[0] : null,
        }

        if (failures.length > 0) {
          playErrorTone()
          setSubmitError(`${failures.length} failed — ${failures[0]}`)
        } else if (succeeded.size > 0) {
          playSuccessBeep()
          if (onComplete) await onComplete(result)
          clearSession()
          return result
        }

        if (onComplete && succeeded.size > 0) {
          await onComplete(result)
        }
        return result
      } finally {
        setIsSubmitting(false)
      }
    },
    [isSubmitting, pendingItems, operator, clearSession]
  )

  return (
    <DesktopOperatorContext.Provider
      value={{
        mode,
        operator,
        pendingItems,
        isSubmitting,
        submitError,
        startSession,
        clearSession,
        addPendingItem,
        removePendingItem,
        submitPendingItems,
      }}
    >
      {children}
    </DesktopOperatorContext.Provider>
  )
}

export function useDesktopOperator() {
  return useContext(DesktopOperatorContext)
}

