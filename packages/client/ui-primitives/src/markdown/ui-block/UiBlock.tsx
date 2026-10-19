// UiBlock: renders a settled ```ui fence as a stack of whitelist modules.
// The payload is a JSON array of { component|module, props, bind? } entries
// (a bare object is accepted and wrapped). Module registry v2 (modular
// answer, 需求文档 M1-M7): text / points / stat / progress / code / html
// alongside the v1 components (Verdict/Alert/KeyPoints/StatRow/Progress/
// Timeline). Degradation ladder, from mildest to strongest:
//   entry throws at render    → UiErrorBoundary shows 'render failed + source' for that entry
//   unknown component name    → that entry shows an 'unregistered' card
//   payload is not valid JSON → the whole fence shows the parse-failure card
// While the message is streaming the fence renders the LoadingBlock (never
// the raw source), so partial JSON never reaches this component.

import type { ReactNode } from 'react'
import { CodeBlock } from '../CodeBlock.tsx'
import { HtmlArtifactBlock } from '../HtmlArtifactBlock.tsx'
import { MarkdownText } from '../MarkdownText.tsx'
import css from './UiBlock.module.css'
import { asString, parseUiEntries } from './protocol.ts'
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
  /**
   * Live-binding resolver hook (modular answer P1): supplied by a layer with
   * store access; called once per entry that declares `bind`, returning live
   * data merged OVER the static props. Absent = entries render statically.
   */
  bindResolver?: ((entry: UiEntry) => Record<string, unknown> | undefined) | undefined
}

type EntryRenderer = (entry: UiEntry, dispatch: UiActionDispatch | undefined) => ReactNode

// A Map, not a plain object: module names are model-authored, so a name
// like "constructor" must NOT resolve through Object.prototype.
const ENTRY_RENDERERS: ReadonlyMap<string, EntryRenderer> = new Map<string, EntryRenderer>([
  ['Verdict', entry => <Verdict {...verdictProps(entry.props)} />],
  ['Alert', (entry, dispatch) => <Alert {...alertProps(entry.props)} dispatch={dispatch} />],
  ['KeyPoints', entry => <KeyPoints {...keyPointsProps(entry.props)} />],
  ['StatRow', entry => <StatRow {...statRowProps(entry.props)} />],
  ['Progress', entry => <Progress {...progressProps(entry.props)} />],
  ['Timeline', entry => <Timeline {...timelineProps(entry.props)} />],
  // ---- modular-answer modules (需求文档 M1-M7) ----
  ['text', (entry, dispatch) => (
    <MarkdownText
      text={asString(entry.props.md) || asString(entry.props.text)}
      onUiAction={dispatch}
    />
  )],
  ['points', entry => <KeyPoints {...keyPointsProps(entry.props)} />],
  ['stat', entry => <StatRow {...statRowProps(entry.props)} />],
  ['progress', entry => <Progress {...progressProps(entry.props)} />],
  ['code', entry => (
    <CodeBlock
      code={asString(entry.props.code)}
      lang={asString(entry.props.lang) || undefined}
    />
  )],
  ['html', entry => <HtmlArtifactBlock code={asString(entry.props.html) || asString(entry.props.code)} />],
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

export function UiBlock({ code, dispatch, bindResolver }: UiBlockProps) {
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
      {entries.map((entry, index) => {
        // P1 hook: a bound entry's live data merges over its static props
        // before the module renderer sees them.
        const resolved = entry.bind !== undefined && bindResolver !== undefined
          ? bindResolver(entry)
          : undefined
        const effective = resolved === undefined
          ? entry
          : { ...entry, props: { ...entry.props, ...resolved } }
        return renderEntry(effective, index, dispatch)
      })}
    </div>
  )
}
