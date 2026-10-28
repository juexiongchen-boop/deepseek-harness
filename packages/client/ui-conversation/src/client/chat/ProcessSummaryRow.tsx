// ProcessSummaryRow: the closed-turn process bar and the open-turn live
// progress card. Interaction contract (user-approved demo): the bar/card is
// the toggle; content always grows DOWNWARD from it; a chevron shows the
// direction. Zero emoji; icons are inline stroke SVGs.
// v2 (user 拍板 2026-10-18): an open turn shows ONE live card from the very
// start — status + counters + the current step — instead of streaming raw
// process rows into the flow; the row list only appears below an expanded
// bar/card. The process area is a status indicator, not a reading pane.

import { useEffect, useState, type ReactNode } from 'react'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ProcessLiveCurrent, ProcessTurnStats } from './process-display.ts'
import css from './ProcessSummaryRow.module.css'

function Icon({ path, className }: { path: string; className?: string | undefined }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className ?? css.icon}>
      <path d={path} />
    </svg>
  )
}

const CHECK_PATH = 'M20 6L9 17l-5-5'
const CHEVRON_PATH = 'M6 9l6 6 6-6'

function statsLine(stats: ProcessTurnStats, seconds: number | null, t: ChatViewSlotProps['t']): string {
  const parts = [
    t('process.statsTools', { n: stats.tools }),
    t('process.statsEdits', { n: stats.edits }),
    t('process.statsSearches', { n: stats.searches }),
  ]
  if (seconds !== null) parts.push(t('process.statsSeconds', { n: seconds }))
  return parts.join(' · ')
}

function currentLine(current: ProcessLiveCurrent, t: ChatViewSlotProps['t']): string {
  if (current.kind === 'context') return t('process.stepContext')
  if (current.kind === 'waiting') return t('process.stepWaiting')
  if (current.kind === 'assistant') {
    return current.running ? t('process.stepAssistantRunning') : t('process.stepAssistantDone')
  }
  return current.running
    ? t('process.stepToolRunning', { name: current.name })
    : t('process.stepToolDone', { name: current.name })
}

export function ProcessSummaryRow({ turn, stats, expanded, onToggle, t }: {
  turn: number
  stats: ProcessTurnStats
  expanded: boolean
  onToggle: (turn: number) => void
  t: ChatViewSlotProps['t']
}): ReactNode {
  return (
    <button type="button" className={css.summary} onClick={() => { onToggle(turn) }} aria-expanded={expanded}>
      <span className={css.summaryCheck}><Icon path={CHECK_PATH} className={`${css.icon} ${css.checkIcon}`} /></span>
      <span className={css.summaryText}>
        <span className={css.summaryTitle}>{t('process.title')} · {t('process.allDone')}</span>
        <span className={css.summaryStats}>{statsLine(stats, stats.seconds, t)}</span>
      </span>
      <Icon path={CHEVRON_PATH} className={`${css.icon} ${css.chevron} ${expanded ? css.chevronUp : ''}`} />
    </button>
  )
}

/**
 * The open-turn live progress card: one line carrying status (pulsing dot +
 * 进行中), the counters accumulated so far, a ticking clock anchored to the
 * logged turn/start, and the current step ("正在调用 pwsh"). Clicking reveals
 * the full process row list below; the card stays on top, same contract as
 * the closed-turn bar it becomes when the turn closes.
 */
export function ProcessLiveRow({ turn, stats, current, turnStart, expanded, onToggle, t }: {
  turn: number
  stats: ProcessTurnStats
  current: ProcessLiveCurrent
  /** Logged turn/start epoch ms; null when the boundary is outside the window (clock hidden). */
  turnStart: number | null
  expanded: boolean
  onToggle: (turn: number) => void
  t: ChatViewSlotProps['t']
}): ReactNode {
  const [elapsed, setElapsed] = useState<number | null>(() => (
    turnStart === null ? null : Math.max(0, Math.round((Date.now() - turnStart) / 1000))
  ))
  useEffect(() => {
    if (turnStart === null) return
    const tick = (): void => { setElapsed(Math.max(0, Math.round((Date.now() - turnStart) / 1000))) }
    tick()
    const id = setInterval(tick, 1000)
    return () => { clearInterval(id) }
  }, [turnStart])
  return (
    <button type="button" className={css.summary} onClick={() => { onToggle(turn) }} aria-expanded={expanded}>
      <span className={css.summaryCheck}><span className={css.livePulse} aria-hidden /></span>
      <span className={css.summaryText}>
        <span className={css.summaryTitle}>{t('process.title')} · {t('process.running')}</span>
        <span className={css.summaryStats}>
          {statsLine(stats, elapsed, t)}
          {' · '}
          <span className={css.liveCurrent}>{currentLine(current, t)}</span>
        </span>
      </span>
      <Icon path={CHEVRON_PATH} className={`${css.icon} ${css.chevron} ${expanded ? css.chevronUp : ''}`} />
    </button>
  )
}
