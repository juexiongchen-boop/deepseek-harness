// Recovery dock: one ephemeral status card above the composer. Event bodies
// load only after an explicit details gesture; acknowledge stays epoch-bound.

import type { Context } from '@deepseek-ai/cordis'
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  SessionId, SessionRecoverySnapshot, SessionRecoveryState,
} from '@deepseek-ai/dsh-client-runtime/client'
import type { RpcResult, SessionEvent } from '@deepseek-ai/dsh-client-connection/client'
import { NS } from '../locales.ts'
import css from './RecoveryDock.module.css'

/** Recovery RPCs injected by the package assembly, already unwrapped from RpcResponse. */
export interface RecoveryDockInjected {
  loadDetails(request: { sessionId: SessionId; epoch: number }): Promise<RpcResult<{ events: SessionEvent[] }>>
  acknowledge(request: { sessionId: SessionId; epoch: number }): Promise<RpcResult<{ acknowledged: true }>>
}

/** Full input-dock props: owner/session kit, recovery callbacks, and locale. */
export type RecoveryDockProps = PropsRuntime<'conversation.input.dock'> & RecoveryDockInjected & PropsLocale<'conversation'>

type DetailsState = {
  epoch: number
  status: 'loading' | 'ready' | 'error'
  events: readonly SessionEvent[]
  message: string | null
}

type AcknowledgeState = {
  epoch: number
  status: 'pending' | 'done' | 'error'
  message: string | null
}

const TITLE_KEYS = {
  detected: 'recovery.detected.title',
  comparing: 'recovery.comparing.title',
  reloading: 'recovery.reloading.title',
  review: 'recovery.review.title',
  ready: 'recovery.ready.title',
  manual: 'recovery.manual.title',
} as const

const PROGRESS: Record<SessionRecoveryState, number> = {
  detected: 18,
  comparing: 46,
  reloading: 74,
  review: 100,
  ready: 100,
  manual: 100,
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function eventDataText(data: unknown): string {
  const json = JSON.stringify(data, null, 2)
  return json === undefined ? String(data) : json
}

function RecoveryIcon({ state }: { state: SessionRecoveryState }) {
  const paths: Record<SessionRecoveryState, ReactNode> = {
    detected: <><path d="M12 9v4M12 17h.01" /><circle cx="12" cy="12" r="9" /></>,
    comparing: <path d="M4 7h16M4 12h10M4 17h7" />,
    reloading: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6.1 8.1A7 7 0 0 1 18.7 7L20 12M4 12l1.3 5a7 7 0 0 0 12.6-1.1" /></>,
    review: <path d="M6 4h12v16H6zM9 8h6M9 12h6M9 16h3" />,
    ready: <path d="m5 12 4 4L19 6" />,
    manual: <><path d="M12 9v4M12 17h.01" /><path d="M10.3 4.6 2.8 18a2 2 0 0 0 1.8 3h14.8a2 2 0 0 0 1.8-3L13.7 4.6a2 2 0 0 0-3.4 0Z" /></>,
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[state]}
    </svg>
  )
}

function diagnosticText(recovery: SessionRecoverySnapshot, details: DetailsState | null): string {
  return [
    `state: ${recovery.state}`,
    `epoch: ${recovery.epoch}`,
    `attempt: ${recovery.attempt}`,
    `pendingCount: ${recovery.pendingCount}`,
    `currentStep: ${recovery.currentStep}`,
    `revision: ${recovery.revision ?? '-'}`,
    `diagnosticCode: ${recovery.diagnosticCode ?? '-'}`,
    ...(details?.status === 'ready'
      ? details.events.map(event => `event ${event.seq} ${event.type}: ${eventDataText(event.data)}`)
      : []),
  ].join('\n')
}

/** Single-card recovery status with on-demand details and explicit review acknowledgement. */
export function RecoveryDock({ sessionId, useSession, loadDetails, acknowledge, t }: RecoveryDockProps) {
  const recovery = useSession(snapshot => snapshot.recovery) ?? null
  const [expandedEpoch, setExpandedEpoch] = useState<number | null>(null)
  const [detailsState, setDetailsState] = useState<DetailsState | null>(null)
  const [detailsRevision, setDetailsRevision] = useState(0)
  const [ackState, setAckState] = useState<AcknowledgeState | null>(null)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'fallback'>('idle')
  const detailsId = useId()
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null)
  const epoch = recovery?.epoch ?? -1
  const expanded = recovery !== null && expandedEpoch === recovery.epoch
  const details = detailsState?.epoch === epoch ? detailsState : null
  const acknowledgement = ackState?.epoch === epoch ? ackState : null

  useEffect(() => {
    if (epoch < 0 || expandedEpoch !== epoch) return
    const requestEpoch = epoch
    let active = true
    setDetailsState({ epoch: requestEpoch, status: 'loading', events: [], message: null })
    void loadDetails({ sessionId, epoch: requestEpoch }).then((result) => {
      if (!active) return
      if (result.ok) {
        setDetailsState({ epoch: requestEpoch, status: 'ready', events: result.value.events, message: null })
      } else {
        setDetailsState({ epoch: requestEpoch, status: 'error', events: [], message: result.error.message })
      }
    }).catch((error: unknown) => {
      if (active) setDetailsState({ epoch: requestEpoch, status: 'error', events: [], message: errorText(error) })
    })
    return () => { active = false }
  }, [expandedEpoch, epoch, sessionId, loadDetails, detailsRevision])

  useEffect(() => {
    setCopyState('idle')
  }, [epoch])

  useEffect(() => {
    if (copyState !== 'fallback') return
    fallbackRef.current?.focus()
    fallbackRef.current?.select()
  }, [copyState])

  if (recovery === null) return null

  const acknowledgeReview = async (): Promise<void> => {
    const requestEpoch = recovery.epoch
    setAckState({ epoch: requestEpoch, status: 'pending', message: null })
    try {
      const result = await acknowledge({ sessionId, epoch: requestEpoch })
      if (!result.ok) {
        setAckState(current => current?.epoch === requestEpoch
          ? { epoch: requestEpoch, status: 'error', message: result.error.message }
          : current)
        return
      }
      setAckState(current => current?.epoch === requestEpoch
        ? { epoch: requestEpoch, status: 'done', message: null }
        : current)
    } catch (error) {
      setAckState(current => current?.epoch === requestEpoch
        ? { epoch: requestEpoch, status: 'error', message: errorText(error) }
        : current)
    }
  }

  const copyDiagnostic = async (): Promise<void> => {
    const text = diagnosticText(recovery, details)
    try {
      if (navigator.clipboard?.writeText === undefined) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(text)
      setCopyState('copied')
    } catch {
      setCopyState('fallback')
    }
  }

  const acknowledgeBusy = acknowledgement?.status === 'pending' || acknowledgement?.status === 'done'
  const diagnostic = diagnosticText(recovery, details)

  return (
    <section className={css.dock} data-recovery-dock="" data-recovery-state={recovery.state} aria-live="polite">
      <div className={css.summary}>
        <span className={css.icon}><RecoveryIcon state={recovery.state} /></span>
        <div className={css.heading}>
          <h3>{t(TITLE_KEYS[recovery.state])}</h3>
          <p>{t('recovery.currentStep', { step: recovery.currentStep })}</p>
        </div>
      </div>
      <div className={css.metrics}>
        <span>{t('recovery.attempt', { count: recovery.attempt })}</span>
        <span>{t('recovery.pendingCount', { count: recovery.pendingCount })}</span>
      </div>
      <div
        className={css.track}
        role="progressbar"
        aria-label={t('recovery.progress')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={PROGRESS[recovery.state]}
      >
        <i style={{ width: `${PROGRESS[recovery.state]}%` }} />
      </div>
      <div className={css.actions}>
        <button
          type="button"
          className={css.action}
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => {
            setExpandedEpoch(current => current === recovery.epoch ? null : recovery.epoch)
            setCopyState('idle')
          }}
        >
          {expanded ? t('recovery.details.hide') : t('recovery.details.show')}
        </button>
        {recovery.state === 'review' && (
          <button
            type="button"
            className={css.primaryAction}
            disabled={acknowledgeBusy}
            onClick={() => { void acknowledgeReview() }}
          >
            {acknowledgement?.status === 'pending' ? t('recovery.acknowledge.pending') : t('recovery.acknowledge')}
          </button>
        )}
        {recovery.state === 'manual' && (
          <button type="button" className={css.action} onClick={() => { void copyDiagnostic() }}>
            {copyState === 'copied' ? t('recovery.diagnostic.copied') : t('recovery.diagnostic.copy')}
          </button>
        )}
      </div>
      {acknowledgement?.status === 'done' && <p className={css.feedback} role="status">{t('recovery.acknowledge.done')}</p>}
      {acknowledgement?.status === 'error' && <p className={css.error} role="alert">{acknowledgement.message}</p>}
      {copyState === 'fallback' && (
        <textarea ref={fallbackRef} className={css.fallback} readOnly value={diagnostic} aria-label={t('recovery.diagnostic.fallback')} />
      )}
      {expanded && (
        <div id={detailsId} className={css.details}>
          <dl className={css.diagnostics}>
            <div><dt>{t('recovery.epoch')}</dt><dd>{recovery.epoch}</dd></div>
            <div><dt>{t('recovery.revision')}</dt><dd>{recovery.revision ?? '-'}</dd></div>
            <div><dt>{t('recovery.diagnosticCode')}</dt><dd>{recovery.diagnosticCode ?? '-'}</dd></div>
          </dl>
          {details?.status === 'loading' && <p className={css.feedback}>{t('recovery.details.loading')}</p>}
          {details?.status === 'error' && <p className={css.error} role="alert">{details.message}</p>}
          {details?.status === 'ready' && details.events.length === 0 && <p className={css.feedback}>{t('recovery.details.empty')}</p>}
          {details?.status === 'ready' && details.events.length > 0 && (
            <ol className={css.events} aria-label={t('recovery.details.events')}>
              {details.events.map(event => (
                <li key={event.seq}>
                  <div className={css.eventHead}><code>{event.seq}</code><strong>{event.type}</strong></div>
                  <pre>{eventDataText(event.data)}</pre>
                </li>
              ))}
            </ol>
          )}
          <button type="button" className={css.action} onClick={() => { setDetailsRevision(value => value + 1) }}>
            {t('recovery.details.retry')}
          </button>
        </div>
      )}
    </section>
  )
}

/** Recovery dock registrant, ordered between the plan strip and queue rows. */
export const recoveryDockEntry = {
  name: 'conversation-recovery-dock',
  inject: ['slots', 'conversation', 'sessions'],
  /** Register the recovery card at the contract-fixed input-dock order 15. */
  apply(ctx: Context): void {
    ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock',
      id: 'recovery',
      order: 15,
      locale: NS,
      inject: (sessionId: SessionId): RecoveryDockInjected => {
        const actx = ctx.sessions.scope(sessionId)
        if (actx === undefined) throw new Error(`recovery dock: session "${sessionId}" resolved no scope`)
        const conversation = actx.get('conversation')
        if (conversation === undefined) throw new Error('recovery dock: conversation service unavailable')
        return {
          loadDetails: request => conversation.recoveryDetails(request.epoch),
          acknowledge: request => conversation.recoveryAcknowledge(request.epoch),
        }
      },
    }, RecoveryDock))
  },
}
