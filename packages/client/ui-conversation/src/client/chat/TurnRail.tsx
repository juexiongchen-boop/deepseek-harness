// TurnRail (对话体验重构 P3, spec 轮次导轨): right-edge scrollspy rail — one
// dot per user-initiated turn across the WHOLE durable log. Turns outside the
// loaded window render as dimmed hollow dots; clicking one pages history in
// until the turn arrives, then jumps (the paging loop lives in ChatView).
// Loaded dots carry the turn's end state; the scrollspy current dot gets a
// ring. Zero emoji, token-driven colors only (skins adapt per spec R7).

import { memo, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { TurnGroup } from './turn-grouping.ts'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import css from './ChatView.module.css'

export interface TurnRailProps {
  /** Loaded turn groups (the rail's loaded range = first..last of these). */
  readonly groups: readonly TurnGroup[]
  /** Whole-log turn count (durable sessionStats projection; >= any loaded turn). */
  readonly totalTurns: number
  /** Scrollspy: the turn whose container currently owns the viewport top. */
  readonly currentTurn: number | null
  /** A jump target whose history is still being paged in (pulsing dot). */
  readonly loadingTarget: number | null
  readonly onJump: (turn: number) => void
  readonly t: ChatViewSlotProps['t']
}

type T = ChatViewSlotProps['t']

/** Tooltip state label (same locale keys as the container header). */
function railStateLabel(group: TurnGroup, t: T): string {
  if (group.status === 'open') return t('chat.turnState.running')
  switch (group.endKind) {
    case 'completed': return t('chat.turnState.completed')
    case 'aborted':
    case 'interrupted': return t('chat.turnState.interrupted')
    case 'error': return t('chat.turnState.error')
    case 'max-tokens': return t('chat.turnState.maxTokens')
    case 'blocked': return t('chat.turnState.blocked')
    default: return ''
  }
}

/** data-state value driving the dot color (mirrors the header tones). */
function railStateTone(group: TurnGroup): string {
  if (group.status === 'open') return 'running'
  switch (group.endKind) {
    case 'completed': return 'completed'
    case 'aborted':
    case 'interrupted': return 'interrupted'
    case 'error':
    case 'blocked': return 'error'
    case 'max-tokens': return 'capped'
    default: return 'unknown'
  }
}

export const TurnRail = memo(function TurnRail({
  groups, totalTurns, currentTurn, loadingTarget, onJump, t,
}: TurnRailProps): ReactNode {
  const navRef = useRef<HTMLElement | null>(null)
  const firstLoaded = groups[0]?.turn ?? null
  const byTurn = new Map(groups.map(group => [group.turn, group]))
  const badge = (turn: number): string => t('chat.turnBadge', { turn })

  // Keep the scrollspy dot visible inside the rail's own scrollbox.
  // (scrollIntoView is unimplemented in jsdom — guard the call itself.)
  useEffect(() => {
    const nav = navRef.current
    if (nav === null || currentTurn === null) return
    const dot = nav.querySelector(`[data-rail-turn="${currentTurn}"]`)
    if (dot !== null && 'scrollIntoView' in dot && typeof dot.scrollIntoView === 'function') {
      dot.scrollIntoView({ block: 'nearest' })
    }
  }, [currentTurn])

  const dots: ReactNode[] = []
  for (let turn = 1; turn <= totalTurns; turn++) {
    const group = byTurn.get(turn)
    const unloaded = group === undefined || (firstLoaded !== null && turn < firstLoaded)
    const tone = group === undefined ? 'unknown' : railStateTone(group)
    const stateLabel = group === undefined ? '' : railStateLabel(group, t)
    const title = unloaded
      ? `${badge(turn)} · ${t('chat.turnRailUnloaded')}`
      : stateLabel === '' ? badge(turn) : `${badge(turn)} · ${stateLabel}`
    dots.push(
      <button
        key={turn}
        type="button"
        className={css.railDot}
        data-rail-turn={turn}
        data-state={tone}
        data-unloaded={unloaded ? '' : undefined}
        data-current={turn === currentTurn ? '' : undefined}
        data-loading={turn === loadingTarget ? '' : undefined}
        title={title}
        aria-label={title}
        onClick={() => { onJump(turn) }}
      />,
    )
  }
  return (
    <nav ref={navRef} className={css.rail} aria-label={t('chat.turnRail')}>
      {dots}
    </nav>
  )
})
