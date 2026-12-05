import type { ReactNode } from 'react'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ProcessDisplayItem } from './process-display.ts'
import { ProcessLiveRow, ProcessSummaryRow } from './ProcessSummaryRow.tsx'
import { ProcessDetailViewport } from './ProcessDetailViewport.tsx'
import css from './ProcessSummaryRow.module.css'

/** Summary/live header accepted by the single process card. */
export type ProcessCardHeader = Extract<ProcessDisplayItem, { type: 'summary' | 'live' }>

/**
 * One visual process card: the toggle header stays outside the bounded detail
 * viewport, so expanding a long process never scrolls the collapse control
 * out of reach.
 */
export function ProcessCard({ header, expanded, onToggle, hasDetails, children, t }: {
  header: ProcessCardHeader
  expanded: boolean
  onToggle: (turn: number) => void
  hasDetails: boolean
  children: ReactNode
  t: ChatViewSlotProps['t']
}): ReactNode {
  return (
    <div className={css.card} data-process-card="">
      {header.type === 'summary'
        ? <ProcessSummaryRow turn={header.turn} stats={header.stats} expanded={expanded} onToggle={onToggle} t={t} />
        : <ProcessLiveRow
          turn={header.turn}
          stats={header.stats}
          current={header.current}
          turnStart={header.turnStart}
          expanded={expanded}
          onToggle={onToggle}
          t={t}
        />
      }
      {expanded && hasDetails && (
        <ProcessDetailViewport running={header.type === 'live'}>{children}</ProcessDetailViewport>
      )}
    </div>
  )
}
