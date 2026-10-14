// UiBlock: renders a settled ```ui fence as a stack of whitelist components.
// The payload is a JSON array of { component, props } entries (a bare object
// is accepted and wrapped). Degradation ladder, from mildest to strongest:
//   entry throws at render    → UiErrorBoundary shows 'render failed + source' for that entry
//   unknown component name    → that entry shows an 'unregistered' card
//   payload is not valid JSON → the whole fence shows the parse-failure card
// While the message is streaming the fence stays a plain code block (the
// render.tsx settle rule), so partial JSON never reaches this component.

import type { ReactNode } from 'react'
import css from './UiBlock.module.css'
import { parseUiEntries } from './protocol.ts'
import type { UiEntry } from './protocol.ts'
import {
  Alert, KeyPoints, Progress, StatRow, Timeline, Verdict,
  alertProps, keyPointsProps, progressProps, statRowProps, timelineProps, verdictProps,
} from './components.tsx'
import type { UiActionDispatch } from './components.tsx'
import { UiErrorBoundary } from './UiErrorBoundary.tsx'

export interface UiBlockProps {
  /** The fenced JSON payload (info string removed). */
  code: string
  /** Injected by the host chat: sends a prompt into the current session. */
  dispatch?: UiActionDispatch | undefined
}

type EntryRenderer = (entry: UiEntry, dispatch: UiActionDispatch | undefined) => ReactNode

// A Map, not a plain object: component names are model-authored, so a name
// like "constructor" must NOT resolve through Object.prototype.
const ENTRY_RENDERERS: ReadonlyMap<string, EntryRenderer> = new Map<string, EntryRenderer>([
  ['Verdict', entry => <Verdict {...verdictProps(entry.props)} />],
  ['Alert', (entry, dispatch) => <Alert {...alertProps(entry.props)} dispatch={dispatch} />],
  ['KeyPoints', entry => <KeyPoints {...keyPointsProps(entry.props)} />],
  ['StatRow', entry => <StatRow {...statRowProps(entry.props)} />],
  ['Progress', entry => <Progress {...progressProps(entry.props)} />],
  ['Timeline', entry => <Timeline {...timelineProps(entry.props)} />],
])

function renderEntry(entry: UiEntry, index: number, dispatch: UiActionDispatch | undefined): ReactNode {
  const renderer = ENTRY_RENDERERS.get(entry.component)
  const source = JSON.stringify(entry, null, 2)
  return (
    <UiErrorBoundary key={index} source={source}>
      {renderer === undefined
        ? (
          <div className={css.entryFallback}>
            <span className={css.fallbackBadge}>未注册的组件：{entry.component}</span>
            <pre className={css.fallbackCode}>{source}</pre>
          </div>
        )
        : renderer(entry, dispatch)}
    </UiErrorBoundary>
  )
}

export function UiBlock({ code, dispatch }: UiBlockProps) {
  const entries = parseUiEntries(code)
  if (entries === null) {
    return (
      <div className={css.entryFallback}>
        <span className={css.fallbackBadge}>ui 组件解析失败</span>
        <pre className={css.fallbackCode}>{code}</pre>
      </div>
    )
  }
  return (
    <div className={css.root}>
      {entries.map((entry, index) => renderEntry(entry, index, dispatch))}
    </div>
  )
}
