/**
 * Floating, draggable, collapsible Git-history card. Reads the current
 * session's cwd through the injected `useCwd` hook and loads commits,
 * branches, and worktree status from the host Git Remote. Read-only MVP: no
 * checkout/reset actions.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PropsRuntime, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the `shell.overlay` SlotMap merge so PropsRuntime resolves.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {
  GitLogResult, GitLogValue, GitBranchesResult, GitBranchInfo, GitStatusResult, GitStatusValue,
} from '@deepseek-ai/dsh-git-history/types'
import css from './GitHistoryPopup.module.css'

/** localStorage key for the last dragged position. */
const POSITION_KEY = 'dsh-git-history:position'
/** Movement threshold that separates a click (collapse) from a drag (move). */
const DRAG_THRESHOLD = 4

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function loadPosition(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(POSITION_KEY)
    if (raw === null) return null
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown }
    if (typeof parsed.x === 'number' && Number.isFinite(parsed.x)
      && typeof parsed.y === 'number' && Number.isFinite(parsed.y)) {
      return { x: parsed.x, y: parsed.y }
    }
  } catch { /* storage unavailable or unparsable — fall back to the default corner */ }
  return null
}

interface DragState {
  pointerX: number
  pointerY: number
  left: number
  top: number
  moved: boolean
}

/** Short date from an ISO-8601 string (e.g. `2026-08-29`). */
function shortDate(iso: string): string {
  return iso.slice(0, 10)
}

export type GitHistoryPopupProps =
  & PropsRuntime<'shell.overlay'>
  & {
    useCwd: SnapshotSelectorHook<string | undefined>
    loadLog: (cwd: string) => Promise<GitLogResult>
    loadBranches: (cwd: string) => Promise<GitBranchesResult>
    loadStatus: (cwd: string) => Promise<GitStatusResult>
  }

/** The floating, draggable, collapsible Git-history card. */
export function GitHistoryPopup({ useCwd, loadLog, loadBranches, loadStatus }: GitHistoryPopupProps) {
  const cwd = useCwd(u => u)

  const [collapsed, setCollapsed] = useState(false)
  const [log, setLog] = useState<GitLogValue | null>(null)
  const [branches, setBranches] = useState<GitBranchInfo[]>([])
  const [status, setStatus] = useState<GitStatusValue | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Drag state (same approach as the usage-monitor card).
  const cardRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const lastPosRef = useRef<{ x: number; y: number } | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(loadPosition)
  const [dragging, setDragging] = useState(false)

  const refresh = useCallback(() => {
    if (cwd === undefined) {
      setError('当前没有打开的工作区，无法读取版本')
      return
    }
    setLoading(true)
    setError(null)
    void Promise.all([loadLog(cwd), loadBranches(cwd), loadStatus(cwd)])
      .then(([logResult, branchesResult, statusResult]) => {
        const firstFailure = [logResult, branchesResult, statusResult].find(result => !result.ok)
        if (firstFailure !== undefined && !firstFailure.ok) setError(firstFailure.error.message)
        if (logResult.ok) setLog(logResult.value)
        if (branchesResult.ok) setBranches(branchesResult.value.branches)
        if (statusResult.ok) setStatus(statusResult.value)
      })
      .catch((e: unknown) => { setError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { setLoading(false) })
  }, [cwd, loadLog, loadBranches, loadStatus])

  useEffect(() => { refresh() }, [refresh])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    const rect = cardRef.current?.getBoundingClientRect()
    if (rect === undefined) return
    dragRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      left: rect.left,
      top: rect.top,
      moved: false,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const s = dragRef.current
    if (s === null) return
    const dx = e.clientX - s.pointerX
    const dy = e.clientY - s.pointerY
    if (!s.moved && Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return
    s.moved = true
    setDragging(true)
    const next = {
      x: clamp(s.left + dx, 0, window.innerWidth - 64),
      y: clamp(s.top + dy, 0, window.innerHeight - 44),
    }
    lastPosRef.current = next
    setPos(next)
  }

  const onPointerUp = (): void => {
    const s = dragRef.current
    dragRef.current = null
    if (s?.moved === true) {
      setDragging(false)
      const saved = lastPosRef.current
      if (saved !== null) {
        try { localStorage.setItem(POSITION_KEY, JSON.stringify(saved)) } catch { /* ignore */ }
      }
      return
    }
    setCollapsed(v => !v)
  }

  const branchLabel = status?.branch ?? (cwd !== undefined ? cwd.split(/[/\\]/).pop() : '—')
  const changedCount = status === null
    ? 0
    : status.staged.length + status.unstaged.length + status.untracked.length

  const positionStyle = pos === null
    ? undefined
    : { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } as const

  return (
    <div
      ref={cardRef}
      className={`${collapsed ? css.pill : css.card}${dragging ? ` ${css.dragging}` : ''}`}
      style={positionStyle}
    >
      <div
        className={css.header}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCollapsed(v => !v) }
        }}
        role="button"
        tabIndex={0}
        aria-expanded={!collapsed}
        aria-label="版本历史（可拖动，点击折叠）"
        title="拖动移动位置，点击折叠/展开"
      >
        <span className={css.dot} />
        <span className={css.title}>{collapsed ? branchLabel : '版本历史'}</span>
        {!collapsed && (
          <span className={css.headerRight}>
            <span className={css.headerValue}>{status !== null ? `${changedCount} 改动` : ''}</span>
            <span className={css.chevron}>▾</span>
          </span>
        )}
        {collapsed && (
          <span className={css.headerRight}>
            <span className={css.chevron}>▸</span>
          </span>
        )}
      </div>

      {!collapsed && (
        <div className={css.body}>
          <div className={css.row}>
            <span className={css.label}>分支</span>
            <span className={css.value}>
              {branchLabel}
              {(status?.ahead ?? 0) > 0 && <span className={css.ahead}> ↑{status?.ahead}</span>}
              {(status?.behind ?? 0) > 0 && <span className={css.behind}> ↓{status?.behind}</span>}
            </span>
          </div>

          {branches.length > 0 && (
            <div className={css.branches}>
              {branches.map(branch => (
                <span
                  key={branch.name}
                  className={`${css.branchChip}${branch.current ? ` ${css.branchChipCurrent}` : ''}`}
                >
                  {branch.current ? '● ' : ''}{branch.name}
                </span>
              ))}
            </div>
          )}

          {error !== null && <div className={css.error}>{error}</div>}

          {loading && log === null && <div className={css.hint}>加载中…</div>}

          {log !== null && log.commits.length > 0 && (
            <div className={css.commits}>
              {log.commits.map(commit => (
                <div key={commit.hash} className={css.commit}>
                  <div className={css.commitTop}>
                    <span className={css.commitHash}>{commit.abbrevHash}</span>
                    <span className={css.commitRefs}>{commit.refs.map(ref => ref.replace(/^HEAD -> /, '')).join(' ')}</span>
                  </div>
                  <div className={css.commitSubject}>{commit.subject}</div>
                  <div className={css.commitMeta}>{commit.author} · {shortDate(commit.date)}</div>
                </div>
              ))}
              {log.isShallow && <div className={css.hint}>浅克隆：仅显示最近 {log.commits.length} 条提交</div>}
            </div>
          )}

          {log !== null && log.commits.length === 0 && error === null && (
            <div className={css.hint}>暂无提交记录 —— 该工作区还没有任何 commit</div>
          )}

          <button
            type="button"
            className={css.refresh}
            onClick={refresh}
            disabled={loading}
            aria-label="刷新版本"
            title="刷新版本"
          >
            {loading ? '⟳' : '↻'} 刷新
          </button>
        </div>
      )}
    </div>
  )
}
