// Module live-binding adapter (modular answer P1, 工程文档 §4): resolves a
// ui fence entry's `bind` descriptor into live module data from the session's
// projection/store snapshots, with the session-level freeze registry that
// gives every bound module its lifecycle (需求文档 §3: 关联存活 → 跨轮持续
// → 结束定格). Pure functions over plain snapshots — the React subscription
// lives in ChatView; this file never touches hooks.

import type { ConversationTimelineSnapshot, JobView } from '@deepseek-ai/dsh-client-runtime/client'
import type { UiBind, UiBindResolution, UiBindResolver, UiEntry } from '@deepseek-ai/dsh-client-ui-primitives'

export type { UiBindResolution, UiBindResolver }

/** Snapshot bundle ChatView subscribes once and hands over by ref. */
export interface BindSnapshots {
  /** goal projection: { goal: {objective, phase, roundsStarted, maxGoalRounds} | null }. */
  readonly goal: unknown
  /** todos projection: readonly todo items or null. */
  readonly todos: unknown
  /** tokenUsage projection: {outputTokens, cacheReadTokens, uncachedInputTokens, cacheWriteTokens}. */
  readonly tokenUsage: unknown
  /** contextPressure projection: {projectedTokens, contextWindow}. */
  readonly contextPressure: unknown
  /** jobs list mirror for this session. */
  readonly jobs: readonly JobView[] | undefined
  /** Chat timeline (turn source). */
  readonly timeline: ConversationTimelineSnapshot | undefined
}

// ---- structural readers (domain payloads read without importing domain packages) ----

interface GoalShape {
  goal: {
    objective: string
    phase: string
    roundsStarted: number
    maxGoalRounds: number
  } | null
}

interface TodoShape {
  content?: string
  status?: string
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
}

function goalOf(value: unknown): GoalShape['goal'] {
  const goal = asRecord(value)?.goal
  return (typeof goal === 'object' ? goal : null) as GoalShape['goal']
}

function todosOf(value: unknown): readonly TodoShape[] {
  return Array.isArray(value) ? value as readonly TodoShape[] : []
}

function numOf(record: Record<string, unknown> | undefined, key: string): number {
  const value = record?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function pctOf(done: number, total: number): number {
  return total <= 0 ? 0 : Math.min(100, Math.round((done / total) * 100))
}

function jobLive(job: JobView): boolean {
  return job.status === 'running' || job.status === 'stopping'
}

function todoDone(item: TodoShape): boolean {
  return item.status === 'completed' || item.status === 'done'
}

// ---- freeze registry (session-scoped, process-lifetime; 需求 §3) ----

const frozenRegistry = new Map<string, Readonly<Record<string, unknown>>>()

// Key granularity: session + source + topic/id + MODULE — two modules bound
// to the same task freeze their own shapes independently (进度条的 props
// 不能喂给统计行).
function freezeKey(sessionId: string, entry: UiEntry, bind: UiBind): string {
  return `${sessionId}:${bind.source}:${bind.topic ?? bind.id ?? ''}:${entry.component}`
}

function readFrozen(sessionId: string, entry: UiEntry, bind: UiBind): UiBindResolution | undefined {
  const props = frozenRegistry.get(freezeKey(sessionId, entry, bind))
  return props === undefined ? undefined : { props, frozen: true }
}

function writeFrozen(sessionId: string, entry: UiEntry, bind: UiBind, props: Record<string, unknown>): UiBindResolution {
  frozenRegistry.set(freezeKey(sessionId, entry, bind), props)
  return { props, frozen: true }
}

// ---- per-source resolution ----

function resolveGoal(entry: UiEntry, snapshots: BindSnapshots): UiBindResolution | undefined {
  const goal = goalOf(snapshots.goal)
  if (goal === null) return undefined
  const cap = goal.maxGoalRounds
  // Goal lifecycle phases on the wire: active / paused / complete / blocked.
  const ended = goal.phase === 'complete' || goal.phase === 'completed' || goal.phase === 'blocked'
  if (entry.component === 'progress') {
    const value = cap > 0 ? pctOf(goal.roundsStarted, cap) : 0
    const label = typeof entry.props.label === 'string' && entry.props.label !== '' ? entry.props.label : '目标进度'
    return { props: { items: [{ label, value }] }, live: !ended || undefined, frozen: ended || undefined }
  }
  if (entry.component === 'stat') {
    return {
      props: {
        data: {
          columns: ['指标', '数值'],
          rows: [
            ['已完成轮次', goal.roundsStarted],
            ['轮次上限', cap > 0 ? cap : '不限'],
          ],
        },
      },
      live: !ended || undefined,
      frozen: ended || undefined,
    }
  }
  return undefined
}

function resolveTodos(entry: UiEntry, snapshots: BindSnapshots): UiBindResolution | undefined {
  const list = todosOf(snapshots.todos)
  if (list.length === 0) return undefined
  const done = list.filter(todoDone).length
  const ended = done === list.length
  if (entry.component === 'progress') {
    const label = typeof entry.props.label === 'string' && entry.props.label !== '' ? entry.props.label : '待办完成'
    return { props: { items: [{ label, value: pctOf(done, list.length) }] }, live: !ended || undefined, frozen: ended || undefined }
  }
  if (entry.component === 'stat') {
    return {
      props: { data: { columns: ['指标', '数值'], rows: [['已完成', done], ['待办', list.length - done]] } },
      live: !ended || undefined,
      frozen: ended || undefined,
    }
  }
  // flow = 任务步骤拆解同步（用户拍板 2026-10-21）：步骤即待办项，
  // completed→done / in_progress→current / pending→todo——当前步一眼可见。
  if (entry.component === 'flow') {
    return {
      props: {
        items: list.map(todo => ({
          title: typeof todo.content === 'string' && todo.content !== '' ? todo.content : '未命名步骤',
          state: todoDone(todo) ? 'done' : todo.status === 'in_progress' ? 'current' : 'todo',
        })),
      },
      live: !ended || undefined,
      frozen: ended || undefined,
    }
  }
  return undefined
}

function resolveUsage(entry: UiEntry, snapshots: BindSnapshots): UiBindResolution | undefined {
  if (entry.component !== 'stat') return undefined
  const usage = asRecord(snapshots.tokenUsage)
  const pressure = asRecord(snapshots.contextPressure)
  if (usage === undefined && pressure === undefined) return undefined
  const rows: (string | number)[][] = [
    ['输出 Token', numOf(usage, 'outputTokens')],
    ['缓存读取', numOf(usage, 'cacheReadTokens')],
  ]
  const projected = numOf(pressure, 'projectedTokens')
  if (projected > 0) rows.push(['上下文', projected])
  // 协议 data 形态（R5：bind 数据覆盖静态 props.data）；usage 是计量表不是任务，永远 live（工程文档 §4）。
  return {
    props: { data: { columns: ['指标', '数值'], rows } },
    live: true,
  }
}

function resolveJobs(entry: UiEntry, snapshots: BindSnapshots): UiBindResolution | undefined {
  const jobs = snapshots.jobs ?? []
  if (jobs.length === 0) return undefined
  const live = jobs.filter(jobLive).length
  const ended = live === 0
  // jobs 只做状态统计（用户拍板 2026-10-21）：后台任务不是「步骤流程」，
  // flow 模块的正确载体是 todo 步骤拆解，jobs→flow 映射已移除。
  if (entry.component === 'stat') {
    return {
      props: { data: { columns: ['指标', '数值'], rows: [['运行中', live], ['已结束', jobs.length - live]] } },
      live: !ended || undefined,
      frozen: ended || undefined,
    }
  }
  return undefined
}

function resolveTurn(entry: UiEntry, snapshots: BindSnapshots): UiBindResolution | undefined {
  if (entry.component !== 'flow') return undefined
  const timeline = snapshots.timeline
  if (timeline === undefined) return undefined
  const turns = [...timeline.turns.values()].slice(-6)
  if (turns.length === 0) return undefined
  const anyOpen = turns.some(turn => turn.status === 'open')
  return {
    props: {
      items: turns.map(turn => ({
        time: `第 ${turn.turn} 轮`,
        title: turn.status === 'closed' ? '已完成' : '进行中',
        state: turn.status === 'closed' ? 'done' : 'current',
      })),
    },
    live: anyOpen || undefined,
    frozen: !anyOpen || undefined,
  }
}

/**
 * Build the session's bind resolver over a snapshots ref (identity-stable:
 * callers memo it once per session and read fresh values through the ref).
 * Registry order: frozen snapshot first (历史回放定格), then live resolution,
 * freezing on the spot when the bound task just ended (需求 §3).
 */
export function createBindResolver(sessionId: string, snapshotsRef: { readonly current: BindSnapshots }): UiBindResolver {
  return (entry) => {
    const bind = entry.bind
    if (bind === undefined) return undefined
    const frozen = readFrozen(sessionId, entry, bind)
    if (frozen !== undefined) return frozen
    const snapshots = snapshotsRef.current
    const resolution = bind.source === 'goal' ? resolveGoal(entry, snapshots)
      : bind.source === 'todo' ? resolveTodos(entry, snapshots)
        : bind.source === 'usage' ? resolveUsage(entry, snapshots)
          : bind.source === 'jobs' ? resolveJobs(entry, snapshots)
            : resolveTurn(entry, snapshots)
    if (resolution === undefined) return undefined
    if (resolution.frozen === true) return writeFrozen(sessionId, entry, bind, resolution.props)
    return resolution
  }
}
