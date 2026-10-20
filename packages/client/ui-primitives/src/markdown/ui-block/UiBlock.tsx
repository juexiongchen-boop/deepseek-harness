// UiBlock: renders a settled ```ui fence as a stack of whitelist modules.
// The payload is a JSON array of { component|module, props, bind? } entries
// (a bare object is accepted and wrapped). Module registry v2 (modular
// answer, 需求文档 M1-M7): text / points / stat / progress / flow / code /
// html — each rendered inside the module-card chrome (type icon + name +
// live/frozen badge when bound) — alongside the v1 bare components
// (Verdict/Alert/KeyPoints/StatRow/Progress/Timeline). Degradation ladder,
// from mildest to strongest:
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
import type { UiBindResolution, UiBindResolver, UiEntry } from './protocol.ts'
import {
  Alert, FlowView, KeyPoints, Progress, StatRow, Timeline, Verdict,
  alertProps, flowProps, keyPointsProps, progressProps, statRowProps, timelineProps, verdictProps,
} from './components.tsx'
import type { UiActionDispatch } from './components.tsx'
import { StatModule, statModuleProps } from './StatModule.tsx'
import { UiErrorBoundary } from './UiErrorBoundary.tsx'

export interface UiBlockProps {
  /** The fenced JSON payload (info string removed). */
  code: string
  /** Injected by the host chat: sends a prompt into the session. */
  dispatch?: UiActionDispatch | undefined
  /**
   * Live-binding resolver (modular answer P1): supplied by a store-owning
   * layer; called once per entry that declares `bind`, returning live data
   * merged OVER the static props plus the card badge state (live / frozen).
   * Absent = every entry renders statically, badges hidden.
   */
  bindResolver?: UiBindResolver | undefined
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
  ['stat', entry => <StatModule {...statModuleProps(entry.props)} />],
  ['progress', entry => <Progress {...progressProps(entry.props)} />],
  ['flow', entry => <FlowView {...flowProps(entry.props)} />],
  ['code', entry => (
    <CodeBlock
      code={asString(entry.props.code)}
      lang={asString(entry.props.lang) || undefined}
    />
  )],
  ['html', entry => <HtmlArtifactBlock code={asString(entry.props.html) || asString(entry.props.code)} />],
])

/** Module-card chrome metadata for the v2 modules (type icon + display name). */
export const MODULE_META: ReadonlyMap<string, { readonly name: string; readonly icon: string }> = new Map([
  ['text', { name: '文本', icon: 'M4 6h16M4 12h16M4 18h10' }],
  ['points', { name: '要点', icon: 'M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11' }],
  ['stat', { name: '统计', icon: 'M3 3v18h18M8 17V9m5 8V5m5 12v-6' }],
  ['progress', { name: '进度', icon: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2' }],
  ['flow', { name: '流程', icon: 'M6 3v12m0 0a3 3 0 103 3M6 15a3 3 0 00-3 3m15-12a3 3 0 10-3-3M9 6h6m0 0a3 3 0 003 3v6' }],
  ['code', { name: '代码', icon: 'M8 6l-6 6 6 6m8-12l6 6-6 6' }],
  ['html', { name: 'HTML', icon: 'M8 6l-6 6 6 6m8-12l6 6-6 6M14 4l-4 16' }],
])

// Model-authored names drift in case ("alert", "Verdict", "KeyPoints" as
// "keypoints"): the lookup normalizes through a lowercase alias table before
// declaring a name unregistered (degradation rule — a case slip must never
// break the card). v2 module names are already lowercase and pass through.
const NAME_ALIASES: ReadonlyMap<string, string> = new Map([
  ['verdict', 'Verdict'],
  ['alert', 'Alert'],
  ['keypoints', 'KeyPoints'],
  ['statrow', 'StatRow'],
  ['timeline', 'Timeline'],
  // v2 module names: case variants ("Stat", "Points", "Flow") resolve to the module.
  ['text', 'text'],
  ['points', 'points'],
  ['stat', 'stat'],
  ['flow', 'flow'],
  ['code', 'code'],
  ['html', 'html'],
])

/** Resolve the registered name for a model-authored component/module name. */
export function normalizeModuleName(name: string): string {
  if (ENTRY_RENDERERS.has(name)) return name
  return NAME_ALIASES.get(name.toLowerCase()) ?? name
}

/** Module-card chrome (shared by declared entries and the modularize extraction path). */
export function ModuleCard({ name, icon, badge, children }: {
  name: string
  icon: string
  badge?: 'live' | 'frozen' | undefined
  children: ReactNode
}): ReactNode {
  return (
    <section className={css.modCard}>
      <div className={css.modHead}>
        <span className={css.modIcon}>
          <svg viewBox="0 0 24 24" aria-hidden className={css.icon}><path d={icon} /></svg>
        </span>
        <span className={css.modName}>{name}</span>
        {badge === 'live' && (
          <span className={css.modLive}><span className={css.modPulse} aria-hidden />实时同步中</span>
        )}
        {badge === 'frozen' && <span className={css.modFrozen}>已定格 · 任务结束</span>}
      </div>
      <div className={css.modBody}>{children}</div>
    </section>
  )
}

function renderEntry(
  entry: UiEntry,
  index: number,
  dispatch: UiActionDispatch | undefined,
  resolution: UiBindResolution | undefined,
): ReactNode {
  const name = normalizeModuleName(entry.component)
  const renderer = ENTRY_RENDERERS.get(name)
  const source = JSON.stringify(entry, null, 2)
  const effective = name === entry.component ? entry : { ...entry, component: name }
  const body = renderer === undefined
    ? (
      <div className={css.entryFallback}>
        <span className={css.fallbackBadge}>未注册的组件：{entry.component}</span>
        <pre className={css.fallbackCode}>{source}</pre>
      </div>
    )
    : renderer(effective, dispatch)
  const meta = MODULE_META.get(name)
  const badge = resolution?.frozen === true ? 'frozen' as const
    : resolution?.live === true ? 'live' as const
      : undefined
  return (
    <UiErrorBoundary key={index} source={source}>
      {meta === undefined
        ? body
        : <ModuleCard name={meta.name} icon={meta.icon} badge={badge}>{body}</ModuleCard>}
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
        // P1: a bound entry's live data merges over its static props before
        // the module renderer sees them; the badge rides the resolution.
        const resolution = entry.bind !== undefined && bindResolver !== undefined
          ? bindResolver(entry)
          : undefined
        const effective = resolution === undefined
          ? entry
          : { ...entry, props: { ...entry.props, ...resolution.props } }
        return renderEntry(effective, index, dispatch, resolution)
      })}
    </div>
  )
}
