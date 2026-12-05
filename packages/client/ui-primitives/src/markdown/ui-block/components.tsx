// The six whitelist components of the ```ui fence. Visual language mirrors
// the accepted RichBlocks demos: Verdict = first-glance conclusion bar,
// Alert = needs-action card, KeyPoints = extracted takeaways, StatRow =
// supporting numbers, Progress = completion bars, Timeline = steps. Every
// color comes from dsw semantic tokens (state-warn / state-error /
// state-success / business-primary) so all six follow the active skin —
// no hardcoded palette. Zero emoji; icons are inline stroke SVGs.

import { Fragment } from 'react'
import type { ReactNode } from 'react'
import css from './UiBlock.module.css'
import {
  asAction, asNumber, asRecordArray, asString, asStringArray, asTone,
} from './protocol.ts'
import type { AlertProps, KeyPointsProps, ProgressProps, StatRowProps, TimelineProps, UiAction, VerdictProps } from './protocol.ts'

/** Dispatch an action's prompt into the session; undefined where no dispatcher was injected. */
export type UiActionDispatch = (prompt: string) => void

function Icon({ path, className }: { path: string; className?: string | undefined }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className ?? css.icon}>
      <path d={path} />
    </svg>
  )
}

const ICONS = {
  verdict: 'M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10zM9 12l2 2 4-4',
  alert: 'M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0zM12 9v4M12 17h.01',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
  spark: 'M12 2l2.4 7.2H22l-6 4.6 2.3 7.2-6.3-4.5-6.3 4.5L8 13.8 2 9.2h7.6z',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
} as const

export function Verdict({ tone = 'dark', title, meta }: VerdictProps): ReactNode {
  return (
    <div className={`${css.verdict} ${tone === 'red' ? css.verdictRed : ''}`}>
      <span className={css.verdictIcon}><Icon path={tone === 'red' ? ICONS.alert : ICONS.verdict} /></span>
      <span className={css.verdictText}>{title}</span>
      {meta !== undefined && meta !== '' && <span className={css.verdictMeta}>{meta}</span>}
    </div>
  )
}

export function Alert({ tone = 'amber', title, desc, action, dispatch }: AlertProps & { dispatch?: UiActionDispatch | undefined }): ReactNode {
  return (
    <div className={`${css.alert} ${tone === 'red' ? css.alertRed : ''}`}>
      <span className={css.alertIcon}><Icon path={tone === 'red' ? ICONS.alert : ICONS.clock} /></span>
      <span className={css.alertBody}>
        <span className={css.alertTitle}>{title}</span>
        {desc !== undefined && desc !== '' && <span className={css.alertDesc}>{desc}</span>}
      </span>
      {action !== undefined && (
        <AlertButton action={action} tone={tone} dispatch={dispatch} />
      )}
    </div>
  )
}

function AlertButton({ action, tone, dispatch }: { action: UiAction; tone: 'amber' | 'red'; dispatch: UiActionDispatch | undefined }): ReactNode {
  return (
    <button
      type="button"
      className={`${css.alertAction} ${tone === 'red' ? css.alertActionRed : ''}`}
      disabled={dispatch === undefined}
      title={dispatch === undefined ? '当前会话不支持快捷操作' : action.prompt}
      onClick={() => dispatch?.(action.prompt)}
    >
      <Icon path={ICONS.send} className={css.actionIcon} />
      {action.label}
    </button>
  )
}

export function KeyPoints({ title, points }: KeyPointsProps): ReactNode {
  return (
    <div className={css.keypoints}>
      {title !== undefined && title !== '' && (
        <div className={css.keypointsTitle}><Icon path={ICONS.spark} />{title}</div>
      )}
      <ul className={css.keypointsList}>
        {points.map((point, index) => (
          <li key={index}><span className={css.keypointDot} />{point}</li>
        ))}
      </ul>
    </div>
  )
}

export function StatRow({ items }: StatRowProps): ReactNode {
  return (
    <div className={css.statRow}>
      {items.map((item, index) => (
        <div key={index} className={`${css.stat} ${item.tone === 'good' ? css.statGood : ''} ${item.tone === 'bad' ? css.statBad : ''}`}>
          <span className={css.statValue}>
            {item.value}
            {item.unit !== undefined && item.unit !== '' && <em className={css.statUnit}>{item.unit}</em>}
          </span>
          <span className={css.statLabel}>{item.label}</span>
          {item.delta !== undefined && item.delta !== '' && (
            <span className={`${css.statDelta} ${item.deltaTone === 'up' ? css.deltaUp : ''} ${item.deltaTone === 'down' ? css.deltaDown : ''}`}>
              {item.delta}
            </span>
          )}
        </div>
      ))}
    </div>
  )
}

export function Progress({ items }: ProgressProps): ReactNode {
  return (
    <div className={css.progress}>
      {items.map((item, index) => {
        const pct = Math.max(0, Math.min(100, item.value))
        return (
          <div key={index} className={css.progressItem}>
            <span className={css.progressLabel}>{item.label}</span>
            <span className={css.progressTrack}>
              <span className={css.progressFill} style={{ width: `${pct}%` }} />
            </span>
            {/* 100% 完成的任务读「已完成」，不留一个裸的 100（用户拍板 2026-10-20）。 */}
            <span className={css.progressPct}>{pct >= 100 ? '已完成' : Math.round(pct)}</span>
          </div>
        )
      })}
    </div>
  )
}

export function Timeline({ items }: TimelineProps): ReactNode {
  return (
    <div className={css.timeline}>
      {items.map((item, index) => (
        <div key={index} className={css.timelineItem}>
          {item.time !== undefined && item.time !== '' && <span className={css.timelineTime}>{item.time}</span>}
          <span className={css.timelineTitle}>{item.title}</span>
          {item.desc !== undefined && item.desc !== '' && <span className={css.timelineDesc}>{item.desc}</span>}
        </div>
      ))}
    </div>
  )
}

/** Flow module (M5): a state-aware node chain — done / current / todo. */
export interface FlowItem {
  readonly time?: string | undefined
  readonly title: string
  readonly desc?: string | undefined
  readonly state?: 'done' | 'current' | 'todo' | undefined
}

export interface FlowProps {
  readonly items: readonly FlowItem[]
}

export function FlowView({ items }: FlowProps): ReactNode {
  return (
    <div className={css.flow}>
      {items.map((item, index) => (
        <Fragment key={index}>
          {index > 0 && <span className={css.flowArrow} aria-hidden>→</span>}
          <span className={`${css.flowStep} ${item.state === 'done' ? css.flowDone : ''} ${item.state === 'current' ? css.flowCurrent : ''}`}>
            <span className={css.flowTitle}>{item.title}</span>
            {item.time !== undefined && item.time !== '' && <span className={css.flowTime}>{item.time}</span>}
            {item.desc !== undefined && item.desc !== '' && <span className={css.flowDesc}>{item.desc}</span>}
          </span>
        </Fragment>
      ))}
    </div>
  )
}

// ---- prop coercion: model-authored JSON → component props (defaults, never throws) ----

export function verdictProps(raw: Record<string, unknown>): VerdictProps {
  return {
    tone: asTone(raw.tone, ['dark', 'red'] as const, 'dark'),
    title: asString(raw.title, '结论'),
    meta: asString(raw.meta) || undefined,
  }
}

export function alertProps(raw: Record<string, unknown>): AlertProps & { action?: UiAction | undefined } {
  return {
    tone: asTone(raw.tone, ['amber', 'red'] as const, 'amber'),
    title: asString(raw.title, '注意'),
    desc: asString(raw.desc) || undefined,
    action: asAction(raw.action),
  }
}

export function keyPointsProps(raw: Record<string, unknown>): KeyPointsProps {
  return {
    title: asString(raw.title) || undefined,
    points: asStringArray(raw.points),
  }
}

export function statRowProps(raw: Record<string, unknown>): StatRowProps {
  return {
    items: asRecordArray(raw.items).map((item) => {
      const tone = asTone(item.tone, ['good', 'bad'] as const, '' as const)
      const deltaTone = asTone(item.deltaTone, ['up', 'down'] as const, '' as const)
      return {
        label: asString(item.label, '—'),
        value: typeof item.value === 'number' ? String(item.value) : asString(item.value, '0'),
        unit: asString(item.unit) || undefined,
        delta: asString(item.delta) || undefined,
        deltaTone: deltaTone === '' ? undefined : deltaTone,
        tone: tone === '' ? undefined : tone,
      }
    }),
  }
}

export function progressProps(raw: Record<string, unknown>): ProgressProps {
  return {
    items: asRecordArray(raw.items).map(item => ({
      label: asString(item.label, '—'),
      value: asNumber(item.value, 0),
    })),
  }
}

export function timelineProps(raw: Record<string, unknown>): TimelineProps {
  return {
    items: asRecordArray(raw.items).map(item => ({
      time: asString(item.time) || undefined,
      title: asString(item.title, '—'),
      desc: asString(item.desc) || undefined,
    })),
  }
}

export function flowProps(raw: Record<string, unknown>): FlowProps {
  return {
    items: asRecordArray(raw.items).map(item => ({
      time: asString(item.time) || undefined,
      title: asString(item.title, '—'),
      desc: asString(item.desc) || undefined,
      state: asTone(item.state, ['done', 'current', 'todo'] as const, 'todo' as const),
    })),
  }
}
