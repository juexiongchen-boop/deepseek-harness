import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { Inbox } from '@deepseek-ai/dsh-agent'
import type {
  Agent,
  AgentFactory,
  AgentHandle,
  CreateAgentOptions,
  ResumeAgentOptions,
} from '@deepseek-ai/dsh-agent'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import { SessionPersistenceRevision } from '@deepseek-ai/dsh-session-persistence'
import type { SessionRecoveryMetadata } from '@deepseek-ai/dsh-session-persistence'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import { describe, expect, it, vi } from 'vitest'
import { createApiProxy } from '../src/api-proxy.ts'
import type { HostFrame, MuxFrame } from '../src/api/events.ts'
import { RpcId } from '../src/api/rpc.ts'
import type { RpcRequest, RpcResponse } from '../src/api/rpc.ts'

let nextRpc = 0
type RecoveryMock = ReturnType<typeof vi.fn>
type TestAgent = Agent & {
  followup: RecoveryMock
  steer: RecoveryMock
  resumeTurn: RecoveryMock
}
type TestHandle = AgentHandle & {
  dispose: RecoveryMock
}

function request<P>(payload: P): RpcRequest<P> {
  return { rpcId: RpcId(`recovery-${String(++nextRpc)}`), payload }
}

function expectError(response: RpcResponse<unknown>, code: string): void {
  expect(response).toMatchObject({ result: { ok: false, error: { code } } })
}

interface StoredSession {
  meta: SessionHeader
  events: SessionEvent[]
}

async function harness() {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-apiproxy-recovery-')))
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(UserQuestionService)
  ctx.provide('workspaceRegistry', { list: () => [], archivedSessionIds: [] } as never)

  const stored = new Map<SessionId, StoredSession>()
  const recoveries = new WeakMap<Session, { metadata: SessionRecoveryMetadata; outbox: SessionEvent[] }>()
  let failInspect = false
  const inspect = vi.fn(async (id: SessionId): Promise<StoredSession> => {
    if (failInspect) throw new Error('simulated corruption or ordinary I/O failure')
    const value = stored.get(id)
    if (value === undefined) throw new Error(`session "${id}" not found`)
    return value
  })
  const releaseRecovery = vi.fn((session: Session): boolean => recoveries.delete(session))
  ctx.provide('sessionPersistence', {
    list: () => Promise.resolve([...stored.values()].map(value => value.meta)),
    inspect,
    locate: () => undefined,
    getRecoveryMetadata: (session: Session) => recoveries.get(session)?.metadata,
    readRecoveryOutbox: (session: Session) => recoveries.get(session)?.outbox,
    releaseRecovery,
  } as never)

  const mounts = vi.fn((_agentCtx: Context, _preset: string) => Promise.resolve())
  ctx.provide('agentPresets', {
    defaultId: 'standard',
    resolve: (id?: string) => Promise.resolve({ id: id ?? 'standard', trust: 'system', path: '/preset' }),
    mount: mounts,
  } as never)

  const handles: TestHandle[] = []
  const publish = async (
    id: SessionId,
    options: CreateAgentOptions | ResumeAgentOptions,
    resumed: boolean,
  ): Promise<TestHandle> => {
    const durable = resumed ? stored.get(id) : undefined
    let session: Session
    if (resumed) {
      if (durable === undefined) throw new Error(`missing durable session "${id}"`)
      session = ctx.sessions.prepare(id, {
        seed: structuredClone(durable.events),
        meta: structuredClone(durable.meta),
        seedSource: 'persistence',
      })
    } else {
      const createOptions = options as CreateAgentOptions
      const agentPreset = createOptions.meta?.agentPreset
      session = ctx.sessions.prepare(id, {
        ...createOptions.seed === undefined ? {} : { seed: createOptions.seed },
        meta: {
          cwd: createOptions.meta?.cwd ?? cwd,
          ...agentPreset === undefined ? {} : { agentPreset },
        },
      })
    }
    const inbox = new Inbox(session, { inserted: () => {}, discarded: () => {}, claimed: () => {} })
    const agent = {
      id,
      session,
      status: 'idle',
      inbox,
      followup: vi.fn((message: Parameters<Inbox['append']>[1]) => { inbox.append('next-turn', message) }),
      steer: vi.fn((message: Parameters<Inbox['append']>[1]) => { inbox.append('next-step', message) }),
      resumeTurn: vi.fn(() => true),
    } as unknown as TestAgent
    const agentCtx = ctx.extend({ agent })
    ;(agent as { ctx?: Context }).ctx = agentCtx
    await options.setup?.(agentCtx)
    const detachSession = ctx.sessions.enter(session)
    const detachAgent = ctx.agents.enter(agent, undefined)
    ctx.sessions.announce(session)
    ctx.agents.announce(agent)
    const handle: TestHandle = {
      agent,
      dispose: vi.fn(async () => {
        detachAgent()
        detachSession()
      }),
    }
    handles.push(handle)
    if (!resumed) stored.set(id, { meta: session.header, events: [...session.events] })
    return handle
  }
  const factory: AgentFactory = {
    createAgent: (_ownerCtx, options) => publish(options.sessionId, options, false),
    resume: (_ownerCtx, options) => publish(options.resumeSessionId, options, true),
  }
  ctx.agents.setFactory(factory)
  const resume = vi.spyOn(ctx.agents, 'resume')
  const api = createApiProxy(ctx, {
    defaultModelSelection: () => ({ provider: 'test', model: 'test-model' }),
    cwd,
  })

  const start = async (id: string, path: 'create' | 'resume'): Promise<TestAgent> => {
    const sessionId = SessionId(id)
    if (path === 'resume') {
      stored.set(sessionId, {
        meta: { version: 0, id: sessionId, createdAt: 1, cwd, agentPreset: 'special' },
        events: [],
      })
    }
    const response = await api.sessions.create(request({ sessionId, agentPreset: 'special' }))
    if (!response.result.ok) throw new Error(`start failed: ${JSON.stringify(response.result.error)}`)
    const agent = ctx.agents.get(sessionId)
    if (agent === undefined) throw new Error('started Agent is not registered')
    return agent as TestAgent
  }

  const stale = (session: Session, outbox: SessionEvent[], revision = 'rev-new'): SessionRecoveryMetadata => {
    const metadata: SessionRecoveryMetadata = {
      sessionId: session.id,
      code: 'SESSION_STALE_CURSOR',
      fromSeq: 1,
      toSeq: 1 + outbox.length,
      eventCount: outbox.length,
      expectedRevision: SessionPersistenceRevision('rev-old'),
      observedRevision: SessionPersistenceRevision(revision),
      pendingCount: outbox.length,
    }
    recoveries.set(session, { metadata, outbox })
    ctx.emit('session/stale-cursor', session, metadata)
    return metadata
  }

  const appendPending = (session: Session, event: SessionEvent): void => {
    const current = recoveries.get(session)
    if (current === undefined) throw new Error('test session has no terminal recovery snapshot')
    recoveries.set(session, {
      metadata: { ...current.metadata, pendingCount: current.metadata.pendingCount + 1 },
      outbox: [...current.outbox, event],
    })
  }

  return {
    api,
    ctx,
    cwd,
    handles,
    inspect,
    releaseRecovery,
    mounts,
    resume,
    start,
    stale,
    appendPending,
    setFailInspect: (value: boolean) => { failInspect = value },
  }
}

type Gateway = ReturnType<typeof createApiProxy>

function openMux(api: Gateway) {
  const abort = new AbortController()
  const frames: MuxFrame[] = []
  const done = (async () => {
    for await (const envelope of api.events.mux(request({}), abort.signal)) frames.push(envelope.payload)
  })()
  return {
    frames,
    close: async () => { abort.abort(); await done },
  }
}

function openHost(api: Gateway) {
  const abort = new AbortController()
  const frames: HostFrame[] = []
  const done = (async () => {
    for await (const envelope of api.events.host(request({}), abort.signal)) frames.push(envelope.payload)
  })()
  return {
    frames,
    close: async () => { abort.abort(); await done },
  }
}

type RecoveryMuxFrame = Extract<MuxFrame, { type: 'session/recovery' }>

function recoveryFrame(
  frames: readonly MuxFrame[],
  state?: string,
): RecoveryMuxFrame | undefined {
  return frames.findLast((frame): frame is RecoveryMuxFrame => frame.type === 'session/recovery'
    && (state === undefined || frame.state === state))
}

const outboxEvent = (seq = 99): SessionEvent => ({
  type: 'turn/start', seq, time: 100, data: { turn: 99 },
})

describe('Host stale-cursor lifecycle recovery', () => {
  it.each(['create', 'resume'] as const)(
    'retains the %s handle, preserves preset/setup, suppresses old removal, and sends an empty queue baseline',
    async (path) => {
      const h = await harness()
      const oldAgent = await h.start(`owned-${path}`, path)
      const oldHandle = h.handles.at(-1) as TestHandle
      const mux = openMux(h.api)
      const host = openHost(h.api)

      h.stale(oldAgent.session, [])

      await vi.waitFor(() => {
        expect(mux.frames.some(frame => frame.type === 'session/recovered')).toBe(true)
      })
      const recovered = ctxAgent(h.ctx, oldAgent.id)
      expect(recovered).not.toBe(oldAgent)
      expect(oldHandle.dispose).toHaveBeenCalledTimes(1)
      expect(h.resume).toHaveBeenCalledTimes(path === 'resume' ? 2 : 1)
      expect(oldAgent.resumeTurn).not.toHaveBeenCalled()
      expect(recovered.resumeTurn).not.toHaveBeenCalled()
      expect(h.mounts.mock.calls.map(([, preset]) => preset)).toEqual(['special', 'special'])
      expect(host.frames.some(frame => frame.type === 'host/session-removed' && frame.sessionId === oldAgent.id)).toBe(false)
      expect(mux.frames.some(frame => frame.type === 'session/queue'
        && frame.sessionId === oldAgent.id && frame.items.length === 0)).toBe(true)
      expect(recoveryFrame(mux.frames)).toMatchObject({ state: 'ready', epoch: 1, pendingCount: 0 })
      expect(h.releaseRecovery).toHaveBeenCalledWith(oldAgent.session)

      const reconnected = openMux(h.api)
      await vi.waitFor(() => {
        expect(recoveryFrame(reconnected.frames)).toMatchObject({ state: 'ready', epoch: 1 })
      })

      // A later ordinary disposal is not mistaken for the recovery retirement and cleans the entry.
      await (h.handles.at(-1) as TestHandle).dispose()
      await vi.waitFor(() => {
        expect(host.frames.some(frame => frame.type === 'host/session-removed'
          && frame.sessionId === oldAgent.id)).toBe(true)
      })
      await reconnected.close()
      await mux.close()
      await host.close()
      await h.ctx.fiber.dispose()
    },
  )

  it('gates old inbox writes, singleflights, pulls exact details, and opens only after epoch-checked ack', async () => {
    const h = await harness()
    const oldAgent = await h.start('reviewed', 'create')
    const oldHandle = h.handles.at(-1) as TestHandle
    const originalDispose = oldHandle.dispose
    const disposeGate = Promise.withResolvers<undefined>()
    oldHandle.dispose = vi.fn(async () => {
      await disposeGate.promise
      await originalDispose()
    })
    const mux = openMux(h.api)
    const event = outboxEvent()
    h.stale(oldAgent.session, [event])
    h.stale(oldAgent.session, [event])
    await vi.waitFor(() => { expect(recoveryFrame(mux.frames)?.state).toBe('comparing') })

    const prompt = () => h.api.sessions.prompt(request({
      sessionId: oldAgent.id,
      mode: 'queue',
      content: [{ type: 'text', text: 'must not enter the old inbox' }],
    }))
    expectError(await prompt(), 'session-recovering')
    expectError(await h.api.sessions.prompt(request({
      sessionId: oldAgent.id,
      mode: 'steer',
      content: [{ type: 'text', text: 'must not steer' }],
    })), 'session-recovering')
    expectError(await h.api.sessions.updateQueue(request({
      sessionId: oldAgent.id,
      itemId: 'missing' as never,
      action: { kind: 'remove' },
    })), 'session-recovering')
    expectError(await h.api.sessions.resume(request({ sessionId: oldAgent.id })), 'session-recovering')
    expect(oldAgent.followup).not.toHaveBeenCalled()
    expect(oldAgent.steer).not.toHaveBeenCalled()
    expect(oldAgent.resumeTurn).not.toHaveBeenCalled()
    expect(oldAgent.inbox.hasPending).toBe(false)
    expect(oldHandle.dispose).toHaveBeenCalledTimes(1)
    expect(mux.frames.filter(frame => frame.type === 'session/recovery' && frame.state === 'detected')).toHaveLength(1)

    const details = await h.api.sessions.recoveryDetails(request({ sessionId: oldAgent.id, epoch: 1 }))
    expect(details).toMatchObject({ result: { ok: true, value: { events: [event] } } })
    expectError(await h.api.sessions.recoveryAcknowledge(request({ sessionId: oldAgent.id, epoch: 0 })),
      'session-recovery-conflict')
    expect(h.releaseRecovery).not.toHaveBeenCalled()

    disposeGate.resolve(undefined)
    await vi.waitFor(() => { expect(recoveryFrame(mux.frames)?.state).toBe('review') })
    expectError(await prompt(), 'session-recovering')
    expect(h.releaseRecovery).not.toHaveBeenCalled()
    const acknowledged = await h.api.sessions.recoveryAcknowledge(request({ sessionId: oldAgent.id, epoch: 1 }))
    expect(acknowledged).toMatchObject({ result: { ok: true, value: { acknowledged: true } } })
    expect(h.releaseRecovery).toHaveBeenCalledWith(oldAgent.session)
    await vi.waitFor(() => {
      expect(recoveryFrame(mux.frames)).toMatchObject({ state: 'ready', epoch: 1, pendingCount: 1 })
    })

    const accepted = await prompt()
    expect(accepted.result.ok).toBe(true)
    const recovered = ctxAgent(h.ctx, oldAgent.id)
    expect(recovered.followup).toHaveBeenCalledTimes(1)
    expect(recovered.session.events.some(candidate => candidate.type === 'turn/start'
      && (candidate.data as { turn?: number }).turn === 99)).toBe(false)
    await mux.close()
    await h.ctx.fiber.dispose()
  })

  it('rejects acknowledgement when the terminal outbox grew after review', async () => {
    const h = await harness()
    const oldAgent = await h.start('ack-pending-cas', 'create')
    const mux = openMux(h.api)
    h.stale(oldAgent.session, [outboxEvent()])
    await vi.waitFor(() => { expect(recoveryFrame(mux.frames)?.state).toBe('review') })

    // Same durable revisions and same failed batch, but one later pending event was not part of
    // the reviewed snapshot. Acknowledging it would release a tail the user never inspected.
    h.appendPending(oldAgent.session, outboxEvent(100))
    expectError(await h.api.sessions.recoveryAcknowledge(request({ sessionId: oldAgent.id, epoch: 1 })),
      'session-recovery-conflict')

    await vi.waitFor(() => {
      expect(recoveryFrame(mux.frames)).toMatchObject({
        state: 'manual', pendingCount: 2, diagnosticCode: 'SESSION_RECOVERY_ACK_INVALID',
      })
    })
    expect(h.releaseRecovery).not.toHaveBeenCalled()
    expectError(await h.api.sessions.prompt(request({
      sessionId: oldAgent.id,
      mode: 'queue',
      content: [{ type: 'text', text: 'still blocked after refused ack' }],
    })), 'session-recovering')
    await mux.close()
    await h.ctx.fiber.dispose()
  })

  it('fences an old prompt RPC even when recovery reaches ready before that RPC resumes', async () => {
    const h = await harness()
    const oldAgent = await h.start('late-prompt', 'create')
    const mux = openMux(h.api)
    const pending = h.api.sessions.prompt(request({
      sessionId: oldAgent.id,
      mode: 'queue',
      content: [{ type: 'text', text: 'never replay this old RPC' }],
    }))
    h.stale(oldAgent.session, [])
    await vi.waitFor(() => {
      expect(mux.frames.some(frame => frame.type === 'session/recovered')).toBe(true)
    })

    expectError(await pending, 'session-recovering')
    const successor = ctxAgent(h.ctx, oldAgent.id)
    expect(oldAgent.followup).not.toHaveBeenCalled()
    expect(successor.followup).not.toHaveBeenCalled()
    expect(successor.inbox.hasPending).toBe(false)
    await mux.close()
    await h.ctx.fiber.dispose()
  })

  it('turns a second stale into manual without a retry loop and leaves other sessions alone', async () => {
    const h = await harness()
    const other = await h.start('other', 'create')
    const oldAgent = await h.start('second-stale', 'create')
    const mux = openMux(h.api)
    h.stale(oldAgent.session, [])
    await vi.waitFor(() => { expect(recoveryFrame(mux.frames)?.state).toBe('ready') })
    const successor = ctxAgent(h.ctx, oldAgent.id)
    const successorHandle = h.handles.at(-1) as TestHandle
    const resumeCalls = h.resume.mock.calls.length

    h.stale(successor.session, [outboxEvent(100)], 'rev-third')

    await vi.waitFor(() => {
      expect(recoveryFrame(mux.frames)).toMatchObject({
        state: 'manual', epoch: 2, diagnosticCode: 'SESSION_RECOVERY_REPEATED_STALE',
      })
    })
    expect(successorHandle.dispose).not.toHaveBeenCalled()
    expect(h.resume).toHaveBeenCalledTimes(resumeCalls)
    expect(ctxAgent(h.ctx, oldAgent.id)).toBe(successor)
    expectError(await h.api.sessions.recoveryAcknowledge(request({ sessionId: oldAgent.id, epoch: 2 })),
      'session-recovery-conflict')
    expectError(await h.api.sessions.recoveryAcknowledge(request({ sessionId: oldAgent.id, epoch: 1 })),
      'session-recovery-conflict')
    expectError(await h.api.sessions.prompt(request({
      sessionId: oldAgent.id,
      mode: 'queue',
      content: [{ type: 'text', text: 'blocked' }],
    })), 'session-recovering')

    const otherPrompt = await h.api.sessions.prompt(request({
      sessionId: other.id,
      mode: 'queue',
      content: [{ type: 'text', text: 'still works' }],
    }))
    expect(otherPrompt.result.ok).toBe(true)
    expect(other.followup).toHaveBeenCalledTimes(1)
    await mux.close()
    await h.ctx.fiber.dispose()
  })

  it('fails closed on identity mismatch and on cold-read I/O or corruption', async () => {
    const identity = await harness()
    const mismatched = await identity.start('identity-mismatch', 'create')
    const mismatchedHandle = identity.handles.at(-1) as TestHandle
    const identityMux = openMux(identity.api)
    const originalAgent = mismatchedHandle.agent
    mismatchedHandle.agent = { ...originalAgent, session: originalAgent.session }
    identity.stale(mismatched.session, [])
    await vi.waitFor(() => {
      expect(recoveryFrame(identityMux.frames)).toMatchObject({
        state: 'manual', diagnosticCode: 'SESSION_RECOVERY_FOREIGN',
      })
    })
    // The unproved disposer was not invoked and admission remains closed.
    expect(mismatchedHandle.dispose).not.toHaveBeenCalled()
    expect(ctxAgent(identity.ctx, mismatched.id)).toBe(originalAgent)
    expectError(await identity.api.sessions.prompt(request({
      sessionId: mismatched.id,
      mode: 'queue',
      content: [{ type: 'text', text: 'blocked' }],
    })), 'session-recovering')
    await identityMux.close()
    await identity.ctx.fiber.dispose()

    const cold = await harness()
    const failed = await cold.start('cold-read-failure', 'create')
    const mux = openMux(cold.api)
    cold.setFailInspect(true)
    cold.stale(failed.session, [])
    await vi.waitFor(() => {
      expect(recoveryFrame(mux.frames)).toMatchObject({
        state: 'manual', diagnosticCode: 'SESSION_RECOVERY_RELOAD_FAILED',
      })
    })
    expect(cold.resume).not.toHaveBeenCalled()
    expectError(await cold.api.sessions.prompt(request({
      sessionId: failed.id,
      mode: 'queue',
      content: [{ type: 'text', text: 'blocked' }],
    })), 'session-recovering')
    await mux.close()
    await cold.ctx.fiber.dispose()
  })
})

function ctxAgent(ctx: Context, id: SessionId): TestAgent {
  const agent = ctx.agents.get(id)
  if (agent === undefined) throw new Error(`Agent "${id}" is not live`)
  return agent as TestAgent
}
