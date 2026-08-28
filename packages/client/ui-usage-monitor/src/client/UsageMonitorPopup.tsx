/**
 * Floating, draggable, collapsible usage-monitor card. Reads the current
 * session's cumulative `tokenUsage` projection through the injected `useUsage`
 * hook, derives the most recent round's token/cost delta, and queries the host
 * balance Remote. All cost figures are estimates from the built-in per-model
 * price table (see `PRICING`) — the harness zeroes provider-reported cost, so
 * the client prices the projected token buckets itself. Every amount is shown
 * in CNY to match the DeepSeek balance currency.
 */
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import type { PropsRuntime, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the `shell.overlay` SlotMap merge so PropsRuntime resolves.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { UsageMonitorBalanceResult, UsageMonitorBalanceValue } from '@deepseek-ai/dsh-usage-monitor/types'
import css from './UsageMonitorPopup.module.css'

/** Defensive view of the token-meter `tokenUsage` projection (fields may be absent). */
interface TokenUsageView {
  uncachedInputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

/** CNY price per 1M tokens for one model (approximate; edit to refine). */
interface Price { input: number; cacheRead: number; output: number }

/**
 * Built-in per-model pricing (CNY per 1M tokens). Approximate DeepSeek
 * official list prices — adjust here, or extend the table, to match your
 * billing. Keeping amounts in CNY matches the /user/balance currency.
 */
const PRICING: Readonly<Record<string, Price>> = Object.freeze({
  'deepseek-chat': Object.freeze({ input: 2, cacheRead: 0.5, output: 8 }),
  'deepseek-reasoner': Object.freeze({ input: 4, cacheRead: 1, output: 16 }),
})

const DEFAULT_PRICE: Price = PRICING['deepseek-chat'] as Price

/** localStorage key for the last dragged position. */
const POSITION_KEY = 'dsh-usage-monitor:position'
/** Movement threshold that separates a click (collapse) from a drag (move). */
const DRAG_THRESHOLD = 4

function num(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function totalTokens(u: TokenUsageView | undefined): number {
  if (u === undefined) return 0
  return num(u.uncachedInputTokens) + num(u.outputTokens) + num(u.cacheReadTokens) + num(u.cacheWriteTokens)
}

function costOf(u: TokenUsageView | undefined, price: Price): number {
  if (u === undefined) return 0
  const input = num(u.uncachedInputTokens) + num(u.cacheWriteTokens)
  const cache = num(u.cacheReadTokens)
  const output = num(u.outputTokens)
  return (input * price.input + cache * price.cacheRead + output * price.output) / 1_000_000
}

function fmtTokens(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`
  return `${(n / 1_000_000).toFixed(2)}M`
}

function fmtCny(n: number): string {
  if (n === 0) return '0'
  if (n < 0.0001) return n.toExponential(2)
  if (n < 0.01) return n.toFixed(5)
  if (n < 1) return n.toFixed(4)
  return n.toFixed(2)
}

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

export type UsageMonitorPopupProps =
  & PropsRuntime<'shell.overlay'>
  & {
    useUsage: SnapshotSelectorHook<unknown>
    loadBalance: () => Promise<UsageMonitorBalanceResult>
  }

/** The floating, draggable, collapsible usage-monitor card. */
export function UsageMonitorPopup({ useUsage, loadBalance }: UsageMonitorPopupProps) {
  const usage = (useUsage(u => u) ?? undefined) as TokenUsageView | undefined

  const [collapsed, setCollapsed] = useState(false)
  const [balance, setBalance] = useState<UsageMonitorBalanceValue | null>(null)
  const [balanceError, setBalanceError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Drag: `null` means the default bottom-right corner; a value pins the
  // top-left of the card and is persisted across reloads.
  const cardRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const lastPosRef = useRef<{ x: number; y: number } | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(loadPosition)
  const [dragging, setDragging] = useState(false)

  // Most recent round = the last tokenUsage delta (per-step approximation of a
  // single turn; a multi-step turn shows its latest step's contribution).
  const prevRef = useRef<TokenUsageView | undefined>(undefined)
  const [lastUsage, setLastUsage] = useState<TokenUsageView | null>(null)
  useEffect(() => {
    const prev = prevRef.current
    const cur = usage
    if (prev !== undefined && cur !== undefined) {
      const delta: TokenUsageView = {
        uncachedInputTokens: num(cur.uncachedInputTokens) - num(prev.uncachedInputTokens),
        outputTokens: num(cur.outputTokens) - num(prev.outputTokens),
        cacheReadTokens: num(cur.cacheReadTokens) - num(prev.cacheReadTokens),
        cacheWriteTokens: num(cur.cacheWriteTokens) - num(prev.cacheWriteTokens),
      }
      if (totalTokens(delta) > 0) setLastUsage(delta)
    }
    prevRef.current = cur
  }, [usage])

  const refresh = useCallback(() => {
    setLoading(true)
    setBalanceError(null)
    void loadBalance()
      .then((result) => {
        if (result.ok) setBalance(result.value)
        else setBalanceError(result.error.message)
      })
      .catch((error: unknown) => {
        setBalanceError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => { setLoading(false) })
  }, [loadBalance])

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

  const price = DEFAULT_PRICE
  const total = totalTokens(usage)
  const lastTokens = totalTokens(lastUsage ?? undefined)
  const totalCost = costOf(usage, price)
  const lastCost = costOf(lastUsage ?? undefined, price)

  const balanceLabel = balance === null
    ? (balanceError ?? (loading ? '…' : '—'))
    : `¥${balance.totalBalance ?? '—'}`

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
        aria-label="用量监控（可拖动，点击折叠）"
        title="拖动移动位置，点击折叠/展开"
      >
        <span className={css.dot} />
        <span className={css.title}>{collapsed ? 'DeepSeek 余额' : '用量监控'}</span>
        {!collapsed && (
          <span className={css.headerRight}>
            <span className={css.headerValue}>{fmtTokens(total)} tok</span>
            <span className={css.chevron}>▾</span>
          </span>
        )}
        {collapsed && (
          <span className={css.headerRight}>
            <span className={css.pillBalance}>{balanceLabel}</span>
            <span className={css.chevron}>▸</span>
          </span>
        )}
      </div>

      {!collapsed && (
        <div className={css.body}>
          <Row label="累计 Token" value={fmtTokens(total)} />
          <Row label="累计金额" value={`≈ ¥${fmtCny(totalCost)}`} />
          <Row label="最近一轮 Token" value={fmtTokens(lastTokens)} />
          <Row label="最近一轮金额" value={`≈ ¥${fmtCny(lastCost)}`} />
          <div className={css.row}>
            <span className={css.label}>DeepSeek 余额</span>
            <span className={css.value}>
              {balanceLabel}
              <button
                type="button"
                className={css.refresh}
                onClick={refresh}
                disabled={loading}
                aria-label="刷新余额"
                title="刷新余额"
              >
                {loading ? '⟳' : '↻'}
              </button>
            </span>
          </div>
          {balanceError !== null && <div className={css.error}>{balanceError}</div>}
          <div className={css.hint}>金额为内置单价近似值（CNY/1M tokens），可在 PRICING 中调整</div>
        </div>
      )}
    </div>
  )
}

function Row(props: { label: string; value: string }): JSX.Element {
  return (
    <div className={css.row}>
      <span className={css.label}>{props.label}</span>
      <span className={css.value}>{props.value}</span>
    </div>
  )
}
