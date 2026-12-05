// @vitest-environment jsdom
// groupChatTurns (对话体验重构 P0): flat chat node stream → per-turn groups
// (question/answer/process/tail buckets), covering 单 step / 多 step / 中断 /
// 错误 / 跨分页窗口边界 and the 路线 B 续跑形态 (mid-group breakpoint tail,
// same-turn regrouping, resumable eligibility and its expiry).

import { describe, expect, it } from 'vitest'
import { groupChatTurns } from '../src/client/chat/turn-grouping.ts'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'
import type { TurnLocation } from '@deepseek-ai/dsh-client-runtime/client'

function turnLoc(id: number, status: 'open' | 'closed' | 'unknown', endKind?: string): TurnLocation {
  return {
    turn: id,
    status,
    start: status === 'closed' ? ({ time: 1000 } as never) : undefined,
    end: endKind === undefined ? undefined : ({ time: 43000, data: { reason: { kind: endKind } } } as never),
    steps: [],
    data: {} as never,
  }
}

interface NodeOpts {
  readonly status?: 'open' | 'closed' | 'unknown'
  readonly endKind?: string
  readonly finalSeq?: number
  readonly closingSeq?: number | null
  readonly anchorSeq?: number
  readonly resumedAt?: number
}

function nodeOf(key: string, kind: string, turnId: number | null, opts: NodeOpts = {}): ChatNode {
  const { status = 'closed', endKind, finalSeq, closingSeq, anchorSeq = 0, resumedAt } = opts
  const location = turnId === null
    ? { kind: 'session' }
    : { kind: 'step', turn: turnLoc(turnId, status, endKind), step: {} }
  let data: unknown = {}
  if (kind === 'assistant-step') {
    data = {
      status: 'settled', turn: turnId, step: 0, blocks: [], time: 0,
      ...(finalSeq === undefined ? {} : { finalNode: { seq: finalSeq } }),
    }
  } else if (kind === 'turn-tail') {
    data = {
      turn: turnId, seq: 0, time: 0,
      closing: closingSeq === undefined || closingSeq === null ? null : { finalNode: { seq: closingSeq } },
      branchUnavailable: false,
      ...(resumedAt === undefined ? {} : { resumedAt }),
    }
  } else if (kind === 'tool-call') {
    data = { root: { kind: 'tool-result', callId: key, name: 'bash', argsRaw: '{}' } }
  }
  return {
    key, kind, id: key, target: 'chat', anchorSeq, visibility: 'visible', location, data,
  } as unknown as ChatNode
}

function mapOf(...nodes: ChatNode[]): ReadonlyMap<string, ChatNode> {
  return new Map(nodes.map(n => [n.key, n]))
}

describe('groupChatTurns', () => {
  it('groups a single-step turn into question / answer / tail buckets', () => {
    const nodes = mapOf(
      nodeOf('u1', 'user', 1),
      nodeOf('a1', 'assistant-step', 1, { finalSeq: 11 }),
      nodeOf('tail1', 'turn-tail', 1, { closingSeq: 11 }),
    )
    const { turns, loose } = groupChatTurns(['u1', 'a1', 'tail1'], nodes)
    expect(loose).toEqual([])
    expect(turns).toHaveLength(1)
    const group = turns[0]!
    expect(group.turn).toBe(1)
    expect(group.status).toBe('closed')
    expect(group.userKeys).toEqual(['u1'])
    expect(group.answerKeys).toEqual(['a1'])
    expect(group.processKeys).toEqual([])
    expect(group.tailKey).toBe('tail1')
    expect(group.breakpointKeys).toEqual([])
    expect(group.memberKeys).toEqual(['u1', 'a1', 'tail1'])
  })

  it('folds mid-turn narration steps and tools into the process bucket in display order', () => {
    const nodes = mapOf(
      nodeOf('u1', 'user', 1),
      nodeOf('t1', 'tool-call', 1),
      nodeOf('a1', 'assistant-step', 1, { finalSeq: 11 }),
      nodeOf('t2', 'tool-call', 1),
      nodeOf('a2', 'assistant-step', 1, { finalSeq: 22 }),
      nodeOf('tail1', 'turn-tail', 1, { closingSeq: 22 }),
    )
    const order = ['u1', 't1', 'a1', 't2', 'a2', 'tail1']
    const { turns } = groupChatTurns(order, nodes)
    const group = turns[0]!
    expect(group.answerKeys).toEqual(['a2'])
    expect(group.processKeys).toEqual(['t1', 'a1', 't2'])
    expect(group.memberKeys).toEqual(order)
  })

  it('treats the provisionally last assistant-step as the answer while the turn is open', () => {
    const nodes = mapOf(
      nodeOf('u1', 'user', 1, { status: 'open' }),
      nodeOf('a1', 'assistant-step', 1, { status: 'open', finalSeq: 11 }),
      nodeOf('a2', 'assistant-step', 1, { status: 'open' }),
    )
    const { turns } = groupChatTurns(['u1', 'a1', 'a2'], nodes)
    const group = turns[0]!
    expect(group.status).toBe('open')
    expect(group.endKind).toBeNull()
    expect(group.answerKeys).toEqual(['a2'])
    expect(group.processKeys).toEqual(['a1'])
    expect(group.tailKey).toBeNull()
    expect(group.resumable).toBe(false)
  })

  it('flags a latest interrupted turn resumable and keeps its end kind', () => {
    const nodes = mapOf(
      nodeOf('u1', 'user', 1, { endKind: 'completed' }),
      nodeOf('a1', 'assistant-step', 1, { endKind: 'completed', finalSeq: 11 }),
      nodeOf('u2', 'user', 2, { endKind: 'interrupted' }),
      nodeOf('t1', 'tool-call', 2, { endKind: 'interrupted' }),
      nodeOf('a2', 'assistant-step', 2, { endKind: 'interrupted', finalSeq: 22 }),
    )
    const { turns } = groupChatTurns(['u1', 'a1', 'u2', 't1', 'a2'], nodes)
    expect(turns).toHaveLength(2)
    expect(turns[0]!.endKind).toBe('completed')
    expect(turns[0]!.resumable).toBe(false)
    expect(turns[1]!.endKind).toBe('interrupted')
    expect(turns[1]!.resumable).toBe(true)
  })

  it('flags a latest errored turn resumable, but never a completed or running one', () => {
    const errored = mapOf(
      nodeOf('u1', 'user', 1, { endKind: 'error' }),
      nodeOf('a1', 'assistant-step', 1, { endKind: 'error', finalSeq: 11 }),
    )
    expect(groupChatTurns(['u1', 'a1'], errored).turns[0]!.resumable).toBe(true)

    const completed = mapOf(
      nodeOf('u1', 'user', 1, { endKind: 'completed' }),
      nodeOf('a1', 'assistant-step', 1, { endKind: 'completed', finalSeq: 11 }),
    )
    expect(groupChatTurns(['u1', 'a1'], completed).turns[0]!.resumable).toBe(false)
  })

  it('seals an interrupted turn once a fresh turn starts (resume eligibility expires)', () => {
    const nodes = mapOf(
      nodeOf('u1', 'user', 1, { endKind: 'interrupted' }),
      nodeOf('a1', 'assistant-step', 1, { endKind: 'interrupted', finalSeq: 11 }),
      nodeOf('u2', 'user', 2, { status: 'open' }),
      nodeOf('a2', 'assistant-step', 2, { status: 'open' }),
    )
    const { turns } = groupChatTurns(['u1', 'a1', 'u2', 'a2'], nodes)
    expect(turns[0]!.resumable).toBe(false)
    expect(turns[1]!.resumable).toBe(false)
  })

  it('regroups a resumed turn into one container with breakpoint markers (路线 B)', () => {
    // turn 12 aborted → turn-tail(materialized) → resume → more steps → final tail.
    const nodes = mapOf(
      nodeOf('u1', 'user', 12, { endKind: 'completed' }),
      nodeOf('a1', 'assistant-step', 12, { endKind: 'completed', finalSeq: 11 }),
      nodeOf('tail1', 'turn-tail', 12, { endKind: 'completed', closingSeq: 11 }),
      nodeOf('t1', 'tool-call', 12, { endKind: 'completed' }),
      nodeOf('a2', 'assistant-step', 12, { endKind: 'completed', finalSeq: 22 }),
      nodeOf('tail2', 'turn-tail', 12, { endKind: 'completed', closingSeq: 22 }),
    )
    const order = ['u1', 'a1', 'tail1', 't1', 'a2', 'tail2']
    const { turns } = groupChatTurns(order, nodes)
    expect(turns).toHaveLength(1)
    const group = turns[0]!
    expect(group.breakpointKeys).toEqual(['tail1'])
    expect(group.tailKey).toBe('tail2')
    expect(group.answerKeys).toEqual(['a2'])
    expect(group.processKeys).toEqual(['a1', 't1'])
    expect(group.memberKeys).toEqual(order)
    expect(group.resumable).toBe(false)
  })

  it('measures only the post-breakpoint segment on a resumed turn', () => {
    // Same turn reopened hours later: the interruption gap is not turn work.
    const nodes = mapOf(
      nodeOf('u1', 'user', 3, { endKind: 'error' }),
      nodeOf('a1', 'assistant-step', 3, { endKind: 'error', finalSeq: 11 }),
      nodeOf('tail1', 'turn-tail', 3, { endKind: 'error', closingSeq: 11, resumedAt: 41000 }),
    )
    const { turns } = groupChatTurns(['u1', 'a1', 'tail1'], nodes)
    const group = turns[0]!
    expect(group.resumedAt).toBe(41000)
    // Boundary span 1000..43000, but only 41000..43000 belongs to this segment.
    expect(group.seconds).toBe(2)
  })

  it('leaves resumedAt null and the full boundary span on an un-resumed turn', () => {
    const nodes = mapOf(
      nodeOf('u1', 'user', 4, { endKind: 'completed' }),
      nodeOf('a1', 'assistant-step', 4, { endKind: 'completed', finalSeq: 11 }),
      nodeOf('tail1', 'turn-tail', 4, { endKind: 'completed', closingSeq: 11 }),
    )
    const { turns } = groupChatTurns(['u1', 'a1', 'tail1'], nodes)
    expect(turns[0]!.resumedAt).toBeNull()
    expect(turns[0]!.seconds).toBe(42)
  })

  it('groups a turn whose start is outside the loaded window (status unknown, no question)', () => {
    const nodes = mapOf(
      nodeOf('t1', 'tool-call', 7, { status: 'unknown' }),
      nodeOf('a1', 'assistant-step', 7, { status: 'unknown', finalSeq: 11 }),
      nodeOf('u2', 'user', 8, { status: 'open' }),
      nodeOf('a2', 'assistant-step', 8, { status: 'open' }),
    )
    const { turns } = groupChatTurns(['t1', 'a1', 'u2', 'a2'], nodes)
    expect(turns).toHaveLength(2)
    const windowed = turns[0]!
    expect(windowed.turn).toBe(7)
    expect(windowed.status).toBe('unknown')
    expect(windowed.userKeys).toEqual([])
    expect(windowed.answerKeys).toEqual(['a1'])
    expect(windowed.processKeys).toEqual(['t1'])
  })

  it('anchors session-scoped loose rows before the right turn or after the last one', () => {
    const nodes = mapOf(
      nodeOf('s1', 'compaction', null, { anchorSeq: 5 }),
      nodeOf('u1', 'user', 1, { anchorSeq: 10 }),
      nodeOf('a1', 'assistant-step', 1, { anchorSeq: 11, finalSeq: 11 }),
      nodeOf('s2', 'compaction', null, { anchorSeq: 15 }),
      nodeOf('u2', 'user', 2, { anchorSeq: 20, status: 'open' }),
      nodeOf('s3', 'compaction', null, { anchorSeq: 25 }),
    )
    const order = ['s1', 'u1', 'a1', 's2', 'u2', 's3']
    const { turns, loose } = groupChatTurns(order, nodes)
    expect(turns.map(g => g.turn)).toEqual([1, 2])
    expect(loose).toEqual([
      { key: 's1', beforeTurn: 1 },
      { key: 's2', beforeTurn: 2 },
      { key: 's3', beforeTurn: null },
    ])
  })

  it('keeps a pinned key in its first-seen turn when its location moves on', () => {
    // Retry chain: first seen in turn 1, its latest attempt opens turn 2 —
    // the pin holds it in turn 1 so its seat never migrates containers.
    const pinned = new Map([['r1', 1]])
    const nodes = mapOf(
      nodeOf('u1', 'user', 1, { status: 'open' }),
      nodeOf('r1', 'model-retry', 2, { status: 'open' }),
    )
    const { turns, loose } = groupChatTurns(['u1', 'r1'], nodes, pinned)
    expect(loose).toEqual([])
    expect(turns).toHaveLength(1)
    expect(turns[0]!.turn).toBe(1)
    expect(turns[0]!.boundary?.turn).toBe(1)
    expect(turns[0]!.processKeys).toEqual(['r1'])
  })

  it('pins hold a settling tool in its turn even when its location goes session-scoped', () => {
    const pinned = new Map([['tool:r1', 2]])
    const nodes = mapOf(
      nodeOf('a1', 'assistant-step', 1, { status: 'open', finalSeq: 11 }),
      nodeOf('tool:r1', 'tool-call', null),
    )
    const { turns, loose } = groupChatTurns(['a1', 'tool:r1'], nodes, pinned)
    expect(loose).toEqual([])
    expect(turns.map(g => g.turn)).toEqual([1, 2])
    expect(turns[1]!.processKeys).toEqual(['tool:r1'])
  })

  it('uses the timeline boundary when every pinned member is session-scoped', () => {
    const pinned = new Map([['tool:r1', 2]])
    const nodes = mapOf(
      nodeOf('a1', 'assistant-step', 1, { status: 'open', finalSeq: 11 }),
      nodeOf('tool:r1', 'tool-call', null),
    )
    const timeline = { turnOrder: [2], turns: new Map([[2, turnLoc(2, 'closed')]]) } as never
    const { turns } = groupChatTurns(['a1', 'tool:r1'], nodes, pinned, timeline)
    expect(turns[1]!.turn).toBe(2)
    expect(turns[1]!.boundary?.turn).toBe(2)
    expect(turns[1]!.status).toBe('closed')
    expect(turns[1]!.processKeys).toEqual(['tool:r1'])
  })
})
