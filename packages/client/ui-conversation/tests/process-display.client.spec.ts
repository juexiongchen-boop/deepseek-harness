// @vitest-environment jsdom
// planProcessDisplay: closed turns collapse tool rows into one summary bar
// (bar first, rows below only when expanded); open turns keep only the
// latest 4 tool rows visible with the earlier-fold divider trailing the
// visible list and folded rows growing BELOW it. computeTurnStats aggregates
// tool/edit/search counts and the turn duration.

import { describe, expect, it } from 'vitest'
import { computeTurnStats, planProcessDisplay } from '../src/client/chat/process-display.ts'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'
import type { TurnLocation } from '@deepseek-ai/dsh-client-runtime/client'

function turn(id: number, status: 'open' | 'closed', start = 1000, end = 43000): TurnLocation {
  return {
    turn: id,
    status,
    start: status === 'closed' ? ({ time: start } as never) : undefined,
    end: status === 'closed' ? ({ time: end } as never) : undefined,
    steps: [],
    data: {} as never,
  }
}

function toolNode(key: string, turnId: number, status: 'open' | 'closed', name: string): ChatNode {
  const location = { kind: 'step', turn: turn(turnId, status), step: {} } as never
  return {
    key, kind: 'tool-call', id: key, target: 'chat', anchorSeq: 0, visibility: 'visible', location,
    data: { root: { callId: key, name, argsRaw: '{}', turn: turnId, step: 0, time: 0, callView: null, subCalls: [] } },
  } as unknown as ChatNode
}

function textNode(key: string, turnId: number, status: 'open' | 'closed'): ChatNode {
  const location = { kind: 'step', turn: turn(turnId, status), step: {} } as never
  return {
    key, kind: 'assistant-step', id: key, target: 'chat', anchorSeq: 0, visibility: 'visible', location,
    data: { status: 'settled', turn: turnId, step: 0, blocks: [], time: 0 },
  } as unknown as ChatNode
}

function contextNode(key: string, turnId: number, status: 'open' | 'closed'): ChatNode {
  const location = { kind: 'step', turn: turn(turnId, status), step: {} } as never
  return {
    key, kind: 'context', id: key, target: 'chat', anchorSeq: 0, visibility: 'visible', location,
    data: {},
  } as unknown as ChatNode
}

function mapOf(...nodes: ChatNode[]): ReadonlyMap<string, ChatNode> {
  return new Map(nodes.map(n => [n.key, n]))
}

describe('computeTurnStats', () => {
  it('aggregates tool/edit/search counts and the closed-turn duration', () => {
    const tools = [
      toolNode('a', 1, 'closed', 'grep'),
      toolNode('b', 1, 'closed', 'edit'),
      toolNode('c', 1, 'closed', 'write'),
      toolNode('d', 1, 'closed', 'web_search'),
      toolNode('e', 1, 'closed', 'bash'),
    ]
    const stats = computeTurnStats(tools, turn(1, 'closed'))
    expect(stats).toEqual({ tools: 5, edits: 2, searches: 2, seconds: 42 })
  })

  it('reports null duration for a turn without clean boundaries', () => {
    const stats = computeTurnStats([toolNode('a', 1, 'open', 'bash')], turn(1, 'open'))
    expect(stats.seconds).toBeNull()
  })
})

describe('planProcessDisplay', () => {
  it('collapses a closed turn into bar-only by default and reveals rows below when expanded', () => {
    const nodes = mapOf(
      textNode('u1', 1, 'closed'),
      toolNode('t1', 1, 'closed', 'grep'),
      toolNode('t2', 1, 'closed', 'edit'),
      textNode('a1', 1, 'closed'),
    )
    const order = ['u1', 't1', 't2', 'a1']

    const collapsed = planProcessDisplay(order, nodes, new Set(), new Set())
    expect(collapsed).toEqual([
      { type: 'node', key: 'u1' },
      { type: 'summary', turn: 1, stats: { tools: 2, edits: 1, searches: 1, seconds: 42 } },
      { type: 'node', key: 'a1' },
    ])

    const expanded = planProcessDisplay(order, nodes, new Set([1]), new Set())
    expect(expanded).toEqual([
      { type: 'node', key: 'u1' },
      { type: 'summary', turn: 1, stats: { tools: 2, edits: 1, searches: 1, seconds: 42 } },
      { type: 'node', key: 't1' },
      { type: 'node', key: 't2' },
      { type: 'node', key: 'a1' },
    ])
  })

  it('keeps an open turn fully visible at or below 4 tool rows', () => {
    const nodes = mapOf(
      toolNode('t1', 1, 'open', 'bash'),
      toolNode('t2', 1, 'open', 'edit'),
      toolNode('t3', 1, 'open', 'grep'),
    )
    const order = ['t1', 't2', 't3']
    const items = planProcessDisplay(order, nodes, new Set(), new Set())
    expect(items).toEqual([
      { type: 'node', key: 't1' },
      { type: 'node', key: 't2' },
      { type: 'node', key: 't3' },
    ])
  })

  it('folds an open turn older than 4 rows behind a trailing divider, growing downward when opened', () => {
    const keys = ['t1', 't2', 't3', 't4', 't5', 't6']
    const nodes = mapOf(...keys.map(k => toolNode(k, 1, 'open', 'bash')))
    const folded = planProcessDisplay(keys, nodes, new Set(), new Set())
    expect(folded).toEqual([
      { type: 'node', key: 't3' },
      { type: 'node', key: 't4' },
      { type: 'node', key: 't5' },
      { type: 'node', key: 't6' },
      { type: 'earlier-divider', turn: 1, hidden: 2 },
    ])

    const opened = planProcessDisplay(keys, nodes, new Set(), new Set([1]))
    expect(opened).toEqual([
      { type: 'node', key: 't3' },
      { type: 'node', key: 't4' },
      { type: 'node', key: 't5' },
      { type: 'node', key: 't6' },
      { type: 'earlier-divider', turn: 1, hidden: 2 },
      { type: 'node', key: 't1' },
      { type: 'node', key: 't2' },
    ])
  })

  it('folds context-injection rows into the same closed-turn bar without counting them as tool calls', () => {
    const nodes = mapOf(
      textNode('u1', 1, 'closed'),
      contextNode('c1', 1, 'closed'),
      contextNode('c2', 1, 'closed'),
      contextNode('c3', 1, 'closed'),
      toolNode('t1', 1, 'closed', 'grep'),
      textNode('a1', 1, 'closed'),
    )
    const order = ['u1', 'c1', 'c2', 'c3', 't1', 'a1']

    const collapsed = planProcessDisplay(order, nodes, new Set(), new Set())
    expect(collapsed).toEqual([
      { type: 'node', key: 'u1' },
      { type: 'summary', turn: 1, stats: { tools: 1, edits: 0, searches: 1, seconds: 42 } },
      { type: 'node', key: 'a1' },
    ])

    const expanded = planProcessDisplay(order, nodes, new Set([1]), new Set())
    expect(expanded).toEqual([
      { type: 'node', key: 'u1' },
      { type: 'summary', turn: 1, stats: { tools: 1, edits: 0, searches: 1, seconds: 42 } },
      { type: 'node', key: 'c1' },
      { type: 'node', key: 'c2' },
      { type: 'node', key: 'c3' },
      { type: 'node', key: 't1' },
      { type: 'node', key: 'a1' },
    ])
  })

  it('counts context rows toward the open-turn earlier fold', () => {
    const keys = ['c1', 'c2', 't1', 't2', 't3', 't4']
    const nodes = mapOf(
      contextNode('c1', 1, 'open'),
      contextNode('c2', 1, 'open'),
      toolNode('t1', 1, 'open', 'bash'),
      toolNode('t2', 1, 'open', 'bash'),
      toolNode('t3', 1, 'open', 'bash'),
      toolNode('t4', 1, 'open', 'bash'),
    )
    const folded = planProcessDisplay(keys, nodes, new Set(), new Set())
    expect(folded).toEqual([
      { type: 'node', key: 't1' },
      { type: 'node', key: 't2' },
      { type: 'node', key: 't3' },
      { type: 'node', key: 't4' },
      { type: 'earlier-divider', turn: 1, hidden: 2 },
    ])

    const opened = planProcessDisplay(keys, nodes, new Set(), new Set([1]))
    expect(opened).toEqual([
      { type: 'node', key: 't1' },
      { type: 'node', key: 't2' },
      { type: 'node', key: 't3' },
      { type: 'node', key: 't4' },
      { type: 'earlier-divider', turn: 1, hidden: 2 },
      { type: 'node', key: 'c1' },
      { type: 'node', key: 'c2' },
    ])
  })

  it('leaves session-scoped and unknown-status rows untouched', () => {
    const sessionRow = {
      key: 's1', kind: 'command', id: 's1', target: 'chat', anchorSeq: 0, visibility: 'visible',
      location: { kind: 'session' }, data: {},
    } as unknown as ChatNode
    const items = planProcessDisplay(['s1'], mapOf(sessionRow), new Set(), new Set())
    expect(items).toEqual([{ type: 'node', key: 's1' }])
  })
})
