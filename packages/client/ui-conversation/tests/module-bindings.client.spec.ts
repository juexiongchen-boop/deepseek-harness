// @vitest-environment jsdom
// module-bindings (modular answer P1): per-source resolution mappings, the
// live/frozen badge states, and the session freeze registry (需求 §3:
// 关联存活 → 跨轮持续 → 结束定格). Pure functions over plain snapshots.

import { describe, expect, it } from 'vitest'
import { createBindResolver } from '../src/client/chat/module-bindings.ts'
import type { BindSnapshots } from '../src/client/chat/module-bindings.ts'
import type { UiEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConversationTimelineSnapshot, JobView } from '@deepseek-ai/dsh-client-runtime/client'

function entry(component: string, bind?: UiEntry['bind'], props: Record<string, unknown> = {}): UiEntry {
  return bind === undefined ? { component, props } : { component, props, bind }
}

function snapshots(over?: Partial<BindSnapshots>): BindSnapshots {
  return {
    goal: undefined,
    todos: undefined,
    tokenUsage: undefined,
    contextPressure: undefined,
    jobs: undefined,
    timeline: undefined,
    ...over,
  }
}

function resolverFor(snap: BindSnapshots, sessionId = 's-test'): (entry: UiEntry) => ReturnType<ReturnType<typeof createBindResolver>> {
  return createBindResolver(sessionId, { current: snap })
}

const GOAL = { goal: { objective: '收集游戏数据', phase: 'active', roundsStarted: 2, maxGoalRounds: 8 } }
const GOAL_DONE = { goal: { objective: '收集游戏数据', phase: 'complete', roundsStarted: 8, maxGoalRounds: 8 } }

function job(id: string, status: JobView['status'], label = id): JobView {
  return { id: id as JobView['id'], kind: 'pwsh', label, status, startedAt: 1 }
}

describe('goal bindings', () => {
  it('progress module shows the rounds/cap percentage with the live badge while active', () => {
    const resolve = resolverFor(snapshots({ goal: GOAL }))
    const out = resolve(entry('progress', { source: 'goal', live: true, topic: 'g1' }, { label: '收集进度' }))
    expect(out?.props).toEqual({ items: [{ label: '收集进度', value: 25 }] })
    expect(out?.live).toBe(true)
    expect(out?.frozen).toBeUndefined()
  })

  it('stat module shows rounds and cap', () => {
    const out = resolverFor(snapshots({ goal: GOAL }))(entry('stat', { source: 'goal' }))
    expect(out?.props).toEqual({ data: { columns: ['指标', '数值'], rows: [['已完成轮次', 2], ['轮次上限', 8]] } })
  })

  it('a completed goal freezes the module (结束定格) and later reads hit the registry', () => {
    const resolve = resolverFor(snapshots({ goal: GOAL_DONE }), 's-freeze-goal')
    const first = resolve(entry('progress', { source: 'goal', live: true, topic: 'freeze-topic' }))
    expect(first?.frozen).toBe(true)
    expect(first?.props).toEqual({ items: [{ label: '目标进度', value: 100 }] })
    // Registry hit: a DIFFERENT resolver instance (e.g. history replay) gets the frozen snapshot.
    const replay = resolverFor(snapshots({}), 's-freeze-goal')
    const again = replay(entry('progress', { source: 'goal', live: true, topic: 'freeze-topic' }))
    expect(again).toEqual({ props: { items: [{ label: '目标进度', value: 100 }] }, frozen: true })
  })

  it('two modules bound to the same task freeze independently (per-module keys)', () => {
    const resolve = resolverFor(snapshots({ goal: GOAL_DONE }), 's-two-modules')
    const progressOut = resolve(entry('progress', { source: 'goal', live: true, topic: 'shared' }))
    const statOut = resolve(entry('stat', { source: 'goal', live: true, topic: 'shared' }))
    expect(progressOut?.frozen).toBe(true)
    expect(statOut?.frozen).toBe(true)
    // Each keeps its own shape — the progress props must not leak into the stat card.
    expect(progressOut?.props).toEqual({ items: [{ label: '目标进度', value: 100 }] })
    expect(statOut?.props).toEqual({ data: { columns: ['指标', '数值'], rows: [['已完成轮次', 8], ['轮次上限', 8]] } })
  })

  it('no goal means no resolution (static render)', () => {
    expect(resolverFor(snapshots({}))(entry('progress', { source: 'goal' }))).toBeUndefined()
  })
})

describe('todo bindings', () => {
  const TODOS = [
    { content: 'a', status: 'completed' },
    { content: 'b', status: 'completed' },
    { content: 'c', status: 'pending' },
    { content: 'd', status: 'pending' },
  ]

  it('progress module counts completed/total', () => {
    const out = resolverFor(snapshots({ todos: TODOS }))(entry('progress', { source: 'todo' }))
    expect(out?.props).toEqual({ items: [{ label: '待办完成', value: 50 }] })
    expect(out?.live).toBe(true)
  })

  it('stat module splits done and open', () => {
    const out = resolverFor(snapshots({ todos: TODOS }))(entry('stat', { source: 'todo' }))
    expect(out?.props).toEqual({ data: { columns: ['指标', '数值'], rows: [['已完成', 2], ['待办', 2]] } })
  })

  it('flow module renders todos as step nodes (completed→done, in_progress→current, pending→todo)', () => {
    const steps = [
      { content: '拉取数据', status: 'completed' },
      { content: '清洗入库', status: 'in_progress' },
      { content: '生成报告', status: 'pending' },
    ]
    const out = resolverFor(snapshots({ todos: steps }))(entry('flow', { source: 'todo' }))
    expect(out?.props).toEqual({
      items: [
        { title: '拉取数据', state: 'done' },
        { title: '清洗入库', state: 'current' },
        { title: '生成报告', state: 'todo' },
      ],
    })
    expect(out?.live).toBe(true)
  })

  it('all-completed todos freeze the flow module', () => {
    const resolve = resolverFor(snapshots({ todos: [{ content: 'a', status: 'completed' }] }), 's-todo-flow-freeze')
    const out = resolve(entry('flow', { source: 'todo', live: true, topic: 'todo-flow-f' }))
    expect(out?.frozen).toBe(true)
    expect(out?.live).toBeUndefined()
  })
})

describe('usage bindings', () => {
  it('stat module maps token buckets and stays live forever (meter, not a task)', () => {
    const out = resolverFor(snapshots({
      tokenUsage: { outputTokens: 1200, cacheReadTokens: 34000, uncachedInputTokens: 800, cacheWriteTokens: 0 },
      contextPressure: { projectedTokens: 51200, contextWindow: 200000 },
    }))(entry('stat', { source: 'usage' }))
    expect(out?.props).toEqual({
      data: {
        columns: ['指标', '数值'],
        rows: [['输出 Token', 1200], ['缓存读取', 34000], ['上下文', 51200]],
      },
    })
    expect(out?.live).toBe(true)
    expect(out?.frozen).toBeUndefined()
  })
})

describe('jobs bindings', () => {
  it('stat module splits live and settled jobs', () => {
    const out = resolverFor(snapshots({ jobs: [job('pwsh-1', 'running'), job('pwsh-2', 'completed'), job('pwsh-3', 'failed')] }))(
      entry('stat', { source: 'jobs' }),
    )
    expect(out?.props).toEqual({ data: { columns: ['指标', '数值'], rows: [['运行中', 1], ['已结束', 2]] } })
    expect(out?.live).toBe(true)
  })

  it('flow module is NOT bound to jobs (用户拍板 2026-10-21: 后台任务不是步骤流程, 载体是 todo)', () => {
    const out = resolverFor(snapshots({ jobs: [job('pwsh-1', 'completed', '列目录'), job('pwsh-2', 'running', '拉数据')] }))(
      entry('flow', { source: 'jobs' }),
    )
    expect(out).toBeUndefined()
  })

  it('all-settled jobs freeze the module', () => {
    const resolve = resolverFor(snapshots({ jobs: [job('pwsh-9', 'completed')] }), 's-freeze-jobs')
    const out = resolve(entry('stat', { source: 'jobs', live: true, topic: 'jobs-freeze' }))
    expect(out?.frozen).toBe(true)
  })
})

describe('turn bindings', () => {
  function timeline(open: boolean): ConversationTimelineSnapshot {
    return {
      turns: new Map([
        [1, { turn: 1, status: 'closed' }],
        [2, { turn: 2, status: open ? 'open' : 'closed' }],
      ]),
    } as unknown as ConversationTimelineSnapshot
  }

  it('flow module lists recent turns with done/current states', () => {
    const out = resolverFor(snapshots({ timeline: timeline(true) }))(entry('flow', { source: 'turn' }))
    expect(out?.props).toEqual({
      items: [
        { time: '第 1 轮', title: '已完成', state: 'done' },
        { time: '第 2 轮', title: '进行中', state: 'current' },
      ],
    })
    expect(out?.live).toBe(true)
  })

  it('an all-closed timeline freezes', () => {
    const out = resolverFor(snapshots({ timeline: timeline(false) }), 's-turn-frozen')(entry('flow', { source: 'turn', live: true, topic: 'turn-f' }))
    expect(out?.frozen).toBe(true)
  })
})

describe('resolver contract', () => {
  it('unbound entries and unknown modules return undefined (static render)', () => {
    const resolve = resolverFor(snapshots({ goal: GOAL }))
    expect(resolve(entry('points'))).toBeUndefined()
    expect(resolve(entry('text', { source: 'goal' }))).toBeUndefined()
  })
})
