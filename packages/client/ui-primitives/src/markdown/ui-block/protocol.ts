// ui-block protocol: the ```ui fence payload is a JSON array (a bare object
// is accepted and wrapped) of { component, props } entries. Every entry is
// model-authored untrusted data, so all access goes through the guards here:
// missing fields fall back to defaults instead of throwing (project rule:
// degradation, never a broken reply).

/** Action descriptor: clicking sends `prompt` into the current session as a user message. */
export interface UiAction {
  readonly label: string
  readonly prompt: string
}

/**
 * Live-binding descriptor for functional modules (stat / progress / flow):
 * the module's data comes from this source, not from model-authored props
 * (需求文档 R5: 禁止手填静态值冒充实时). `topic`/`id` key the session-level
 * module registry for cross-turn instance reuse and end-of-task freezing.
 */
export interface UiBind {
  readonly source: 'jobs' | 'goal' | 'todo' | 'usage' | 'turn'
  readonly live?: boolean | undefined
  readonly topic?: string | undefined
  readonly id?: string | undefined
}

const BIND_SOURCES = ['jobs', 'goal', 'todo', 'usage', 'turn'] as const

export interface VerdictProps {
  readonly tone?: 'dark' | 'red'
  readonly title: string
  readonly meta?: string | undefined
}

export interface AlertProps {
  readonly tone?: 'amber' | 'red'
  readonly title: string
  readonly desc?: string | undefined
  readonly action?: UiAction | undefined
}

export interface KeyPointsProps {
  readonly title?: string | undefined
  readonly points: readonly string[]
}

export interface StatItem {
  readonly label: string
  readonly value: string
  readonly unit?: string | undefined
  readonly delta?: string | undefined
  readonly deltaTone?: 'up' | 'down' | undefined
  readonly tone?: 'good' | 'bad' | undefined
}

export interface StatRowProps {
  readonly items: readonly StatItem[]
}

export interface ProgressItem {
  readonly label: string
  readonly value: number
}

export interface ProgressProps {
  readonly items: readonly ProgressItem[]
}

export interface TimelineItem {
  readonly time?: string | undefined
  readonly title: string
  readonly desc?: string | undefined
}

export interface TimelineProps {
  readonly items: readonly TimelineItem[]
}

/** One parsed fence entry after the loose-shape check. */
export interface UiEntry {
  readonly component: string
  readonly props: Record<string, unknown>
  readonly bind?: UiBind | undefined
}

/**
 * One live-binding resolution (modular answer P1): live data merged over the
 * entry's static props, plus the module card's badge state — `live` while the
 * bound task breathes, `frozen` as its final snapshot (需求文档 §3 结束定格).
 */
export interface UiBindResolution {
  readonly props: Record<string, unknown>
  readonly live?: boolean | undefined
  readonly frozen?: boolean | undefined
}

/** Store-owning layer's resolver, called once per bound entry at render time. */
export type UiBindResolver = (entry: UiEntry) => UiBindResolution | undefined

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value !== '' ? value : fallback
}

export function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function asStringArray(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

export function asRecordArray(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item))
    : []
}

export function asTone<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

export function asAction(value: unknown): UiAction | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const label = asString(record.label)
  const prompt = asString(record.prompt)
  return label !== '' && prompt !== '' ? { label, prompt } : undefined
}

/** Guard the optional live-binding field; an invalid bind is dropped, never fatal. */
export function asBind(value: unknown): UiBind | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const source = asTone(record.source, BIND_SOURCES, '' as const)
  if (source === '') return undefined
  return {
    source,
    ...(record.live === true ? { live: true } : {}),
    ...typeof record.topic === 'string' && record.topic !== '' ? { topic: record.topic } : {},
    ...typeof record.id === 'string' && record.id !== '' ? { id: record.id } : {},
  }
}

/**
 * Parse the fence payload into loose entries. Bare objects wrap into a
 * one-element list; anything else (non-JSON, arrays of scalars) yields null
 * so the caller shows the raw source instead. The module name is read from
 * `module` first (modular-answer protocol), falling back to `component`
 * (RichBlocks v1 protocol) — one fence, two vocabularies.
 */
export function parseUiEntries(code: string): readonly UiEntry[] | null {
  let payload: unknown
  try {
    payload = JSON.parse(code)
  } catch {
    return null
  }
  const list = Array.isArray(payload) ? payload : [payload]
  const entries: UiEntry[] = []
  for (const item of list) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
    const record = item as Record<string, unknown>
    const name = typeof record.module === 'string' && record.module !== ''
      ? record.module
      : record.component
    if (typeof name !== 'string' || name === '') return null
    const props = typeof record.props === 'object' && record.props !== null && !Array.isArray(record.props)
      ? record.props as Record<string, unknown>
      : {}
    const bind = asBind(record.bind)
    entries.push(bind === undefined ? { component: name, props } : { component: name, props, bind })
  }
  return entries
}
