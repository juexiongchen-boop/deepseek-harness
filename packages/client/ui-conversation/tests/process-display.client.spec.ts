// @vitest-environment jsdom
// planProcessDisplay (v2, user 拍板 2026-10-18): closed turns collapse
// process rows into one summary bar; OPEN turns collapse them into one live
// progress card from the very start — the raw row list only appears below an
// expanded bar/card, regardless of turn state (no more latest-4 流水账, no
// earlier-fold divider). computeTurnStats aggregates tool/edit/search counts
// and the closed-turn duration; managedProcessTurns gates reasoning hiding
// to turns that actually have a bar/card door.

import { describe, expect, it } from 'vitest'
import { computeTurnStats, managedProcessTurns, planProcessDisplay, processNarrationKeys } from '../src/client/chat/process-display.ts'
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

function toolNode(key: string, turnId: number, status: 'open' | 'closed', name: string, settled = true): ChatNode {
  const location = { kind: 'step', turn: turn(turnId, status), step: {} } as never
  const root = settled
    ? { kind: 'tool-result', callId: key, name, argsRaw: '{}' }
    : { callId: key, name, argsRaw: '{}', turn: turnId, step: 0, time: 0, callView: null, subCalls: [] }
  return {
    key, kind: 'tool-call', id: key, target: 'chat', anchorSeq: 0, visibility: 'visible', location,
    data: { root },
  } as unknown as ChatNode
}

function textNode(key: string, turnId: number, status: 'open' | 'closed', finalSeq?: number): ChatNode {
  const location = { kind: 'step', turn: turn(turnId, status), step: {} } as never
  return {
    key, kind: 'assistant-step', id: key, target: 'chat', anchorSeq: 0, visibility: 'visible', location,
    data: {
      status: 'settled', turn: turnId, step: 0, blocks: [], time: 0,
      ...finalSeq === undefined ? {} : { finalNode: { seq: finalSeq } },
    },
  } as unknown as ChatNode
}

function turnTailNode(key: string, turnId: number, closingSeq: number | null): ChatNode {
  const location = { kind: 'turn', turn: turn(turnId, 'closed') } as never
  return {
    key, kind: 'turn-tail', id: key, target: 'chat', anchorSeq: 0, visibility: 'visible', location,
    data: {
      turn: turnId, seq: 0, time: 0,
      closing: closingSeq === null ? null : { finalNode: { seq: closingSeq } },
      branchUnavailable: false,
    },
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

describe('managedProcessTurns', () => {
  it('collects only turns that have process rows', () => {
    const nodes = mapOf(
      textNode('u1', 1, 'open'),
      contextNode('c1', 1, 'open'),
      toolNode('t1', 2, 'closed', 'grep'),
      textNode('a1', 2, 'closed'),
      textNode('a2', 3, 'open'),
    )
    const managed = managedProcessTurns(['u1', 'c1', 't1', 'a1', 'a2'], nodes)
    expect([...managed].sort()).toEqual([1, 2])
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

    const collapsed = planProcessDisplay(order, nodes, new Set())
    expect(collapsed).toEqual([
      { type: 'node', key: 'u1' },
      { type: 'summary', turn: 1, stats: { tools: 2, edits: 1, searches: 1, seconds: 42 } },
      { type: 'node', key: 'a1' },
    ])

    const expanded = planProcessDisplay(order, nodes, new Set([1]))
    expect(expanded).toEqual([
      { type: 'node', key: 'u1' },
      { type: 'summary', turn: 1, stats: { tools: 2, edits: 1, searches: 1, seconds: 42 } },
      { type: 'node', key: 't1' },
      { type: 'node', key: 't2' },
      { type: 'node', key: 'a1' },
    ])
  })

  it('replaces an open turn\'s rows with ONE live card from the start, however few rows', () => {
    const nodes = mapOf(
      toolNode('t1', 1, 'open', 'bash'),
      toolNode('t2', 1, 'open', 'edit'),
      toolNode('t3', 1, 'open', 'grep'),
    )
    const order = ['t1', 't2', 't3']
    const items = planProcessDisplay(order, nodes, new Set())
    // v2: no visible row list at all — one live card carries the turn.
    expect(items).toEqual([
      {
        type: 'live',
        turn: 1,
        stats: { tools: 3, edits: 1, searches: 1, seconds: null },
        current: { kind: 'tool', name: 'grep', running: false },
        turnStart: null,
      },
    ])
  })

  it('reports the latest activity as the live current step (running tool / settled tool / context)', () => {
    const running = mapOf(
      toolNode('t1', 1, 'open', 'grep'),
      toolNode('t2', 1, 'open', 'pwsh', false),
    )
    expect(planProcessDisplay(['t1', 't2'], running, new Set())[0])
      .toMatchObject({ type: 'live', current: { kind: 'tool', name: 'pwsh', running: true } })

    const contextOnly = mapOf(contextNode('c1', 1, 'open'), contextNode('c2', 1, 'open'))
    expect(planProcessDisplay(['c1', 'c2'], contextOnly, new Set())[0])
      .toMatchObject({ type: 'live', current: { kind: 'context' } })
  })

  it('reveals an open turn\'s full row list below the expanded live card', () => {
    const keys = ['t1', 't2', 't3', 't4', 't5', 't6']
    const nodes = mapOf(...keys.map(k => toolNode(k, 1, 'open', 'bash')))
    const expanded = planProcessDisplay(keys, nodes, new Set([1]))
    expect(expanded).toEqual([
      {
        type: 'live',
        turn: 1,
        stats: { tools: 6, edits: 0, searches: 0, seconds: null },
        current: { kind: 'tool', name: 'bash', running: false },
        turnStart: null,
      },
      { type: 'node', key: 't1' },
      { type: 'node', key: 't2' },
      { type: 'node', key: 't3' },
      { type: 'node', key: 't4' },
      { type: 'node', key: 't5' },
      { type: 'node', key: 't6' },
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

    const collapsed = planProcessDisplay(order, nodes, new Set())
    expect(collapsed).toEqual([
      { type: 'node', key: 'u1' },
      { type: 'summary', turn: 1, stats: { tools: 1, edits: 0, searches: 1, seconds: 42 } },
      { type: 'node', key: 'a1' },
    ])

    const expanded = planProcessDisplay(order, nodes, new Set([1]))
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

  it('counts context rows into an open turn\'s stats but not as tool calls', () => {
    const keys = ['c1', 'c2', 't1']
    const nodes = mapOf(
      contextNode('c1', 1, 'open'),
      contextNode('c2', 1, 'open'),
      toolNode('t1', 1, 'open', 'grep'),
    )
    const items = planProcessDisplay(keys, nodes, new Set())
    expect(items).toEqual([
      {
        type: 'live',
        turn: 1,
        stats: { tools: 1, edits: 0, searches: 1, seconds: null },
        current: { kind: 'tool', name: 'grep', running: false },
        turnStart: null,
      },
    ])
  })

  it('keeps every processKeys node behind one card in original order, including narration before tools', () => {
    const nodes = mapOf(
      textNode('n1', 1, 'closed'),
      toolNode('t1', 1, 'closed', 'grep'),
      textNode('n2', 1, 'closed'),
    )
    const order = ['n1', 't1', 'n2']
    expect(planProcessDisplay(order, nodes, new Set(), true)).toEqual([
      { type: 'summary', turn: 1, stats: { tools: 1, edits: 0, searches: 1, seconds: 42 } },
    ])
    expect(planProcessDisplay(order, nodes, new Set([1]), true)).toEqual([
      { type: 'summary', turn: 1, stats: { tools: 1, edits: 0, searches: 1, seconds: 42 } },
      { type: 'node', key: 'n1' },
      { type: 'node', key: 't1' },
      { type: 'node', key: 'n2' },
    ])
  })

  it('reports the latest assistant process activity without treating it as context', () => {
    const nodes = mapOf(textNode('n1', 1, 'open'))
    expect(planProcessDisplay(['n1'], nodes, new Set(), true)[0]).toMatchObject({
      type: 'live', current: { kind: 'assistant', running: false },
    })
  })

  it('keeps a pinned session-scoped settled tool inside its owning turn card', () => {
    const running = toolNode('t1', 2, 'open', 'bash')
    const settled = { ...running, location: { kind: 'session' } } as unknown as ChatNode
    const nodes = mapOf(settled)
    expect(planProcessDisplay(['t1'], nodes, new Set([2]), true, { turn: 2, boundary: null, answerKeys: [] })).toEqual([
      {
        type: 'live', turn: 2, stats: { tools: 1, edits: 0, searches: 0, seconds: null },
        current: { kind: 'tool', name: 'bash', running: false }, turnStart: null,
      },
      { type: 'node', key: 't1' },
    ])
  })

  it('uses the owning closed boundary instead of a pinned node\'s latest location', () => {
    const running = toolNode('t1', 2, 'open', 'bash')
    const settled = { ...running, location: { kind: 'session' } } as unknown as ChatNode
    const nodes = mapOf(settled)
    expect(planProcessDisplay(['t1'], nodes, new Set(), true, {
      turn: 2, boundary: turn(2, 'closed'), answerKeys: [],
    })).toEqual([
      { type: 'summary', turn: 2, stats: { tools: 1, edits: 0, searches: 0, seconds: 42 } },
    ])
  })

  it('shows a streaming answer as current, while a running tool still takes priority', () => {
    const settledTool = toolNode('t1', 1, 'open', 'bash')
    const streamingAnswer = {
      ...textNode('a1', 1, 'open'),
      data: { status: 'running', turn: 1, step: 1, blocks: [], time: 0 },
    } as unknown as ChatNode
    const nodes = mapOf(settledTool, streamingAnswer)
    const owner = { turn: 1, boundary: turn(1, 'open'), answerKeys: ['a1'] }
    expect(planProcessDisplay(['t1'], nodes, new Set(), true, owner)[0]).toMatchObject({
      type: 'live', current: { kind: 'assistant', running: true },
    })

    const runningTool = toolNode('t2', 1, 'open', 'pwsh', false)
    const both = mapOf(runningTool, streamingAnswer)
    expect(planProcessDisplay(['t2'], both, new Set(), true, owner)[0]).toMatchObject({
      type: 'live', current: { kind: 'tool', name: 'pwsh', running: true },
    })
  })

  it('leaves session-scoped and unknown-status rows untouched', () => {
    const sessionRow = {
      key: 's1', kind: 'command', id: 's1', target: 'chat', anchorSeq: 0, visibility: 'visible',
      location: { kind: 'session' }, data: {},
    } as unknown as ChatNode
    const items = planProcessDisplay(['s1'], mapOf(sessionRow), new Set())
    expect(items).toEqual([{ type: 'node', key: 's1' }])
  })
})

describe('processNarrationKeys', () => {
  it('marks every assistant-step except the provisional last of an open turn', () => {
    const nodes = mapOf(
      textNode('a1', 1, 'open'),
      toolNode('t1', 1, 'open', 'grep'),
      textNode('a2', 1, 'open'),
      textNode('a3', 1, 'open'),
    )
    const narration = processNarrationKeys(['a1', 't1', 'a2', 'a3'], nodes)
    expect([...narration].sort()).toEqual(['a1', 'a2'])
  })

  it('honors the turn-tail closing step over mere recency (text-less last step)', () => {
    // The closing content step can be EARLIER than the last assistant-step:
    // closing = last text-bearing step. The closing step keeps its text; the
    // text-less last step is narration (hiding its empty text changes
    // nothing visually, and its reasoning is card-folded anyway).
    const nodes = mapOf(
      textNode('a1', 1, 'closed', 101),
      toolNode('t1', 1, 'closed', 'grep'),
      textNode('a2', 1, 'closed', 102),
      turnTailNode('tail', 1, 101),
    )
    const narration = processNarrationKeys(['a1', 't1', 'a2', 'tail'], nodes)
    expect([...narration]).toEqual(['a2'])
  })

  it('narrates nothing for single-step turns, and skips session-scoped steps', () => {
    const nodes = mapOf(textNode('a1', 1, 'closed'), textNode('a2', 2, 'open'))
    expect(processNarrationKeys(['a1', 'a2'], nodes).size).toBe(0)
    const sessionStep = {
      key: 's1', kind: 'assistant-step', id: 's1', target: 'chat', anchorSeq: 0, visibility: 'visible',
      location: { kind: 'session' }, data: { status: 'settled', blocks: [] },
    } as unknown as ChatNode
    expect(processNarrationKeys(['s1'], mapOf(sessionStep)).size).toBe(0)
  })

  it('falls back to the last step when the turn-tail has no closing (interrupted turn)', () => {
    const nodes = mapOf(
      textNode('a1', 1, 'closed', 101),
      textNode('a2', 1, 'closed'),
      turnTailNode('tail', 1, null),
    )
    const narration = processNarrationKeys(['a1', 'a2', 'tail'], nodes)
    expect([...narration]).toEqual(['a1'])
  })
})
