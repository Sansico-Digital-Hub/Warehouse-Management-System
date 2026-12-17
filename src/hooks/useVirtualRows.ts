import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
  type UIEvent,
} from 'react'

export interface UseVirtualRowsOptions {
  count: number
  rowHeight: number
  overscan?: number
}

export interface VirtualRows {
  containerRef: RefObject<HTMLDivElement>
  start: number
  end: number
  padTop: number
  padBottom: number
  onScroll: (event?: UIEvent<HTMLDivElement>) => void
}

/**
 * Lightweight fixed-row-height virtualizer.
 * Attach `containerRef` and `onScroll` to the scrollable element and render
 * only `[start, end)` from the data array, surrounded by spacer elements of
 * `padTop` / `padBottom` pixels.
 */
export function useVirtualRows({
  count,
  rowHeight,
  overscan = 8,
}: UseVirtualRowsOptions): VirtualRows {
  const containerRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(600)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const measure = () => {
      setViewportHeight(el.clientHeight || 600)
    }
    measure()

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // When the element mounts later (conditional rendering), re-attach scroll
  // position tracking on the next frame.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    setScrollTop(el.scrollTop)
    setViewportHeight(el.clientHeight || 600)
  }, [count])

  const onScroll = useCallback((event?: UIEvent<HTMLDivElement>) => {
    const el = event?.currentTarget ?? containerRef.current
    if (el) setScrollTop(el.scrollTop)
  }, [])

  const visibleCount = Math.max(1, Math.ceil(viewportHeight / rowHeight)) + overscan * 2
  const maxStart = Math.max(0, count - visibleCount)
  const rawStart = Math.floor(scrollTop / rowHeight) - overscan
  const start = Math.max(0, Math.min(rawStart, maxStart))
  const end = Math.min(count, start + visibleCount)

  return {
    containerRef,
    start,
    end,
    padTop: start * rowHeight,
    padBottom: Math.max(0, (count - end) * rowHeight),
    onScroll,
  }
}
