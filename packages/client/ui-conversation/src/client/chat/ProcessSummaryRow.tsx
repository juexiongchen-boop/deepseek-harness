// ProcessSummaryRow: the closed-turn process bar and the open-turn earlier
// fold divider. Interaction contract (user-approved demo): the bar/divider
// is the toggle; content always grows DOWNWARD from it; a chevron shows the
// direction. Zero emoji; icons are inline stroke SVGs.

import type { ReactNode } from 'react'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ProcessTurnStats } from './process-display.ts'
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

function statsLine(stats: ProcessTurnStats, t: ChatViewSlotProps['t']): string {
  const parts = [
    t('process.statsTools', { n: stats.tools }),
    t('process.statsEdits', { n: stats.edits }),
    t('process.statsSearches', { n: stats.searches }),
  ]
  if (stats.seconds !== null) parts.push(t('process.statsSeconds', { n: stats.seconds }))
  return parts.join(' · ')
}

export function ProcessSummaryRow({ turn, stats, expanded, onToggle, t }: {
  turn: number
  stats: ProcessTurnStats
  expanded: boolean
  onToggle: (turn: number) => void
  t: ChatViewSlotProps['t']
}): ReactNode {
  return (
    <button type="button" className={css.summary} onClick={() => onToggle(turn)} aria-expanded={expanded}>
      <span className={css.summaryCheck}><Icon path={CHECK_PATH} className={`${css.icon} ${css.checkIcon}`} /></span>
      <span className={css.summaryText}>
        <span className={css.summaryTitle}>{t('process.title')} · {t('process.allDone')}</span>
        <span className={css.summaryStats}>{statsLine(stats, t)}</span>
      </span>
      <Icon path={CHEVRON_PATH} className={`${css.icon} ${css.chevron} ${expanded ? css.chevronUp : ''}`} />
    </button>
  )
}

export function EarlierStepsDivider({ turn, hidden, open, onToggle, t }: {
  turn: number
  hidden: number
  open: boolean
  onToggle: (turn: number) => void
  t: ChatViewSlotProps['t']
}): ReactNode {
  return (
    <button type="button" className={css.divider} onClick={() => onToggle(turn)} aria-expanded={open}>
      <Icon path={CHEVRON_PATH} className={`${css.icon} ${css.chevron} ${open ? css.chevronUp : ''}`} />
      <span>{open ? t('process.earlierLess', { n: hidden }) : t('process.earlierMore', { n: hidden })}</span>
    </button>
  )
}
