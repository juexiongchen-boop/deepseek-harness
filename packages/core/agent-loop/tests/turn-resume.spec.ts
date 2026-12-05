import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { MockAdapter, textResponse } from './mock-adapter.ts'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'

// turn/resume (对话体验重构 PB1): a closed resumable turn is reopened under its
// OWN turn number and the interrupted step re-runs, so the log stays
// append-only while every reader still sees one turn.

async function harness(adapter: MockAdapter): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
}

function follow(agent: Agent, text: string): void {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
}

function guard(agent: Agent) {
  if (agent.resumeTurn === undefined) throw new Error('expected a driving agent')
  return agent as Agent & { resumeTurn(): boolean }
}

/** Throwing script entry: the model call fails terminally (turn/end error). */
function boom(): () => StreamChunk[] {
  return () => {
    throw new Error('model exploded')
  }
}

function boundaryTypes(agent: Agent): string[] {
  return agent.session.events
    .map(event => event.type)
    .filter(type => type === 'turn/start' || type === 'turn/resume' || type === 'turn/end' || type === 'step/start')
}

function turnEnds(agent: Agent): Array<{ turn: number; kind: string }> {
  return agent.session.events.flatMap((event) => {
    if (event.type !== 'turn/end') return []
    return [{ turn: event.data.turn, kind: event.data.reason.kind }]
  })
}

describe('turn/resume', () => {
  it('reopens a failed turn under the same number and re-runs its interrupted step', async () => {
    const adapter = new MockAdapter([boom(), textResponse('recovered')])
    const ctx = await harness(adapter)
    const agent = guard(ctx.agentLoop.create(SessionId('resume-error'), { provider: 'mock', model: 'mock' }))

    follow(agent, 'first attempt')
    await agent.whenIdle()
    expect(turnEnds(agent)).toEqual([{ turn: 1, kind: 'error' }])

    expect(agent.resumeTurn()).toBe(true)
    await agent.whenIdle()

    // One turn boundary opened, one resumed, one end — never a second turn.
    expect(boundaryTypes(agent)).toEqual(['turn/start', 'step/start', 'turn/end', 'turn/resume', 'step/start', 'turn/end'])
    const resume = agent.session.events.find(event => event.type === 'turn/resume')
    expect(resume?.type === 'turn/resume' && resume.data).toEqual({ turn: 1, fromStep: 1 })
    const resumedStep = agent.session.events.filter(event => event.type === 'step/start').at(-1)
    expect(resumedStep?.type === 'step/start' && resumedStep.data).toEqual({ turn: 1, step: 1 })
    expect(turnEnds(agent)).toEqual([{ turn: 1, kind: 'error' }, { turn: 1, kind: 'completed' }])
    expect(adapter.requests).toHaveLength(2)
  })

  it('continues the numbering: a follow-up after a resume is turn + 1, never turn + 2', async () => {
    const adapter = new MockAdapter([boom(), textResponse('recovered'), textResponse('next')])
    const ctx = await harness(adapter)
    const agent = guard(ctx.agentLoop.create(SessionId('resume-numbering'), { provider: 'mock', model: 'mock' }))

    follow(agent, 'first')
    await agent.whenIdle()
    agent.resumeTurn()
    await agent.whenIdle()
    follow(agent, 'second')
    await agent.whenIdle()

    const starts = agent.session.events.flatMap((event) => {
      if (event.type === 'turn/start') return [{ type: 'start', turn: event.data.turn }]
      if (event.type === 'turn/resume') return [{ type: 'resume', turn: event.data.turn }]
      return []
    })
    expect(starts).toEqual([{ type: 'start', turn: 1 }, { type: 'resume', turn: 1 }, { type: 'start', turn: 2 }])
  })

  it('re-runs the interrupted STEP, not the whole turn', async () => {
    // Step 1 completes; a staged next-step context opens step 2, which fails.
    const adapter = new MockAdapter([textResponse('step one'), boom(), textResponse('step two recovered')])
    const ctx = await harness(adapter)
    const agent = guard(ctx.agentLoop.create(SessionId('resume-multistep'), { provider: 'mock', model: 'mock' }))

    follow(agent, 'work')
    agent.inject(createUserMessage({ content: [{ type: 'text', text: 'context' }], source: { kind: 'plugin', plugin: 'p' } }))
    await agent.whenIdle()
    expect(turnEnds(agent)).toEqual([{ turn: 1, kind: 'error' }])

    agent.resumeTurn()
    await agent.whenIdle()

    const resume = agent.session.events.find(event => event.type === 'turn/resume')
    expect(resume?.type === 'turn/resume' && resume.data.fromStep).toBe(2)
    const steps = agent.session.events.flatMap((event) => {
      if (event.type !== 'step/start') return []
      return [{ turn: event.data.turn, step: event.data.step }]
    })
    // step 1 once, step 2 twice (interrupted attempt + re-run) — all in turn 1.
    expect(steps).toEqual([{ turn: 1, step: 1 }, { turn: 1, step: 2 }, { turn: 1, step: 2 }])
  })

  it('chains resumes while each reopened turn ends resumably again', async () => {
    const adapter = new MockAdapter([boom(), boom(), textResponse('third time is the charm')])
    const ctx = await harness(adapter)
    const agent = guard(ctx.agentLoop.create(SessionId('resume-chain'), { provider: 'mock', model: 'mock' }))

    follow(agent, 'run')
    await agent.whenIdle()
    expect(agent.resumeTurn()).toBe(true)
    await agent.whenIdle()
    expect(turnEnds(agent)).toEqual([{ turn: 1, kind: 'error' }, { turn: 1, kind: 'error' }])
    expect(agent.resumeTurn()).toBe(true)
    await agent.whenIdle()

    expect(turnEnds(agent)).toEqual([
      { turn: 1, kind: 'error' },
      { turn: 1, kind: 'error' },
      { turn: 1, kind: 'completed' },
    ])
    const resumes = agent.session.events.filter(event => event.type === 'turn/resume')
    expect(resumes).toHaveLength(2)
  })

  it('refuses a completed turn, an empty log, and a busy agent', async () => {
    const ctx = await harness(new MockAdapter([textResponse('done'), 'hang']))
    const agent = guard(ctx.agentLoop.create(SessionId('resume-guards'), { provider: 'mock', model: 'mock' }))

    // No turn at all yet.
    expect(agent.resumeTurn()).toBe(false)

    follow(agent, 'hello')
    // Busy: the driver phase is claimed synchronously.
    expect(agent.resumeTurn()).toBe(false)
    await agent.whenIdle()
    // Completed turns are terminal.
    expect(agent.resumeTurn()).toBe(false)
  })

  it('resumes a max-tokens cut-off turn', async () => {
    const adapter = new MockAdapter([
      [
        { type: 'block-start', index: 0, blockType: 'text' },
        { type: 'text-delta', index: 0, text: 'truncated' },
        { type: 'block-end', index: 0, block: { type: 'text', text: 'truncated' } },
        { type: 'usage', usage: { inputTokens: 10, outputTokens: 2 } },
        { type: 'finish', reason: { kind: 'max-tokens' } },
      ],
      textResponse('finished'),
    ])
    const ctx = await harness(adapter)
    const agent = guard(ctx.agentLoop.create(SessionId('resume-max-tokens'), { provider: 'mock', model: 'mock' }))

    follow(agent, 'long')
    await agent.whenIdle()
    expect(turnEnds(agent)).toEqual([{ turn: 1, kind: 'max-tokens' }])
    expect(agent.resumeTurn()).toBe(true)
    await agent.whenIdle()
    expect(turnEnds(agent)).toEqual([{ turn: 1, kind: 'max-tokens' }, { turn: 1, kind: 'completed' }])
  })
})
