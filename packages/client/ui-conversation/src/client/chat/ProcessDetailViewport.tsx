import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import css from './ProcessSummaryRow.module.css'

/** Distance from the detail viewport's bottom that keeps live-follow engaged. */
const FOLLOW_THRESHOLD_PX = 24

/**
 * Bounded process-detail viewport. Running turns open at the latest item and
 * follow growth only while the reader stays near the bottom; completed turns
 * open at the earliest item. Scrolling here never touches the main chat
 * scroller.
 */
export function ProcessDetailViewport({ running, children }: {
  running: boolean
  children: ReactNode
}): ReactNode {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const runningRef = useRef(running)
  const followRef = useRef(running)
  runningRef.current = running

  // Every mount is one explicit expand action: running -> latest, done -> first.
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (viewport === null) return
    followRef.current = running
    viewport.scrollTop = running ? viewport.scrollHeight : 0
  }, [])

  // A running turn resumes live-follow; completion simply freezes the list.
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (viewport === null || !running) return
    followRef.current = true
    viewport.scrollTop = viewport.scrollHeight
  }, [running])

  // Covers both appended rows and growth of the current streaming row without
  // depending on ChatNodeStore's identity-stable mutable map.
  useEffect(() => {
    const list = listRef.current
    if (list === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const viewport = viewportRef.current
      if (viewport === null || !runningRef.current || !followRef.current) return
      viewport.scrollTop = viewport.scrollHeight
    })
    observer.observe(list)
    return () => { observer.disconnect() }
  }, [])

  return (
    <div
      ref={viewportRef}
      className={css.viewport}
      data-process-detail-viewport=""
      onScroll={(event) => {
        const viewport = event.currentTarget
        followRef.current = running
          && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= FOLLOW_THRESHOLD_PX
      }}
    >
      <div ref={listRef} className={css.list}>{children}</div>
    </div>
  )
}
