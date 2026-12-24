import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import type { Locator } from '../lib/api'

export interface LocatorSwitcherProps {
  locators: Locator[]
  currentLocatorId: string
  isLoading?: boolean
  onSelect: (locator: Locator) => void
  onOpenChange?: (open: boolean) => void
  className?: string
}

const VISIBLE_LIMIT = 150

function normalizeLocatorQuery(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/^#+/, '')
    .replace(/[.\s]+$/, '')
}

export function LocatorSwitcher({
  locators,
  currentLocatorId,
  isLoading = false,
  onSelect,
  onOpenChange,
  className = '',
}: LocatorSwitcherProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(0)

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const onOpenChangeRef = useRef(onOpenChange)
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange
  }, [onOpenChange])

  useEffect(() => {
    onOpenChangeRef.current?.(open)
  }, [open])

  const closeAndReset = useCallback(() => {
    setOpen(false)
    setQuery('')
    setHighlightedIndex(0)
    inputRef.current?.blur()
  }, [])

  // Close when clicking outside
  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        closeAndReset()
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [open, closeAndReset])

  const deferredQuery = useDeferredValue(query)

  const filtered = useMemo(() => {
    const rawTerm = deferredQuery.trim().toLowerCase()
    if (!rawTerm) return locators

    const normalizedTerm = normalizeLocatorQuery(deferredQuery).toLowerCase()

    const exact: Locator[] = []
    const prefix: Locator[] = []
    const other: Locator[] = []

    for (const loc of locators) {
      const codeLower = loc.code.toLowerCase()
      const descLower = (loc.description ?? '').toLowerCase()

      if (codeLower === rawTerm || (normalizedTerm && codeLower === normalizedTerm)) {
        exact.push(loc)
      } else if (
        codeLower.startsWith(rawTerm) ||
        (normalizedTerm && codeLower.startsWith(normalizedTerm))
      ) {
        prefix.push(loc)
      } else if (codeLower.includes(rawTerm) || descLower.includes(rawTerm)) {
        other.push(loc)
      }
    }

    return [...exact, ...prefix, ...other]
  }, [locators, deferredQuery])

  const visible = useMemo(() => filtered.slice(0, VISIBLE_LIMIT), [filtered])
  const hiddenCount = filtered.length - visible.length

  // Reset highlighted option when query changes
  useEffect(() => {
    setHighlightedIndex(0)
  }, [query])

  // Keep active highlighted item scrolled into view
  useEffect(() => {
    if (!open || !listRef.current) return
    const item = listRef.current.querySelector<HTMLElement>(
      `[data-index="${highlightedIndex}"]`
    )
    item?.scrollIntoView({ block: 'nearest' })
  }, [open, highlightedIndex])

  const selectLocator = useCallback(
    (loc: Locator) => {
      closeAndReset()
      if (loc.id !== currentLocatorId) {
        onSelect(loc)
      }
    },
    [closeAndReset, currentLocatorId, onSelect]
  )

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeAndReset()
      return
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      if (visible.length === 0) return
      setHighlightedIndex((prev) => (prev + 1) % visible.length)
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      if (visible.length === 0) return
      setHighlightedIndex((prev) => (prev - 1 + visible.length) % visible.length)
      return
    }

    if (event.key === 'Enter') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }

      const normalized = normalizeLocatorQuery(query)
      if (normalized) {
        const exactMatch = locators.find(
          (loc) => normalizeLocatorQuery(loc.code) === normalized
        )
        if (exactMatch) {
          selectLocator(exactMatch)
          return
        }
      }

      const target =
        visible.length === 1 ? visible[0] : visible[highlightedIndex] ?? visible[0]
      if (target) {
        selectLocator(target)
      }
    }
  }

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div
        className={`flex h-10 items-center gap-1 rounded-xl border bg-white pl-2.5 pr-1 transition-colors ${
          open
            ? 'border-primary-600 ring-2 ring-primary-100'
            : 'border-border hover:border-slate-300'
        }`}
      >
        <span className="material-symbols-rounded shrink-0 text-base text-ink-muted pointer-events-none">
          search
        </span>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls="locator-switcher-listbox"
          aria-autocomplete="list"
          aria-label="Switch locator"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={query}
          placeholder="Switch locator..."
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value)
            if (!open) setOpen(true)
          }}
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-1 bg-transparent font-mono text-xs font-semibold text-ink outline-none placeholder:font-sans placeholder:font-medium placeholder:text-ink-muted"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setQuery('')
              setOpen(true)
              inputRef.current?.focus()
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            <span className="material-symbols-rounded text-base">close</span>
          </button>
        ) : (
          <button
            type="button"
            aria-label={open ? 'Close locator list' : 'Open locator list'}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (open) {
                closeAndReset()
              } else {
                setOpen(true)
                inputRef.current?.focus()
              }
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            <span className="material-symbols-rounded text-base">
              {open ? 'expand_less' : 'expand_more'}
            </span>
          </button>
        )}
      </div>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1.5 w-64 sm:w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-border bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-border bg-surface-subtle px-3 py-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary">
              {query.trim()
                ? `Matching (${filtered.length})`
                : `All Locators (${locators.length})`}
            </span>
            {isLoading && (
              <span className="material-symbols-rounded animate-spin text-sm text-primary-600">
                progress_activity
              </span>
            )}
          </div>

          <div
            ref={listRef}
            id="locator-switcher-listbox"
            role="listbox"
            className="max-h-72 overflow-y-auto divide-y divide-border/60"
          >
            {isLoading && locators.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-ink-secondary">
                Loading locators...
              </p>
            ) : filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-ink-secondary">
                No matching locators
              </p>
            ) : (
              visible.map((loc, index) => {
                const isCurrent = loc.id === currentLocatorId
                const isHighlighted = index === highlightedIndex
                return (
                  <button
                    key={loc.id}
                    type="button"
                    role="option"
                    data-index={index}
                    aria-selected={isCurrent}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onClick={() => selectLocator(loc)}
                    className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors ${
                      isCurrent
                        ? 'bg-primary-50/80'
                        : isHighlighted
                        ? 'bg-surface-muted'
                        : 'bg-white hover:bg-surface-muted'
                    }`}
                  >
                    <span
                      className={`material-symbols-rounded shrink-0 text-lg ${
                        isCurrent ? 'text-primary-700' : 'text-ink-muted'
                      }`}
                    >
                      folder
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate font-mono text-xs font-bold ${
                          isCurrent ? 'text-primary-700' : 'text-ink'
                        }`}
                      >
                        {loc.code}
                      </span>
                      {loc.description && (
                        <span className="block truncate text-[11px] text-ink-secondary">
                          {loc.description}
                        </span>
                      )}
                    </span>
                    {isCurrent && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-100 px-2 py-0.5 text-[10px] font-bold text-primary-700">
                        <span className="material-symbols-rounded text-xs">check</span>
                        Current
                      </span>
                    )}
                  </button>
                )
              })
            )}
          </div>

          {hiddenCount > 0 && (
            <div className="border-t border-border bg-surface-subtle px-3 py-1.5 text-[11px] text-ink-muted">
              Showing {visible.length} of {filtered.length} — type to filter
            </div>
          )}
        </div>
      )}
    </div>
  )
}

