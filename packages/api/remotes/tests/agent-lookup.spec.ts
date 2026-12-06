import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import SessionStore from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import { createApiRemoteAgentResolver, ApiRemoteSessionLifecycle } from '@deepseek-ai/dsh-api-remotes'
import type { ApiRemoteAgentOptions, ApiRemoteRecoveryFrame } from '@deepseek-ai/dsh-api-remotes'
import { SessionPersistenceRevision } from '@deepseek-ai/dsh-session-persistence'
import type { SessionPersistence, SessionRecoveryMetadata } from '@deepseek-ai/dsh-session-persistence'
import { TypertLookupFailure } from '@deepseek-ai/dsh-typert-protocol'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'

const sid = (value: string): SessionId => value as SessionId

function header(id: SessionId): SessionHeader {
  return { version: 0, id, createdAt: 1, cwd: '/proj' }
}

async function createContext(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  return ctx
}

function provideSession(
  ctx: Context,
  meta: SessionHeader,
  inspect: () => Promise<{ meta: SessionHeader; events: SessionEvent[] }>,
  recovery?: Pick<
    SessionPersistence,
    'getRecoveryMetadata' | 'readRecoveryOutbox' | 'releaseRecovery'
  >,
): void {
  ctx.provide('sessionPersistence', {
    list: () => Promise.resolve([meta]),
    inspect,
    locate: () => undefined,
    ...recovery,
  } as never)
}

function stubAgent(ctx: Context, session: Session): Agent {
  return { id: session.id, session, status: 'idle', ctx } as Agent
}

function ownedHandle(ctx: Context, sessionId: SessionId, onDispose?: () => void): AgentHandle {
  const session = ctx.sessions.prepare(sessionId, { meta: { cwd: '/proj' } })
  const detachSession = ctx.sessions.enter(session)
  const agent = stubAgent(ctx, session)
  const detachAgent = ctx.agents.enter(agent, undefined)
  ctx.sessions.announce(session)
  ctx.agents.announce(agent)
  return {
    agent,
    dispose: () => {
      onDispose?.()
      detachAgent()
      detachSession()
      return Promise.resolve()
    },
  }
}

describe('API Remote Agent resolver races', () => {
  it('maps an inspected session without a cwd to session-not-found', async () => {
    const ctx = await createContext()
    const sessionId = sid('missing-after-inspect')
    const meta = header(sessionId)
    provideSession(ctx, meta, () => Promise.resolve({
      meta: { ...meta, cwd: undefined } as unknown as SessionHeader,
      events: [],
    }))

    const result = await createApiRemoteAgentResolver(ctx, {})(sessionId)

    expect(result).toMatchObject({ error: { code: 'session-not-found', details: { sessionId } } })
    await ctx.fiber.dispose()
  })

  it('resumes through a concurrently attached ordinary Session without optional defaults', async () => {
    const ctx = await createContext()
    const sessionId = sid('ordinary-attach-race')
    const meta = header(sessionId)
    let published: Session | undefined
    provideSession(ctx, meta, () => {
      published = ctx.sessions.create(sessionId, { meta: { cwd: '/proj' } })
      return Promise.resolve({ meta, events: [] })
    })
    const resume = vi.spyOn(ctx.agents, 'resume').mockImplementation(async () => {
      if (published === undefined) throw new Error('Session was not published')
      return { agent: stubAgent(ctx, published), dispose: () => Promise.resolve() }
    })

    const result = await createApiRemoteAgentResolver(ctx, {})(sessionId)

    expect(result).toMatchObject({ agent: { id: sessionId } })
    expect(resume).toHaveBeenCalledWith({ resumeSessionId: sessionId })
    await ctx.fiber.dispose()
  })

  it('rejects a subagent Session published after durable inspection', async () => {
    const ctx = await createContext()
    const sessionId = sid('owned-attach-race')
    const meta = header(sessionId)
    provideSession(ctx, meta, () => {
      ctx.sessions.create(sessionId, { meta: { cwd: '/proj', origin: 'subagent' } })
      return Promise.resolve({ meta, events: [] })
    })
    const resume = vi.spyOn(ctx.agents, 'resume')

    const result = await createApiRemoteAgentResolver(ctx, {})(sessionId)

    expect(result).toMatchObject({ error: { code: 'agent-busy' } })
    expect(resume).not.toHaveBeenCalled()
    await ctx.fiber.dispose()
  })

  it('reclassifies failed resumes after a live or attached subagent wins publication', async () => {
    for (const winner of ['agent', 'session'] as const) {
      const ctx = await createContext()
      const sessionId = sid(`owned-${winner}-resume-race`)
      const meta = header(sessionId)
      provideSession(ctx, meta, () => Promise.resolve({ meta, events: [] }))
      vi.spyOn(ctx.agents, 'resume').mockImplementationOnce(async () => {
        const session = ctx.sessions.create(sessionId, { meta: { cwd: '/proj', origin: 'subagent' } })
        if (winner === 'agent') ctx.agents.register(stubAgent(ctx, session))
        throw new Error('session id already published')
      })

      const result = await createApiRemoteAgentResolver(ctx, {})(sessionId)

      expect(result).toMatchObject({ error: { code: 'agent-busy' } })
      await ctx.fiber.dispose()
    }
  })

  it('uses the shared cold-resume policy for the Agent Host Context', async () => {
    const ctx = await createContext()
    const sessionId = sid('context-cold-resume')
    const meta = header(sessionId)
    let published: Session | undefined
    provideSession(ctx, meta, () => {
      published = ctx.sessions.create(sessionId, { meta: { cwd: '/proj' } })
      return Promise.resolve({ meta, events: [] })
    })
    const agentCtx = ctx.extend()
    vi.spyOn(ctx.agents, 'resume').mockImplementation(async () => {
      if (published === undefined) throw new Error('Session was not published')
      return { agent: stubAgent(agentCtx, published), dispose: () => Promise.resolve() }
    })
    const defaultProvider = ctx.typert.contexts.getHost('agent')
    createApiRemoteAgentResolver(ctx, {})
    await vi.waitFor(() => { expect(ctx.typert.contexts.getHost('agent')).not.toBe(defaultProvider) })
    const provider = ctx.typert.contexts.getHost('agent')
    if (provider === undefined) throw new Error('Agent Host Context provider was not mounted')

    await expect(provider.resolve(sessionId)).resolves.toBe(agentCtx)
    await ctx.fiber.dispose()
  })

  it('applies the subagent ownership fence to the Agent Host Context', async () => {
    const ctx = await createContext()
    const sessionId = sid('context-owned-subagent')
    const session = ctx.sessions.create(sessionId, { meta: { cwd: '/proj', origin: 'subagent' } })
    ctx.agents.register(stubAgent(ctx.extend(), session))
    const defaultProvider = ctx.typert.contexts.getHost('agent')
    createApiRemoteAgentResolver(ctx, {})
    await vi.waitFor(() => { expect(ctx.typert.contexts.getHost('agent')).not.toBe(defaultProvider) })
    const provider = ctx.typert.contexts.getHost('agent')
    if (provider === undefined) throw new Error('Agent Host Context provider was not mounted')

    const resolution = provider.resolve(sessionId)
    await expect(resolution).rejects.toBeInstanceOf(TypertLookupFailure)
    await expect(resolution).rejects.toMatchObject({ failure: { code: 'agent-busy' } })
    await ctx.fiber.dispose()
  })
})

describe('API Remote owned stale-cursor recovery', () => {
  it('retains the cold-resume handle, singleflights duplicates, and reuses setup', async () => {
    const ctx = await createContext()
    const sessionId = sid('owned-recovery')
    const meta = header(sessionId)
    const recoveries = new WeakMap<Session, { metadata: SessionRecoveryMetadata; outbox: SessionEvent[] }>()
    const frames: ApiRemoteRecoveryFrame[] = []
    provideSession(ctx, meta, () => Promise.resolve({ meta, events: [] }), {
      getRecoveryMetadata: (session: Session) => recoveries.get(session)?.metadata,
      readRecoveryOutbox: (session: Session) => recoveries.get(session)?.outbox,
      releaseRecovery: (session: Session) => recoveries.delete(session),
    })
    const dispose = vi.fn()
    const resume = vi.spyOn(ctx.agents, 'resume').mockImplementation(() =>
      Promise.resolve(ownedHandle(ctx, sessionId, dispose)))
    const setup = vi.fn<NonNullable<ApiRemoteAgentOptions['setup']>>(_session => () => {})
    const lifecycle = new ApiRemoteSessionLifecycle(ctx, { onRecovery: (frame) => { frames.push(frame) } })
    const resolve = createApiRemoteAgentResolver(ctx, { lifecycle, setup })
    const initial = await resolve(sessionId)
    if ('error' in initial) throw new Error('initial resume failed')
    const metadata: SessionRecoveryMetadata = {
      sessionId,
      code: 'SESSION_STALE_CURSOR',
      fromSeq: 0,
      toSeq: 1,
      eventCount: 1,
      expectedRevision: SessionPersistenceRevision('rev-old'),
      observedRevision: SessionPersistenceRevision('rev-new'),
      pendingCount: 0,
    }
    recoveries.set(initial.agent.session, { metadata, outbox: [] })

    ctx.emit('session/stale-cursor', initial.agent.session, metadata)
    ctx.emit('session/stale-cursor', initial.agent.session, metadata)

    await vi.waitFor(() => { expect(frames.some(frame => frame.state === 'ready')).toBe(true) })
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(resume).toHaveBeenCalledTimes(2)
    expect(setup).toHaveBeenCalledTimes(2)
    expect(frames.filter(frame => frame.state === 'detected')).toHaveLength(1)
    expect(frames.at(-1)).toMatchObject({ sessionId, epoch: 1, state: 'ready', pendingCount: 0 })
    expect(ctx.agents.get(sessionId)).not.toBe(initial.agent)
    await ctx.fiber.dispose()
  })

  it('fails closed for an external live Agent without a Host-owned handle', async () => {
    const ctx = await createContext()
    const sessionId = sid('external-recovery')
    const dispose = vi.fn()
    const external = ownedHandle(ctx, sessionId, dispose)
    const recoveries = new WeakMap<Session, SessionRecoveryMetadata>()
    const meta = header(sessionId)
    provideSession(ctx, meta, () => Promise.resolve({ meta, events: [] }), {
      getRecoveryMetadata: (session: Session) => recoveries.get(session),
      readRecoveryOutbox: () => [],
      releaseRecovery: () => true,
    })
    const frames: ApiRemoteRecoveryFrame[] = []
    const lifecycle = new ApiRemoteSessionLifecycle(ctx, { onRecovery: (frame) => { frames.push(frame) } })
    const resume = vi.spyOn(ctx.agents, 'resume')
    const resolve = createApiRemoteAgentResolver(ctx, { lifecycle })
    const metadata: SessionRecoveryMetadata = {
      sessionId,
      code: 'SESSION_STALE_CURSOR',
      fromSeq: 0,
      toSeq: 0,
      eventCount: 0,
      expectedRevision: SessionPersistenceRevision('rev'),
      pendingCount: 0,
    }
    recoveries.set(external.agent.session, metadata)

    ctx.emit('session/stale-cursor', external.agent.session, metadata)

    await vi.waitFor(() => { expect(frames.at(-1)?.state).toBe('manual') })
    expect(frames.at(-1)).toMatchObject({ diagnosticCode: 'SESSION_RECOVERY_FOREIGN' })
    expect(dispose).not.toHaveBeenCalled()
    expect(resume).not.toHaveBeenCalled()
    expect(ctx.agents.get(sessionId)).toBe(external.agent)
    const refused = await resolve(sessionId)
    expect(refused).toMatchObject({ error: { code: 'session-recovering' } })
    await ctx.fiber.dispose()
  })
})
