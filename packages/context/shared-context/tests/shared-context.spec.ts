import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { Inbox } from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CallId } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import * as sharedContext from '@deepseek-ai/dsh-shared-context'

const testToolSignal = new AbortController().signal

function stubAgent(session: Session): Agent {
  const agent: Agent = {
    id: session.id,
    options: {},
    session,
    inbox: new Inbox(session, { inserted: () => {}, discarded: () => {}, claimed: () => {} }),
    get status() { return 'running' as const },
    ctx: new Context(),
    send: () => {},
    followup: () => {},
    steer: () => ({ outcome: Promise.resolve({ status: 'rejected' as const }) }),
    inject() {},
    cancel() {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle() { return Promise.resolve() },
  }
  return agent
}

function sessionWithCwd(cwd: string): Session {
  const id = SessionId(`shared-context-${Math.random()}`)
  return Session.create(id, undefined, {
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: Date.now(),
    cwd,
  })
}

async function execute(ctx: Context, name: string, args: unknown, agent: Agent): Promise<ToolExecutionResult> {
  return await ctx.tools.execute({
    signal: testToolSignal,
    callId: CallId(`call-${Math.random()}`),
    name,
    arguments: args,
    agent,
  })
}

function resultText(result: ToolExecutionResult): string {
  if (result.isError) throw new Error('expected tool success')
  return result.content
    .filter((block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('\n')
}

function recordIdOf(result: ToolExecutionResult): string {
  const value = result.value as { record_id: string } | undefined
  if (value === undefined) throw new Error('expected structured tool value')
  return value.record_id
}

describe('shared-context plugin', () => {
  it('registers the three tools plus the policy section and injection context, and disposes cleanly', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ToolRuntime)
    const fiber = await ctx.plugin(sharedContext, { autoSummarize: false, autoCapture: false })

    for (const name of ['context_write', 'context_read', 'context_delete']) {
      expect(ctx.tools.get(name)?.name).toBe(name)
    }

    const assembly = await ctx.systemPrompt.assemble()
    expect(assembly.sections.some(section => section.name === 'shared-context:policy')).toBe(true)
    expect(assembly.contexts.some(context => context.name === 'shared-context')).toBe(true)
    expect(assembly.contexts.find(context => context.name === 'shared-context')?.text).toBe('')

    await fiber.dispose()
    expect(ctx.tools.get('context_write')).toBeUndefined()
    expect((await ctx.systemPrompt.assemble()).sections.some(section => section.name === 'shared-context:policy')).toBe(false)
  })

  it('writes, injects the index summary, and reads full content only on demand', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'shared-context-'))
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(sharedContext, { autoSummarize: false, autoCapture: false, maxInjectRecords: 5 })

    const agent = stubAgent(sessionWithCwd(cwd))

    const write = await execute(ctx, 'context_write', {
      content: 'The full decision body explaining why SQLite is the backing store.',
      summary: 'Use per-workspace SQLite for shared context',
      kind: 'decision',
      title: 'SQLite storage',
      tags: ['architecture'],
    }, agent)
    expect(write.isError).toBe(false)
    const recordId = recordIdOf(write)

    // Index view: summary present, full content withheld.
    const indexRead = await execute(ctx, 'context_read', { limit: 10 }, agent)
    const indexText = resultText(indexRead)
    expect(indexText).toContain('Use per-workspace SQLite for shared context')
    expect(indexText).not.toContain('full decision body')

    // Full view by record id.
    const fullRead = await execute(ctx, 'context_read', { record_id: recordId }, agent)
    expect(resultText(fullRead)).toContain('full decision body')

    // Auto-injection carries the index summary, not the full content.
    const assembly = await ctx.systemPrompt.assemble({ agent })
    const injected = assembly.contexts.find(context => context.name === 'shared-context')?.text ?? ''
    expect(injected).toContain('Use per-workspace SQLite for shared context')
    expect(injected).toContain('[#architecture]')
    expect(injected).not.toContain('full decision body')
  })

  it('parses the three-line summary format with fallbacks', () => {
    const parsed = sharedContext.parseSummary('TITLE: Foo\nSUMMARY: one line\nCONTENT: multi\nline body')
    expect(parsed).toEqual({ title: 'Foo', summary: 'one line', content: 'multi\nline body' })

    const fallback = sharedContext.parseSummary('just raw text')
    expect(fallback.title).toBe('')
    expect(fallback.summary).toBe('conversation summary')
    expect(fallback.content).toBe('just raw text')
  })

  it('recognizes explicit confirmations and rejects questions, negations, and long prose', () => {
    expect(sharedContext.isConfirmation('就这样，用 SQLite 这个方案')).toBe(true)
    expect(sharedContext.isConfirmation('go ahead')).toBe(true)
    expect(sharedContext.isConfirmation('确定这么做')).toBe(true)

    expect(sharedContext.isConfirmation('这样行吗？')).toBe(false)
    expect(sharedContext.isConfirmation('我不同意')).toBe(false)
    expect(sharedContext.isConfirmation('帮我把这段代码重构一下，然后再加一个测试覆盖边界情况。'.repeat(4))).toBe(false)
    expect(sharedContext.isConfirmation('')).toBe(false)
  })
})
