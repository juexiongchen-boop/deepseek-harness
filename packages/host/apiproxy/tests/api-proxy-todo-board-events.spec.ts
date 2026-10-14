/**
 * todoBoard/changed broadcast assembly smoke: the api-remotes forwarded-event
 * allowlist entry, a host-side `ctx.on('todoBoard/changed')` consumer, and the
 * apiproxy forwarding loop (`API_REMOTE_FORWARDED_EVENTS` → verbatim
 * `host/remote-event` frames) driven by the real TodoBoardService emitting
 * through addThought ('thought') and rejectProposal ('status').
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import TodoBoardService from '@deepseek-ai/dsh-todo-board'
import type { TodoBoardChangedEvent } from '@deepseek-ai/dsh-todo-board'
// createApiProxy eagerly registers its ask provider on ctx.userQuestions.
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import { API_REMOTE_FORWARDED_EVENTS } from '@deepseek-ai/dsh-api-remotes'
import type { HostFrame } from '../src/api/index.ts'
import type { RpcRequest } from '../src/api/rpc.ts'
import { RpcId } from '../src/api/rpc.ts'
import { createApiProxy } from '../src/api-proxy.ts'

const DEFAULTS = { defaultModelSelection: () => ({ provider: 'p', model: 'm' }), cwd: '/tmp' }

let nextRpc = 1
function request<P>(payload: P): RpcRequest<P> {
  return { rpcId: RpcId(`req-${String(nextRpc++)}`), payload }
}

/** Drain `count` host frames matching `types`, then abort the stream. */
async function collectHost(
  api: ReturnType<typeof createApiProxy>,
  types: string[],
  count: number,
  run: () => Promise<void>,
): Promise<HostFrame[]> {
  const abort = new AbortController()
  const frames: HostFrame[] = []
  const stream = api.events.host(request({}), abort.signal)
  const consume = (async () => {
    for await (const frame of stream) {
      if (!types.includes(frame.payload.type)) continue
      frames.push(frame.payload)
      if (frames.length >= count) abort.abort()
    }
  })()
  await run()
  await consume
  return frames
}

async function harness(): Promise<{ ctx: Context; dbPath: string }> {
  const ctx = new Context()
  const dbPath = join(mkdtempSync(join(tmpdir(), 'todo-board-events-')), 'board.db')
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(TodoBoardService, { dbPath })
  // The host-stream opener reads the committed-workspace baseline; the stub
  // suffices — the real workspace composition is api-proxy-workspace.spec's.
  ctx.provide('workspaceRegistry', { list: () => [] } as never)
  return { ctx, dbPath }
}

describe('todoBoard/changed forwarded-event assembly', () => {
  it('is on the api-remotes forwarded-event allowlist', () => {
    expect(API_REMOTE_FORWARDED_EVENTS).toContain('todoBoard/changed')
  })

  it('reaches a host-side ctx.on consumer and the apiproxy forwarding loop verbatim', async () => {
    const { ctx, dbPath } = await harness()
    const api = createApiProxy(ctx, DEFAULTS)

    // (a) Host-side consumer registration: the cordis event must be a real,
    // registrable channel and the handler must fire on a service mutation.
    const hostEvents: TodoBoardChangedEvent[] = []
    const dispose = ctx.on('todoBoard/changed', (payload) => { hostEvents.push(payload) })
    expect(typeof dispose).toBe('function')

    let todoId = ''
    // (b) The forwarding loop consumes the same emits: one verbatim
    // `host/remote-event` wrapper frame per board change.
    const frames = await collectHost(api, ['host/remote-event'], 2, async () => {
      const added = await ctx.todoBoard.add({ text: '孵化一个玩法 demo' })
      expect(added.ok).toBe(true)
      if (!added.ok) throw new Error('unreachable')
      todoId = added.value.item.id

      const thought = await ctx.todoBoard.addThought({ todoId, text: '先做最小闭环' })
      expect(thought.ok).toBe(true)

      // A pending proposal as the incubator's submitProposal write-back leaves
      // it; rejecting it emits the 'status' kind.
      const raw = new DatabaseSync(dbPath)
      raw.prepare(
        "INSERT INTO proposals (id, todo_id, requirement, plan, risks, status, created_at) VALUES ('p1', ?, '需求', '方案', '风险', 'pending', ?)",
      ).run(todoId, Date.now())
      raw.close()
      const rejected = await ctx.todoBoard.rejectProposal({ proposalId: 'p1', reason: '方案太重' })
      expect(rejected.ok).toBe(true)
    })

    expect(frames).toEqual([
      { type: 'host/remote-event', event: 'todoBoard/changed', args: [{ kind: 'thought', todoId, at: expect.any(Number) }] },
      { type: 'host/remote-event', event: 'todoBoard/changed', args: [{ kind: 'status', todoId, at: expect.any(Number) }] },
    ])
    expect(hostEvents.map(event => event.kind)).toEqual(['thought', 'status'])
    expect(hostEvents.every(event => event.todoId === todoId && typeof event.at === 'number')).toBe(true)
    dispose()
  })
})
