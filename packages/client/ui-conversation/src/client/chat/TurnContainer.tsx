// TurnContainer (对话体验重构 P1, spec R1/R2): one bordered card per agent
// turn — header (轮号 + 状态 + 耗时) / question area / document-style answer
// area / folded process section / tail footer. Member rows keep their own
// keyed ChatNodeSeat subscriptions, so streaming deltas still replace only
// their own row. Neutral --dsw tokens + data-turn-* hooks only: skins adapt
// per spec R7 without touching structure.

import { memo, type ReactNode } from 'react'
import type { ChatNodeOwnerProps, ChatViewSlotProps } from '../contract/slots.ts'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { TurnGroup } from './turn-grouping.ts'
import type { ProcessDisplayItem } from './process-display.ts'
import { ChatNodeSeat } from './ChatNodeSeat.tsx'
import { ProcessLiveRow, ProcessSummaryRow } from './ProcessSummaryRow.tsx'
import { DocumentAnswerContext } from './document-answer-context.ts'
import { formatRunDuration } from './message-chrome.ts'
import css from './ChatView.module.css'

interface TurnContainerSeatProps extends ChatNodeOwnerProps {
  readonly useSession: ChatViewSlotProps['useSession']
  readonly renderSlot: ChatViewSlotProps['renderSlot']
  readonly t: ChatViewSlotProps['t']
}

export interface TurnContainerProps extends TurnContainerSeatProps {
  readonly group: TurnGroup
  /** Chat node map snapshot for kind lookups (kind never changes for a key). */
  readonly nodes: ReadonlyMap<string, ChatNode>
  readonly processItems: readonly ProcessDisplayItem[]
  readonly expandedProcess: boolean
  readonly onToggleProcess: (turn: number) => void
  /** Open-turn live status row (only the running turn receives one). */
  readonly activity: ReactNode
  /** Breakpoint continuation entry (`turn/resume`); absent while running or when no target is resumable. */
  readonly onResume?: (() => void) | undefined
}

type T = ChatViewSlotProps['t']

/** Header state label from the group's boundary facts. */
function stateLabel(group: TurnGroup, t: T): string {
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

/** data-state value driving the state label's color. */
function stateTone(group: TurnGroup): string {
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

/** One-line question excerpt from the first user-area node (header context). */
function questionExcerpt(group: TurnGroup, nodes: ReadonlyMap<string, ChatNode>): string {
  for (const key of group.userKeys) {
    const data = nodes.get(key)?.data as { content?: readonly unknown[] } | undefined
    if (data === undefined || !Array.isArray(data.content)) continue
    for (const block of data.content) {
      // Content blocks are typed by `type` (user/steering bubbles); some
      // surfaces carry `kind` instead — accept either.
      const candidate = block as { kind?: string; type?: string; text?: string }
      if ((candidate.kind === 'text' || candidate.type === 'text')
        && typeof candidate.text === 'string' && candidate.text.trim() !== '') {
        return candidate.text.trim().replace(/\s+/g, ' ')
      }
    }
  }
  return ''
}

/** Tail footer: the turn-tail node seat (actions + extension chain live inside
 *  the tail renderer; grouping only collects keys present in the flow order). */
function TurnTail({ group, seat }: { readonly group: TurnGroup; readonly seat: TurnContainerSeatProps }): ReactNode {
  if (group.tailKey === null) return null
  return (
    <div className={css.turnTail} data-turn-section="tail">
      <ChatNodeSeat nodeKey={group.tailKey} {...seat} />
    </div>
  )
}

export const TurnContainer = memo(function TurnContainer({
  group, nodes, processItems, expandedProcess, onToggleProcess, activity, onResume, ...seat
}: TurnContainerProps): ReactNode {
  const excerpt = questionExcerpt(group, nodes)
  const label = stateLabel(group, seat.t)
  return (
    <section
      className={css.turnContainer}
      data-turn-id={group.turn}
      data-turn-status={group.status}
      data-turn-end-kind={group.endKind ?? undefined}
      data-turn-resumable={group.resumable ? '' : undefined}
    >
      <header className={css.turnHeader} data-turn-header>
        <span className={css.turnBadge}>{seat.t('chat.turnBadge', { turn: group.turn })}</span>
        {excerpt !== '' && <span className={css.turnExcerpt} title={excerpt}>{excerpt}</span>}
        {label !== '' && (
          <span className={css.turnState} data-state={stateTone(group)}>{label}</span>
        )}
        {group.seconds !== null && (
          <span className={css.turnDuration}>{formatRunDuration(group.seconds * 1000, seat.t)}</span>
        )}
      </header>
      {group.userKeys.length > 0 && (
        <div className={css.turnQuestion} data-turn-section="question">
          {group.userKeys.map(key => <ChatNodeSeat key={key} nodeKey={key} {...seat} />)}
        </div>
      )}
      {group.resumedAt !== null && (
        <div className={css.turnBreakpoint} data-turn-section="breakpoint" data-turn-resumed="">
          <span>{seat.t('chat.turnBreakpoint')}</span>
        </div>
      )}
      {group.answerKeys.length > 0 && (
        <div className={css.turnAnswer} data-turn-section="answer">
          <DocumentAnswerContext.Provider value={true}>
            {group.answerKeys.map(key => <ChatNodeSeat key={key} nodeKey={key} {...seat} />)}
          </DocumentAnswerContext.Provider>
        </div>
      )}
      {(processItems.length > 0 || activity !== null) && (
        <div className={css.turnProcess} data-turn-section="process">
          {processItems.map((item) => {
            if (item.type === 'summary') {
              return (
                <ProcessSummaryRow
                  key={`summary-${item.turn}`}
                  turn={item.turn}
                  stats={item.stats}
                  expanded={expandedProcess}
                  onToggle={onToggleProcess}
                  t={seat.t}
                />
              )
            }
            if (item.type === 'live') {
              return (
                <ProcessLiveRow
                  key={`live-${item.turn}`}
                  turn={item.turn}
                  stats={item.stats}
                  current={item.current}
                  turnStart={item.turnStart}
                  expanded={expandedProcess}
                  onToggle={onToggleProcess}
                  t={seat.t}
                />
              )
            }
            return <ChatNodeSeat key={item.key} nodeKey={item.key} {...seat} />
          })}
          {activity}
        </div>
      )}
      {group.breakpointKeys.map(key => (
        <div key={key} className={css.turnBreakpoint} data-turn-section="breakpoint">
          <span>{seat.t('chat.turnBreakpoint')}</span>
        </div>
      ))}
      {group.resumable && onResume !== undefined && (
        <div className={css.turnResume} data-turn-section="resume">
          <button type="button" className={css.turnResumeButton} onClick={onResume}>
            {seat.t('chat.turnResume')}
          </button>
        </div>
      )}
      <TurnTail group={group} seat={seat} />
    </section>
  )
})
