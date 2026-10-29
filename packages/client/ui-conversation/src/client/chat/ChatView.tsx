// ChatView: the default conversation view — one stable keyed parent list over
// final business Nodes, plus paging, pending steering and bottom-follow.
// Each row dispatches through 'conversation.chat.node'; ui-tool owns the
// tool-call renderer and its recursive root/subcall composition.
//
// Scroll: when nested under `[data-conversation-scroll]` (active conversation
// column), that host is the scrollport and this view is flow content; when
// mounted alone (unit tests), `.scroll` owns overflow. Bottom-follow and
// prepend anchoring always target the resolved scrollport.
//
// Render economics: order changes only when rows enter, leave or move. Each
// ChatNodeSeat subscribes to one Node key, so Assistant deltas and Tool
// lifecycle updates replace only their own row without remounting it.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ConversationTimelineSnapshot } from '@deepseek-ai/dsh-client-runtime/client'
import { IconChevronDownOutline14 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { UiEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { PendingSteeringBubble } from './MessageItem.tsx'
import { ChatNodeSeat } from './ChatNodeSeat.tsx'
import { formatRunDuration } from './message-chrome.ts'
import { planProcessDisplay, processNarrationKeys } from './process-display.ts'
import type { ProcessDisplayItem } from './process-display.ts'
import { groupChatTurns } from './turn-grouping.ts'
import type { TurnGroup } from './turn-grouping.ts'
import { TurnContainer } from './TurnContainer.tsx'
import { TurnRail } from './TurnRail.tsx'
import { createBindResolver } from './module-bindings.ts'
import type { BindSnapshots } from './module-bindings.ts'
import { ProcessViewContext } from './process-view-context.ts'
import type { ProcessViewState } from './process-view-context.ts'
// Type-only: merges the sessionStats key into SessionProjectionMap for useProjection.
import type {} from '@deepseek-ai/dsh-session-stats/client'
import css from './ChatView.module.css'

const FOLLOW_THRESHOLD = 24

/** Active column host when present; otherwise the view-local scroller. */
function scrollerOf(from: HTMLElement): HTMLElement {
  return (from.closest('[data-conversation-scroll]')) ?? from
}

interface PagingAnchor {
  /** Stable node/call identity, independent of boundary-spanning group keys. */
  key: string
  /** Row top relative to the scrollport after the latest user scroll. */
  top: number
}

/** Find an already-rendered settled row without interpolating a selector. */
function anchorElement(list: HTMLElement, key: string): HTMLElement | null {
  for (const row of list.querySelectorAll<HTMLElement>('[data-chat-anchor-key]')) {
    if (row.dataset.chatAnchorKey === key) return row
  }
  return null
}

/** Row position in scrollport coordinates (viewport-independent). */
function flowTop(row: HTMLElement, scrollport: HTMLElement): number {
  return row.getBoundingClientRect().top - scrollport.getBoundingClientRect().top
}

/** Scrollspy: the turn container owning the line 120px below the scrollport top. */
function topmostTurn(list: HTMLElement, scrollport: HTMLElement): number | null {
  let found: number | null = null
  for (const row of list.querySelectorAll<HTMLElement>('[data-turn-id]')) {
    if (flowTop(row, scrollport) > 120) break
    found = Number(row.dataset.turnId)
  }
  if (found !== null) return found
  const first = list.querySelector<HTMLElement>('[data-turn-id]')
  return first === null || first.dataset.turnId === undefined ? null : Number(first.dataset.turnId)
}

/** Select a visible stable node/call identity, falling back only when layout
 * has not exposed a visible box yet. */
function pagingAnchor(list: HTMLElement, scrollport: HTMLElement): HTMLElement | null {
  const viewport = scrollport.getBoundingClientRect()
  const composer = scrollport.querySelector<HTMLElement>('[data-composer-seat]')
  const visibleBottom = composer?.getBoundingClientRect().top ?? viewport.bottom
  // Scroll events are hot: hit-test a few points through the stretched flow
  // rows before considering the full mounted set. The fallback keeps jsdom
  // and pre-layout states deterministic; a virtualizer naturally bounds it.
  if (typeof document.elementsFromPoint === 'function' && visibleBottom > viewport.top) {
    const content = list.getBoundingClientRect()
    const left = Math.max(viewport.left, content.left)
    const right = Math.min(viewport.right, content.right)
    const x = left + Math.max(0, right - left) / 2
    const height = visibleBottom - viewport.top
    const points = [1, Math.min(32, height / 3), height / 2, Math.max(1, height - 1)]
    for (const offset of points) {
      for (const element of document.elementsFromPoint(x, viewport.top + offset)) {
        const row = element instanceof HTMLElement
          ? element.closest<HTMLElement>('[data-chat-anchor-key]')
          : null
        if (row !== null && list.contains(row)) return row
      }
    }
  }
  const rows = [...list.querySelectorAll<HTMLElement>('[data-chat-anchor-key]')]
  const visibleRows = rows.filter((row) => {
    const rect = row.getBoundingClientRect()
    return rect.bottom > viewport.top && rect.top < visibleBottom
  })
  return visibleRows[0] ?? rows[0] ?? null
}

type ChatScrollPosition = NonNullable<ReturnType<ChatViewSlotProps['chatScroll']['read']>>

/** Capture a reflow-resistant reader position from the current rendered window. */
function scrollPosition(list: HTMLElement, scrollport: HTMLElement): ChatScrollPosition | null {
  const row = pagingAnchor(list, scrollport)
  const anchorKey = row?.dataset.chatAnchorKey
  if (row === null || anchorKey === undefined) return null
  return {
    anchorKey,
    anchorTop: flowTop(row, scrollport),
    scrollTop: scrollport.scrollTop,
  }
}

function lastAnswerHeight(column: HTMLElement): number {
  const answers = column.querySelectorAll<HTMLElement>('[data-turn-section="answer"]')
  const last = answers[answers.length - 1]
  return last?.getBoundingClientRect().height ?? 0
}

function runningTurnStartTime(timeline: ConversationTimelineSnapshot): number | null {
  let latest: number | null = null
  for (const turn of timeline.turns.values()) {
    if (turn.status === 'open' && turn.start !== undefined) latest = turn.start.time
  }
  return latest
}

/** Turn-level model activity label retained across first-token, tool, and streaming phases. */
function TurnStatus({ startTime, t }: {
  /** The running turn's logged `turn/start` time; null falls back to mount
   *  time when that boundary is outside the window. */
  startTime: number | null
  /** The owning view's locale seat. */
  t: ChatViewSlotProps['t']
}) {
  const [mountedAt] = useState(() => Date.now())
  // Anchored to turn/start so a mid-turn reload keeps the real
  // elapsed time and the final footer's Ran-for label matches this clock.
  const anchor = startTime ?? mountedAt
  const [elapsedMs, setElapsedMs] = useState(() => Math.max(0, Date.now() - anchor))
  useEffect(() => {
    const tick = (): void => {
      setElapsedMs(Math.max(0, Date.now() - anchor))
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => { clearInterval(id) }
  }, [anchor])
  // Short turns keep the plain label; the clock only appears once the turn
  // has clearly been running for a while.
  const showClock = elapsedMs >= 15_000
  return (
    <div className={css.turnStatus} role="status" aria-live="polite">
      Deep diving...
      {showClock && (
        <span className={css.turnStatusClock} aria-hidden>
          {formatRunDuration(elapsedMs, t)}
        </span>
      )}
    </div>
  )
}

/**
 * The chat view slot entry: pure component over the composed props; each
 * ordered business Node crosses the keyed renderer seat.
 */
export function ChatView({
  useSession, useSessions, useStore, renderSlot, sessionId, openFile, loadOlder, loadImage, loadVideo, inspectCall, chatScroll, forkAt,
  fileMentions, sendPrompt, resumeTurn, useProjection, t,
}: ChatViewSlotProps) {
  const order = useSession(s => s.chat.order)
  const nodeStore = useSession(s => s.chat.nodes)
  const timeline = useSession(s => s.chat.timeline)
  const inbox = useSession(s => s.queue)
  // Workspace root off the session list row: path summaries display relative to it.
  const cwd = useSessions(s => s.byId[sessionId]?.cwd)
  const running = useSession(s => s.running)
  const openState = useSession(s => s.openState)
  const openError = useSession(s => s.openError)
  const hasMore = useSession(s => s.hasMore)
  const loadingOlder = useSession(s => s.loadingOlder)
  const selectedCallId = useStore(s => s.selection?.callId)
  // Targeted activity version for process-card planning. ChatNodeStore is an
  // identity-stable mutable map, so key/order alone cannot announce a tool
  // settling, an answer starting, or a turn closing. This string changes only
  // for those state transitions, never for ordinary text chunks.
  const processActivityRevision = useSession((s) => {
    const parts: string[] = []
    for (const key of s.chat.order) {
      const node = s.chat.nodes.get(key)
      if (node === undefined) continue
      if (node.kind === 'tool-call') {
        const root = (node.data as { root: { kind?: string } }).root
        parts.push(`${key}:${root.kind ?? 'running'}`)
      } else if (node.kind === 'assistant-step') {
        parts.push(`${key}:${(node.data as { status?: string }).status ?? ''}`)
      }
    }
    for (const [turn, boundary] of s.chat.timeline.turns) {
      parts.push(`${turn}:${boundary.status}:${boundary.start?.time ?? ''}:${boundary.end?.time ?? ''}`)
    }
    return parts.join('|')
  })

  // Modular answer P1 (工程文档 §4): one stable resolver per session reading
  // fresh snapshots through a ref — projection subscriptions stay constant
  // (four fixed keys), the closure never churns the node-owner memo.
  const goalProjection = useProjection('goal')
  const todosProjection = useProjection('todos')
  const tokenUsageProjection = useProjection('tokenUsage')
  const contextPressureProjection = useProjection('contextPressure')
  const jobsForSession = useSessions(s => s.jobsBySession[sessionId])
  const bindSnapshotsRef = useRef<BindSnapshots>({
    goal: undefined, todos: undefined, tokenUsage: undefined, contextPressure: undefined,
    jobs: undefined, timeline: undefined,
  })
  bindSnapshotsRef.current = {
    goal: goalProjection,
    todos: todosProjection,
    tokenUsage: tokenUsageProjection,
    contextPressure: contextPressureProjection,
    jobs: jobsForSession,
    timeline,
  }
  const bindResolver = useMemo(
    () => createBindResolver(String(sessionId), bindSnapshotsRef),
    [sessionId],
  )
  // B 通道（渲染端二次加工 §4.5）：实时进度的两个载体——goal 整体完成度
  // (progress) + 任务步骤拆解同步 (todo→flow，用户拍板 2026-10-21：流程=
  // 步骤拆解当前步，不是后台任务列表；jobs 不再注入)。仅注入到「轮次
  // 收尾的内容节点」（AssistantNodeView 门控），modularize 内部去重。
  const autoBindEntries = useMemo(() => {
    const entries: UiEntry[] = []
    const goal = (goalProjection as { goal?: { objective?: unknown } | null } | null | undefined)?.goal
    if (goal != null && typeof goal.objective === 'string' && goal.objective !== '') {
      entries.push({ component: 'progress', props: { label: goal.objective }, bind: { source: 'goal', live: true, topic: 'auto:goal' } })
    }
    const todos = todosProjection
    if (Array.isArray(todos) && todos.length > 0) {
      entries.push({ component: 'flow', props: {}, bind: { source: 'todo', live: true, topic: 'auto:todo' } })
    }
    return entries
  }, [goalProjection, todosProjection])
  // Live-module repaint tick: bump when any bound source's projection value
  // changes (identity-stable whole payloads), so settled messages holding
  // bound modules re-execute their render with the fresh ref snapshots.
  // The timeline is excluded on purpose — it changes per event; turn-bound
  // flow modules settle on the turn-close re-render instead.
  const bindTickRef = useRef(0)
  const bindTick = useMemo(
    () => ++bindTickRef.current,
    [goalProjection, todosProjection, tokenUsageProjection, contextPressureProjection, jobsForSession],
  )

  const pendingSteering = useMemo(
    () => inbox.filter(item => item.placement === 'steering'),
    [inbox],
  )
  const runningTurnStart = useMemo(() => runningTurnStartTime(timeline), [timeline])

  // RichBlocks process area (v2, user 拍板 2026-10-18): every managed turn —
  // closed OR running — collapses its process rows behind one bar/card from
  // the start (summary bar when closed, live progress card while running);
  // expandedTurns re-opens the row list below the bar/card.
  const [expandedTurns, setExpandedTurns] = useState<ReadonlySet<number>>(() => new Set())
  const toggleIn = (set: ReadonlySet<number>, turn: number): ReadonlySet<number> => {
    const next = new Set(set)
    if (next.has(turn)) next.delete(turn)
    else next.add(turn)
    return next
  }
  // Turn containers (对话体验重构 P1, spec R1/R2): the flat node stream folds
  // into per-turn groups — question/answer/process/tail buckets — rendered as
  // one card per turn; session-scoped loose rows keep their anchor position
  // between containers. Grouping is a pure function over (order, nodes).
  // pinnedTurns: first-seen turn membership — a node never migrates between
  // containers once grouped, so its seat never remounts mid-flight (retry
  // chain crossing turns, running tool settling into session-scoped order).
  const pinnedTurnsRef = useRef(new Map<string, number>())
  const turnGrouping = useMemo(() => {
    const grouping = groupChatTurns(order, nodeStore as never, pinnedTurnsRef.current, timeline)
    for (const group of grouping.turns) {
      for (const key of group.memberKeys) {
        if (!pinnedTurnsRef.current.has(key)) pinnedTurnsRef.current.set(key, group.turn)
      }
    }
    return grouping
  }, [order, nodeStore, timeline, processActivityRevision])
  // Per-turn process planning: the same single-door bar/card as before, now
  // scoped inside each container's process section.
  const processItemsByTurn = useMemo(() => {
    const map = new Map<number, ProcessDisplayItem[]>()
    for (const group of turnGrouping.turns) {
      if (group.processKeys.length > 0) {
        map.set(group.turn, planProcessDisplay(group.processKeys, nodeStore as never, expandedTurns, true, {
          turn: group.turn,
          boundary: group.boundary,
          answerKeys: group.answerKeys,
        }))
      }
    }
    return map
  }, [turnGrouping, nodeStore, expandedTurns, processActivityRevision])
  // Top-level rows: turn groups and loose rows interleaved by anchor seq.
  const flowRows = useMemo(() => {
    const rows: Array<
      | { readonly type: 'turn'; readonly anchor: number; readonly group: TurnGroup }
      | { readonly type: 'loose'; readonly anchor: number; readonly key: string }
    > = []
    for (const group of turnGrouping.turns) rows.push({ type: 'turn', anchor: group.firstAnchorSeq, group })
    for (const loose of turnGrouping.loose) {
      rows.push({ type: 'loose', anchor: nodeStore.get(loose.key)?.anchorSeq ?? 0, key: loose.key })
    }
    rows.sort((a, b) => a.anchor - b.anchor)
    return rows
  }, [turnGrouping, nodeStore])
  // The latest loaded turn supplies its start to the no-process live card.
  const lastTurnGroup = turnGrouping.turns[turnGrouping.turns.length - 1]
  // Turn rail (对话体验重构 P3): scrollspy + whole-log navigation. totalTurns
  // rides the durable sessionStats projection (paging- and compaction-proof);
  // the loaded range comes from the grouping. A click on an unloaded (older,
  // dimmed) dot pages history in until the turn arrives, then jumps.
  const sessionStatsProjection = useProjection('sessionStats')
  const totalTurns = Math.max(
    sessionStatsProjection?.turns ?? 0,
    lastTurnGroup?.turn ?? 0,
  )
  const [currentTurn, setCurrentTurn] = useState<number | null>(null)
  const currentTurnRef = useRef<number | null>(null)
  const pendingJumpRef = useRef<number | null>(null)
  const [loadingTarget, setLoadingTarget] = useState<number | null>(null)
  // Every non-empty process bucket owns a card door, including narration-only
  // buckets. A truly process-free chat turn keeps its reasoning visible.
  const managedTurns = useMemo(() => new Set(
    turnGrouping.turns.filter(group => group.processKeys.length > 0).map(group => group.turn),
  ), [turnGrouping])
  // Mid-turn narration (assistant text between tools, i.e. 过程性结论) folds
  // into the same card: every assistant-step except the turn's answer step.
  const narrationKeys = useMemo(
    () => processNarrationKeys(order, nodeStore as never),
    [order, nodeStore],
  )
  const processView = useMemo<ProcessViewState>(() => ({
    isTurnCollapsed: turn => managedTurns.has(turn) && !expandedTurns.has(turn),
    isNarrationStep: key => narrationKeys.has(key),
  }), [managedTurns, expandedTurns, narrationKeys])

  const listRef = useRef<HTMLDivElement | null>(null)
  const columnRef = useRef<HTMLDivElement | null>(null)
  const atBottomRef = useRef(true)
  const [atBottom, setAtBottom] = useState(true)
  /** Last position delivered or written on the main thread. */
  const observedTopRef = useRef(0)
  /** Paging anchor: semantic row/position at click, updated by reader scrolls
   * while the request is pending and restored after the prepend lands. */
  const anchorRef = useRef<PagingAnchor | null>(null)
  const firstSeqRef = useRef<number | null>(null)
  const openedRef = useRef(false)
  const lastKeyRef = useRef<string | null>(null)
  const lastSteeringIdRef = useRef<string | null>(null)
  /** Flow tip signature — follow-scroll only when this moves, never on a
   *  scroll-driven at-bottom chrome re-render (which would snap inertial
   *  scrolls the rest of the way to the floor). */
  const followSigRef = useRef<string | null>(null)

  const firstKey = order[0]
  const firstSeq = firstKey === undefined ? null : nodeStore.get(firstKey)?.anchorSeq ?? null
  const lastKey = order.at(-1) ?? null
  const lastNode = lastKey === null ? undefined : nodeStore.get(lastKey)
  const lastSteeringId = pendingSteering[pendingSteering.length - 1]?.id ?? null
  const followSig = `${openState}:${firstSeq}:${lastKey}:${order.length}:${running ? 1 : 0}:${lastSteeringId ?? ''}`

  const toBottom = (el: HTMLElement): void => {
    anchorRef.current = null
    el.scrollTop = el.scrollHeight
    observedTopRef.current = el.scrollTop
    atBottomRef.current = true
    setAtBottom(true)
    chatScroll.save(null)
  }

  useLayoutEffect(() => {
    const local = listRef.current
    /* v8 ignore next -- ref-null guard: React attaches the ref before layout effects run. */
    if (local === null) return
    const el = scrollerOf(local)
    // Open completed: jump to the bottom once — unless a scroll position
    // survives from a previous mount (view-tab switch away and back), which
    // is restored instead of snapping the reader back to the floor.
    if (openState === 'open' && !openedRef.current) {
      openedRef.current = true
      const saved = chatScroll.read()
      if (saved === null) {
        toBottom(el)
      } else {
        el.scrollTop = saved.scrollTop
        const row = anchorElement(local, saved.anchorKey)
        if (row !== null) el.scrollTop += flowTop(row, el) - saved.anchorTop
        observedTopRef.current = el.scrollTop
        const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_THRESHOLD + 1
        atBottomRef.current = isAtBottom
        setAtBottom(isAtBottom)
        const normalized = isAtBottom ? null : scrollPosition(local, el)
        if (isAtBottom) chatScroll.save(null)
        else if (normalized !== null) chatScroll.save(normalized)
      }
      firstSeqRef.current = firstSeq
      lastKeyRef.current = lastKey
      lastSteeringIdRef.current = lastSteeringId
      followSigRef.current = followSig
      return
    }
    // Prepend (head seq decreased): preserve the same settled row at the
    // position established by the reader's latest scroll. This excludes
    // unrelated tail/composer growth while the request was in flight.
    if (anchorRef.current !== null && firstSeq !== null && firstSeqRef.current !== null && firstSeq < firstSeqRef.current) {
      const anchor = anchorRef.current
      anchorRef.current = null
      const row = anchorElement(local, anchor.key)
      if (row !== null) el.scrollTop += flowTop(row, el) - anchor.top
      observedTopRef.current = el.scrollTop
      firstSeqRef.current = firstSeq
      /* v8 ignore next -- ?? arm: a prepend adds nodes, so the flow list here is never empty. */
      lastKeyRef.current = lastKey
      lastSteeringIdRef.current = lastSteeringId
      followSigRef.current = followSig
      return
    }
    firstSeqRef.current = firstSeq
    // Own words must be visible: a new trailing user node force-scrolls
    // (send lives in the composer, so arrival is detected here, not armed there).
    const appendedUser = lastKey !== lastKeyRef.current && lastNode?.kind === 'user'
    const appendedSteering = lastSteeringId !== null && lastSteeringId !== lastSteeringIdRef.current
    const tipMoved = followSigRef.current !== followSig
    lastKeyRef.current = lastKey
    lastSteeringIdRef.current = lastSteeringId
    followSigRef.current = followSig
    // Follow new flow content while pinned; do NOT re-pin on every render
    // merely because atBottomRef is true (scroll threshold → setState → snap).
    if (appendedUser || appendedSteering || (tipMoved && atBottomRef.current)) toBottom(el)
  })

  const onScrollRef = useRef(() => {})
  onScrollRef.current = () => {
    const local = listRef.current
    /* v8 ignore next -- ref-null guard: the handler only fires while mounted. */
    if (local === null) return
    const el = scrollerOf(local)
    // Only reader input may make raw scroll geometry change follow ownership:
    // a delivered position that deviates from the observed-top ledger (every
    // programmatic write records itself there synchronously). This covers
    // wheel, touch, scrollbar, and keyboard alike without naming devices.
    // Browser shrink-clamps land exactly on the floor min and delayed
    // programmatic deliveries land on the ledger itself, so both preserve
    // the current ownership state.
    const floor = Math.max(0, el.scrollHeight - el.clientHeight)
    const movedByReader = Math.abs(el.scrollTop - Math.min(observedTopRef.current, floor)) > 0.5
    const isAtBottom = movedByReader
      ? floor - el.scrollTop <= FOLLOW_THRESHOLD + 1
      : atBottomRef.current
    if (!movedByReader && isAtBottom) {
      toBottom(el)
      return
    }
    atBottomRef.current = isAtBottom
    setAtBottom(isAtBottom)
    const position = isAtBottom ? null : scrollPosition(local, el)
    if (isAtBottom) {
      anchorRef.current = null
    } else if (anchorRef.current !== null && position !== null) {
      anchorRef.current = { key: position.anchorKey, top: position.anchorTop }
    }
    // Continuous save (unmount happens after ref detach, so saving there is
    // too late); pinned-to-bottom clears so a remount keeps following.
    if (isAtBottom) chatScroll.save(null)
    else if (position !== null) chatScroll.save(position)
    observedTopRef.current = el.scrollTop
    // Rail scrollspy: the turn owning the viewport top line.
    const spy = topmostTurn(local, el)
    if (spy !== currentTurnRef.current) {
      currentTurnRef.current = spy
      setCurrentTurn(spy)
    }
  }

  // Bind the scroll listener on the resolved scrollport once per mount;
  // reader-input attribution rides the observed-top ledger, not per-device
  // input listeners.
  useEffect(() => {
    const local = listRef.current
    /* v8 ignore next -- ref-null guard: effect runs after the list node commits. */
    if (local === null) return
    const el = scrollerOf(local)
    const onScroll = (): void => { onScrollRef.current() }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
    }
  }, [])

  // The ref starts null and is assigned every render, so the placeholder
  // initializer a function initial value would need never exists.
  const followRef = useRef<(() => void) | null>(null)
  followRef.current = () => {
    const local = listRef.current
    if (local !== null && atBottomRef.current) {
      const el = scrollerOf(local)
      el.scrollTop = el.scrollHeight
      observedTopRef.current = el.scrollTop
      chatScroll.save(null)
    }
  }
  // Streaming, tool disclosures, and other flow changes resize the column;
  // the sticky composer resizes outside it. Only growth of the LAST answer
  // area may drive main-chat follow. Process-card expansion and detail growth
  // never pull the main scrollport.
  const lastAnswerHeightRef = useRef(0)
  useEffect(() => {
    const column = columnRef.current
    const local = listRef.current
    if (column === null || local === null || typeof ResizeObserver === 'undefined') return
    const scrollport = scrollerOf(local)
    const composer = scrollport.querySelector<HTMLElement>('[data-composer-seat]')
    lastAnswerHeightRef.current = lastAnswerHeight(column)
    const observer = new ResizeObserver(() => {
      const nextHeight = lastAnswerHeight(column)
      const previousHeight = lastAnswerHeightRef.current
      lastAnswerHeightRef.current = nextHeight
      if (nextHeight > previousHeight) followRef.current?.()
    })
    observer.observe(column)
    if (composer !== null) {
      const composerObserver = new ResizeObserver(() => { followRef.current?.() })
      composerObserver.observe(composer)
      return () => {
        observer.disconnect()
        composerObserver.disconnect()
      }
    }
    return () => { observer.disconnect() }
  }, [])

  // A failed/empty page leaves the head unchanged. Once the request leaves
  // its busy state there is no future prepend for the saved anchor to own.
  useEffect(() => {
    if (!loadingOlder) anchorRef.current = null
  }, [loadingOlder])

  const loadOlderAnchored = (): void => {
    const local = listRef.current
    /* v8 ignore next -- ref-null guard: the paging button renders inside the list tree. */
    if (local !== null) {
      const el = scrollerOf(local)
      const row = pagingAnchor(local, el)
      if (row !== null && row.dataset.chatAnchorKey !== undefined) {
        anchorRef.current = {
          key: row.dataset.chatAnchorKey,
          top: flowTop(row, el),
        }
      }
    }
    loadOlder()
  }

  // Rail jump: scroll a LOADED turn's container to just under the viewport
  // top, leaving the bottom-follow state and saved position consistent.
  const jumpRef = useRef<(turn: number) => void>(() => {})
  jumpRef.current = (turn: number) => {
    const local = listRef.current
    if (local === null) return
    const el = scrollerOf(local)
    const row = local.querySelector<HTMLElement>(`[data-turn-id="${turn}"]`)
    if (row === null) return
    el.scrollTop = Math.max(0, el.scrollTop + flowTop(row, el) - 12)
    observedTopRef.current = el.scrollTop
    atBottomRef.current = false
    setAtBottom(false)
    const position = scrollPosition(local, el)
    if (position !== null) chatScroll.save(position)
    currentTurnRef.current = turn
    setCurrentTurn(turn)
  }
  const onRailJump = (turn: number): void => {
    if (turnGrouping.turns.some(group => group.turn === turn)) {
      pendingJumpRef.current = null
      setLoadingTarget(null)
      jumpRef.current(turn)
      return
    }
    pendingJumpRef.current = turn
    setLoadingTarget(turn)
    if (hasMore && !loadingOlder) loadOlderAnchored()
  }
  // Unloaded-target paging loop: keep paging while the target turn has not
  // entered the window; jump the moment it does; give up at the log head.
  useEffect(() => {
    const target = pendingJumpRef.current
    if (target === null) return
    if (turnGrouping.turns.some(group => group.turn === target)) {
      pendingJumpRef.current = null
      setLoadingTarget(null)
      jumpRef.current(target)
      return
    }
    if (!hasMore) {
      pendingJumpRef.current = null
      setLoadingTarget(null)
      return
    }
    if (!loadingOlder) loadOlderAnchored()
  }, [turnGrouping, hasMore, loadingOlder])
  // Bottom-follow keeps the spy on the newest turn without a scroll event.
  useLayoutEffect(() => {
    if (!atBottom) return
    const last = turnGrouping.turns[turnGrouping.turns.length - 1]?.turn ?? null
    if (last !== currentTurnRef.current) {
      currentTurnRef.current = last
      setCurrentTurn(last)
    }
  }, [turnGrouping, atBottom])

  return (
    <ProcessViewContext.Provider value={processView}>
      <div className={css.root}>
        <div ref={listRef} className={css.scroll}>
          {totalTurns >= 2 && (
            <div className={css.railDock}>
              <TurnRail
                groups={turnGrouping.turns}
                totalTurns={totalTurns}
                currentTurn={currentTurn}
                loadingTarget={loadingTarget}
                onJump={onRailJump}
                t={t}
              />
            </div>
          )}
          <div ref={columnRef} className={css.column} data-chat-flow="">
            {openState === 'loading' && <div className={css.hint}>{t('chat.loadingHistory')}</div>}
            {openState === 'error' && openError !== null && (
              <div className={css.openError}>
                {t('chat.loadError', { message: openError.message, code: openError.code })}
              </div>
            )}
            {hasMore && (
              <div className={css.older}>
                <button type="button" disabled={loadingOlder} onClick={loadOlderAnchored}>
                  {loadingOlder ? t('loading') : t('chat.loadOlder')}
                </button>
              </div>
            )}
            {flowRows.map((row) => {
              if (row.type === 'turn') {
                const { group } = row
                return (
                  <TurnContainer
                    key={`turn-${group.turn}`}
                    group={group}
                    nodes={nodeStore as never}
                    processItems={processItemsByTurn.get(group.turn) ?? []}
                    expandedProcess={expandedTurns.has(group.turn)}
                    onToggleProcess={(turn) => { setExpandedTurns(current => toggleIn(current, turn)) }}
                    turnStart={group === lastTurnGroup ? runningTurnStart : null}
                    useSession={useSession}
                    selectedCallId={selectedCallId}
                    cwd={cwd}
                    openFile={openFile}
                    inspectCall={inspectCall}
                    forkAt={forkAt}
                    loadImage={loadImage}
                    loadVideo={loadVideo}
                    fileMentions={fileMentions}
                    sendPrompt={sendPrompt}
                    onResume={group.resumable && !running ? resumeTurn : undefined}
                    bindResolver={bindResolver}
                    bindTick={bindTick}
                    autoBindEntries={autoBindEntries}
                    renderSlot={renderSlot}
                    t={t}
                  />
                )
              }
              return (
                <ChatNodeSeat
                  key={row.key}
                  nodeKey={row.key}
                  useSession={useSession}
                  selectedCallId={selectedCallId}
                  cwd={cwd}
                  openFile={openFile}
                  inspectCall={inspectCall}
                  forkAt={forkAt}
                  loadImage={loadImage}
                  loadVideo={loadVideo}
                  fileMentions={fileMentions}
                  sendPrompt={sendPrompt}
                  bindResolver={bindResolver}
                  bindTick={bindTick}
                  autoBindEntries={autoBindEntries}
                  renderSlot={renderSlot}
                  t={t}
                />
              )
            })}
            {/* No pending placeholders: questions (ui-user-questions) and approvals
              (ApprovalPanel) both take over the composer, so a flow card would
              double-render the same wait. */}
            {/* Only a running turn without a loaded open-turn container keeps
              the legacy fallback; a container's live process card is the sole
              in-turn running status. */}
            {running && lastTurnGroup?.status !== 'open' && <TurnStatus startTime={runningTurnStart} t={t} />}
            {pendingSteering.map(item => (
              <PendingSteeringBubble key={item.id} content={item.content} loadImage={loadImage} loadVideo={loadVideo} t={t} />
            ))}
          </div>
          {!atBottom && (
            <div className={css.toBottomSlot}>
              <button
                type="button"
                className={css.toBottom}
                aria-label={t('chat.toBottom')}
                onClick={() => {
                  const local = listRef.current
                  /* v8 ignore next -- ref-null guard: the button only renders alongside the mounted list. */
                  if (local !== null) toBottom(scrollerOf(local))
                }}
              >
                <IconChevronDownOutline14 />
              </button>
            </div>
          )}
        </div>
      </div>
    </ProcessViewContext.Provider>
  )
}
