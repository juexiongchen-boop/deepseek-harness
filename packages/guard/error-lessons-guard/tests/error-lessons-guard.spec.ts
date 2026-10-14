import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as ErrorLessonsGuard from '@deepseek-ai/dsh-error-lessons-guard'
import type { Config } from '@deepseek-ai/dsh-error-lessons-guard'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

/**
 * Behavior suite for the error-lessons guard: rule matching per tool, the
 * once-per-rule-per-agent cap, config selection, and fail-loud validation —
 * all driven through a real agent loop against a scripted mock adapter.
 */

/** Boot the core spine + the guard with the pwsh/write fixture tools. */
async function harness(config: Config = {}): Promise<Context> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(ErrorLessonsGuard, config)
  ctx.tools.register(defineContentToolFixture({ name: 'pwsh', description: 'p', parameters: {}, async execute() { return [{ type: 'text', text: 'ok' }] } }))
  ctx.tools.register(defineContentToolFixture({ name: 'write', description: 'w', parameters: {}, async execute() { return [{ type: 'text', text: 'ok' }] } }))
  return ctx
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => { const d = ctx.on('agent/status', ({ agent: s, status: st }) => { if (s === agent && st === 'idle') { d(); resolve() } }) })
}

/** Every guard-injected user message in the agent's log, as joined text + source summary. */
function warnings(agent: Agent): { text: string; summary: string }[] {
  return [...agent.session.events]
    .filter((e): e is SessionEvent<'user/message'> => e.type === 'user/message'
      && e.data.source.kind === 'plugin' && e.data.source.plugin === 'error-lessons-guard')
    .map(e => ({
      text: e.data.content.map(block => block.type === 'text' ? block.text : '').join('|'),
      summary: String((e.data.source as { summary?: string }).summary ?? ''),
    }))
}

async function runScript(ctx: Context, id: string, responses: ReturnType<typeof toolCallResponse>[]): Promise<Agent> {
  // Adapter names register once per context, so each scripted run gets its own.
  const name = `mock-${id}`
  ctx.llm.registerAdapter([name], new MockAdapter([...responses, textResponse('done')]))
  const agent = ctx.agentLoop.create(SessionId(id), { provider: name, model: 'mock' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
  await waitForIdle(ctx, agent)
  return agent
}

describe('rule matching', () => {
  it('warns on a pwsh command using ~ in a native-command path', async () => {
    const ctx = await harness()
    const agent = await runScript(ctx, 'g1', [
      toolCallResponse('c1', 'pwsh', { command: 'node --no-warnings ~/.dsh/errors.mjs index' }),
    ])
    const found = warnings(agent)
    expect(found).toHaveLength(1)
    expect(found[0]!.summary).toBe('pwsh-tilde-path')
    expect(found[0]!.text).toContain('$env:USERPROFILE')
  })

  it('warns on a pwsh command joining statements with &&', async () => {
    const ctx = await harness()
    const agent = await runScript(ctx, 'g2', [
      toolCallResponse('c1', 'pwsh', { command: 'node a.mjs && node b.mjs' }),
    ])
    const found = warnings(agent)
    expect(found.map(w => w.summary)).toEqual(['pwsh-andand'])
    expect(found[0]!.text).toContain('不支持 &&')
  })

  it('warns on Set-Content -Encoding UTF8 and on inline node -e quoting in one command', async () => {
    const ctx = await harness()
    const agent = await runScript(ctx, 'g3', [
      toolCallResponse('c1', 'pwsh', { command: 'Set-Content -Encoding UTF8 out.txt "x"; node -e "console.log(1)"' }),
    ])
    const found = warnings(agent)
    expect(found.map(w => w.summary).sort()).toEqual(['inline-quoting', 'ps-write-bom'])
  })

  it('warns when writing a .ps1 file with non-ASCII content, not for pure ASCII', async () => {
    const ctx = await harness()
    const agent = await runScript(ctx, 'g4', [
      toolCallResponse('c1', 'write', { file_path: 'F:/tmp/中文脚本.ps1', content: 'Write-Output "你好"' }),
      toolCallResponse('c2', 'write', { file_path: 'F:/tmp/plain.ps1', content: 'Write-Output "hello"' }),
    ])
    const found = warnings(agent)
    expect(found.map(w => w.summary)).toEqual(['ps1-non-ascii'])
    expect(found[0]!.text).toContain('纯 ASCII')
  })

  it('warns when overwriting an xlsx file', async () => {
    const ctx = await harness()
    const agent = await runScript(ctx, 'g5', [
      toolCallResponse('c1', 'write', { file_path: 'F:/tmp/report.xlsx', content: 'binary' }),
    ])
    const found = warnings(agent)
    expect(found.map(w => w.summary)).toEqual(['excel-write-lock'])
  })

  it('ignores calls that match no rule', async () => {
    const ctx = await harness()
    const agent = await runScript(ctx, 'g6', [
      toolCallResponse('c1', 'pwsh', { command: 'Get-ChildItem' }),
    ])
    expect(warnings(agent)).toHaveLength(0)
  })
})

describe('once-per-rule-per-agent cap', () => {
  it('fires each rule at most once per agent, and a new agent gets a fresh warning', async () => {
    const ctx = await harness()
    const first = await runScript(ctx, 'g7', [
      toolCallResponse('c1', 'pwsh', { command: 'node ~/.dsh/a.mjs' }),
      toolCallResponse('c2', 'pwsh', { command: 'node ~/.dsh/b.mjs' }),
    ])
    expect(warnings(first)).toHaveLength(1)
    const second = await runScript(ctx, 'g8', [
      toolCallResponse('c1', 'pwsh', { command: 'node ~/.dsh/c.mjs' }),
    ])
    expect(warnings(second)).toHaveLength(1)
  })
})

describe('config', () => {
  it('restricts active rules to the configured ids', async () => {
    const ctx = await harness({ rules: ['pwsh-andand'] })
    const agent = await runScript(ctx, 'g9', [
      toolCallResponse('c1', 'pwsh', { command: 'node ~/.dsh/a.mjs && echo x' }),
    ])
    expect(warnings(agent).map(w => w.summary)).toEqual(['pwsh-andand'])
  })

  it('fails loud on an unknown rule id', async () => {
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    await expect(ctx.plugin(ErrorLessonsGuard, { rules: ['no-such-rule'] })).rejects.toThrow('no-such-rule')
  })

  it('installs nothing when disabled', async () => {
    const ctx = await harness({ enabled: false })
    const agent = await runScript(ctx, 'g10', [
      toolCallResponse('c1', 'pwsh', { command: 'node ~/.dsh/a.mjs && echo x' }),
    ])
    expect(warnings(agent)).toHaveLength(0)
  })
})
