import { afterEach, describe, expect, it } from 'vitest'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-presets'
import type {} from '@deepseek-ai/dsh-tools'
import { CallId, createUserMessage } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import { launchWebScaffold, type WebScaffold } from './scaffold.ts'

const PRESETS = ['standard', 'code', 'cordis'] as const
const HISTORY_TOOLS = [
  'session_event_read',
  'session_event_search',
  'session_event_trace',
  'session_search',
  'session_trace',
]

function textOf(result: { content: readonly { type: string; text?: string }[] }): string {
  return result.content.map(block => block.type === 'text' ? block.text ?? '' : '').join('\n')
}

describe('shipped chat history search', () => {
  let scaffold: WebScaffold | undefined
  const handles: AgentHandle[] = []

  afterEach(async () => {
    for (const handle of handles.splice(0)) await handle.dispose()
    await scaffold?.close()
    scaffold = undefined
  })

  it('mounts all five tools in every full preset and searches only the caller workspace', async () => {
    scaffold = await launchWebScaffold()
    const { ctx, workspaceCwd } = scaffold
    const sameWorkspace = SessionId('history-same-workspace')
    const otherWorkspace = SessionId('history-other-workspace')
    const otherCwd = `${workspaceCwd}-other`
    const createdAt = Date.now() - 60_000
    for (const [id, cwd, body] of [
      [sameWorkspace, workspaceCwd, '历史记忆验收锚点 青梅收藏夹 chat-history-integration-needle'],
      [otherWorkspace, otherCwd, '其他工作区 青梅收藏夹 chat-history-integration-needle'],
    ] as const) {
      await ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt, cwd })
      await ctx.sessionPersistence.append(id, [{
        type: 'user/message',
        seq: 0,
        time: createdAt + 1,
        data: createUserMessage({ content: [{ type: 'text', text: body }], source: { kind: 'user' } }),
        surfaceOp: 'append',
      }])
    }

    let call = 0
    for (const preset of PRESETS) {
      const handle = await ctx.agents.create({
        sessionId: SessionId(`history-caller-${preset}`),
        meta: { cwd: workspaceCwd, agentPreset: preset },
        setup: agentCtx => ctx.agentPresets.mount(agentCtx, preset).then(() => undefined),
      })
      handles.push(handle)
      const names = ctx.tools.schemas(handle.agent).map(schema => schema.name)
      expect(names.filter(name => HISTORY_TOOLS.includes(name)).sort()).toEqual(HISTORY_TOOLS)

      const execute = (name: string, args: unknown) => ctx.tools.execute({
        name: preset === 'code' ? 'run_code' : name,
        arguments: preset === 'code'
          ? { code: `return await tools.${name}(${JSON.stringify(args)})`, description: `Run ${name}` }
          : args,
        callId: CallId(`history-${preset}-${++call}`),
        signal: new AbortController().signal,
        agent: handle.agent,
      })
      const result = await execute('session_search', { query: '青梅收藏夹' })
      expect(result.isError, textOf(result)).toBe(false)
      const found = textOf(result)
      expect(found).toContain(sameWorkspace)
      expect(found).not.toContain(otherWorkspace)

      const exact = await execute('session_event_read', { session_id: sameWorkspace, seq: 0 })
      expect(exact.isError, textOf(exact)).toBe(false)
      expect(textOf(exact)).toContain('chat-history-integration-needle')
    }
  }, 120_000)
})
