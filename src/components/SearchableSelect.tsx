import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'

export interface SearchableOption {
  value: string
  label: string
  sublabel?: string
}

const IDLE_VISIBLE_LIMIT = 50
const SEARCH_VISIBLE_LIMIT = 100

interface SearchableSelectProps {
  options: SearchableOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  emptyLabel?: string
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = 'Select...',
  searchPlaceholder = 'Search...',
  emptyLabel = 'No options available',
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: Event) => {
      const target = event.target as Node | null
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    setQuery('')
    const frame = requestAnimationFrame(() => searchRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open])

  const deferredQuery = useDeferredValue(query)
  const filtered = useMemo(() => {
    const term = deferredQuery.trim().toLowerCase()
    if (!term) return options
    return options.filter((option) =>
      `${option.value} ${option.label} ${option.sublabel ?? ''}`.toLowerCase().includes(term)
    )
  }, [options, deferredQuery])

  const visible = useMemo(() => {
    const limit = deferredQuery.trim() ? SEARCH_VISIBLE_LIMIT : IDLE_VISIBLE_LIMIT
    return filtered.slice(0, limit)
  }, [filtered, deferredQuery])

  const hiddenCount = filtered.length - visible.length
  const selected = options.find((option) => option.value === value)

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((previous) => !previous)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-left focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
      >
        <span className="min-w-0 flex-1 truncate font-mono text-xs">
          {selected ? selected.label : placeholder}
        </span>
        <span className="material-symbols-outlined shrink-0 text-lg text-slate-500">
          {open ? 'expand_less' : 'expand_more'}
        </span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 flex flex-col overflow-hidden rounded-md border border-slate-300 bg-white shadow-lg">
          <div className="relative border-b border-slate-200 p-2">
            <span className="material-symbols-outlined pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base text-slate-500">
              search
            </span>
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
            />
          </div>

          <div role="listbox" className="max-h-64 overflow-y-auto py-1">
            {options.length === 0 ? (
              <p className="px-3 py-3 text-center text-xs text-slate-500">{emptyLabel}</p>
            ) : filtered.length === 0 ? (
              <p className="px-3 py-3 text-center text-xs text-slate-500">No matching parts</p>
            ) : (
              visible.map((option) => {
                const isSelected = option.value === value
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(option.value)
                      setOpen(false)
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                      isSelected ? 'bg-blue-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-xs font-semibold text-slate-900">
                        {option.value}
                      </span>
                      <span className="block truncate text-[11px] text-slate-500">
                        {option.sublabel ?? option.label}
                      </span>
                    </span>
                    {isSelected && (
                      <span className="material-symbols-outlined shrink-0 text-base text-[#1E3A8A]">
                        check
                      </span>
                    )}
                  </button>
                )
              })
            )}
          </div>

          {hiddenCount > 0 && (
            <div className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-400">
              Showing {visible.length} of {filtered.length} — type to search
            </div>
          )}
        </div>
      )}
    </div>
  )
}
