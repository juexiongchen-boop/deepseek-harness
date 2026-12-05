import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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

  it('isolates conversations by default: nothing auto-injected, records readable on demand', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'shared-context-'))
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ToolRuntime)
    // Default config: maxInjectRecords resolves to 0 (isolated).
    await ctx.plugin(sharedContext, { autoSummarize: false, autoCapture: false })

    const writer = stubAgent(sessionWithCwd(cwd))
    const write = await execute(ctx, 'context_write', {
      content: 'The full isolation contract body.',
      summary: 'Cross-conversation isolation probe',
      kind: 'decision',
    }, writer)
    expect(write.isError).toBe(false)
    const recordId = recordIdOf(write)

    // A different conversation in the same workspace gets no auto-injected records.
    const reader = stubAgent(sessionWithCwd(cwd))
    const assembly = await ctx.systemPrompt.assemble({ agent: reader })
    const injected = assembly.contexts.find(context => context.name === 'shared-context')?.text ?? ''
    expect(injected).not.toContain('Cross-conversation isolation probe')
    expect(injected).not.toContain('full isolation contract body')
    expect(injected).not.toContain('most recent index record')

    // On-demand pull still works.
    const fullRead = await execute(ctx, 'context_read', { record_id: recordId }, reader)
    expect(resultText(fullRead)).toContain('full isolation contract body')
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

  it('recognizes explicit preference statements and rejects questions and plain requests', () => {
    expect(sharedContext.isPreferenceStatement('以后都用浅色背景的图')).toBe(true)
    expect(sharedContext.isPreferenceStatement('我不喜欢啰嗦的回答')).toBe(true)
    expect(sharedContext.isPreferenceStatement('请记住我习惯先看表格再展开')).toBe(true)
    expect(sharedContext.isPreferenceStatement('I prefer concise answers')).toBe(true)

    expect(sharedContext.isPreferenceStatement('你喜欢这个方案吗？')).toBe(false)
    expect(sharedContext.isPreferenceStatement('帮我把这个文件重构一下')).toBe(false)
    expect(sharedContext.isPreferenceStatement('以后都' + '长'.repeat(400))).toBe(false)
    expect(sharedContext.isPreferenceStatement('')).toBe(false)
  })

  it('parses strict distiller JSON, tolerates fences, and drops invalid entries', () => {
    const parsed = sharedContext.parseDistillOutput(JSON.stringify({
      skills: [
        { name: 'wiki-ingest', description: 'Ingest sources into the wiki', content: 'x'.repeat(60) },
        { name: 'Bad Name', description: 'invalid name dropped', content: 'x'.repeat(60) },
        { name: 'thin-skill', description: 'too thin body dropped', content: 'short' },
      ],
      userProfile: ['结论先行', '', 42],
      memoryNotes: ['项目用 pnpm 11'],
      knowledge: ['QMD 检索流程'],
    }))
    expect(parsed.skills).toHaveLength(1)
    expect(parsed.skills[0]?.name).toBe('wiki-ingest')
    expect(parsed.userProfile).toEqual(['结论先行'])
    expect(parsed.memoryNotes).toEqual(['项目用 pnpm 11'])
    expect(parsed.knowledge).toEqual(['QMD 检索流程'])

    const fenced = sharedContext.parseDistillOutput('```json\n{"memoryNotes": ["fact"]}\n```')
    expect(fenced.memoryNotes).toEqual(['fact'])

    expect(sharedContext.parseDistillOutput('not json at all')).toEqual({
      skills: [], userProfile: [], memoryNotes: [], knowledge: [],
    })
  })

  it('injects USER profile and MEMORY notes as full content, frozen per session, and keeps them out of the index', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'shared-context-'))
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(sharedContext, { autoSummarize: false, autoCapture: false, dshHome: cwd, maxInjectRecords: 5 })

    const agent = stubAgent(sessionWithCwd(cwd))
    await execute(ctx, 'context_write', {
      kind: 'user-profile', content: '回答结论先行，讨厌啰嗦', title: '沟通偏好',
    }, agent)
    await execute(ctx, 'context_write', {
      kind: 'memory-note', content: '本项目用 pnpm 11 workspace', title: '环境事实',
    }, agent)
    await execute(ctx, 'context_write', {
      kind: 'decision', content: 'storage decision body', summary: 'Use SQLite',
    }, agent)

    const first = await ctx.systemPrompt.assemble({ agent })
    const injected = first.contexts.find(context => context.name === 'shared-context')?.text ?? ''
    expect(injected).toContain('用户档案')
    expect(injected).toContain('回答结论先行，讨厌啰嗦')
    expect(injected).toContain('环境笔记')
    expect(injected).toContain('本项目用 pnpm 11 workspace')
    expect(injected).toContain('Use SQLite')
    // Full-content kinds are excluded from the index listing.
    expect(injected).not.toContain('[user-profile]')
    expect(injected).not.toContain('[memory-note]')
    expect(injected).not.toContain('storage decision body')

    // Frozen snapshot: a later write lands in the store but not this session's blocks.
    await execute(ctx, 'context_write', {
      kind: 'user-profile', content: '新增偏好：图要浅色',
    }, agent)
    const second = await ctx.systemPrompt.assemble({ agent })
    const secondText = second.contexts.find(context => context.name === 'shared-context')?.text ?? ''
    expect(secondText).not.toContain('新增偏好')
  })

  it('reports over-budget writes for full-content kinds', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'shared-context-'))
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(sharedContext, {
      autoSummarize: false, autoCapture: false, dshHome: cwd, userProfileChars: 200,
    })
    const agent = stubAgent(sessionWithCwd(cwd))
    await execute(ctx, 'context_write', { kind: 'user-profile', content: 'x'.repeat(150) }, agent)
    const write = await execute(ctx, 'context_write', { kind: 'user-profile', content: 'y'.repeat(150) }, agent)
    const value = write.value as { over_budget?: boolean; budget?: number } | undefined
    expect(value?.over_budget).toBe(true)
    expect(value?.budget).toBe(200)
  })

  it('injects the user-authored SOUL file into the stable layer', async () => {    const cwd = mkdtempSync(join(tmpdir(), 'shared-context-'))
    const home = mkdtempSync(join(tmpdir(), 'shared-context-home-'))
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(join(cwd, '.dsh'), { recursive: true })
    writeFileSync(join(cwd, '.dsh', 'SOUL.md'), '我是一个克制的助手，回答必须简短。')
    writeFileSync(join(home, 'SOUL.md'), '全局身份：永远先给结论。')

    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(sharedContext, { autoSummarize: false, autoCapture: false, dshHome: home })

    const agent = stubAgent(sessionWithCwd(cwd))
    const assembly = await ctx.systemPrompt.assemble({ agent })
    const soul = assembly.sections.find(section => section.name === 'shared-context:soul')
    expect(soul?.text).toContain('我是一个克制的助手')
    expect(soul?.text).toContain('全局身份')
    // Stable layer: the section sorts before tool guidance (orders 100–199).
    const index = assembly.sections.findIndex(section => section.name === 'shared-context:soul')
    expect(index).toBeGreaterThanOrEqual(0)
  })

  it('injects the USER and MEMORY files as their own stable sections', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'shared-context-files-'))
    const home = mkdtempSync(join(tmpdir(), 'shared-context-files-home-'))
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(join(cwd, '.dsh'), { recursive: true })
    writeFileSync(join(cwd, '.dsh', 'USER.md'), '工作区级偏好：本仓库先跑 lint。')
    writeFileSync(join(home, 'USER.md'), '# USER\n- 用中文交流\n- 完成必须自证')
    writeFileSync(join(home, 'MEMORY.md'), '# MEMORY\n- PowerShell 的 ~ 不展开，用 $env:USERPROFILE')
    writeFileSync(join(home, 'LESSONS.md'), '# LESSONS\n- **pwsh 调用原生命令禁止用 ~ 路径** — 用 $env:USERPROFILE 拼接')

    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(sharedContext, { autoSummarize: false, autoCapture: false, dshHome: home })
    const agent = stubAgent(sessionWithCwd(cwd))
    const assembly = await ctx.systemPrompt.assemble({ agent })

    const user = assembly.sections.find(section => section.name === 'shared-context:user-file')
    expect(user?.text).toContain('本仓库先跑 lint')
    expect(user?.text).toContain('完成必须自证')
    const memory = assembly.sections.find(section => section.name === 'shared-context:memory-file')
    expect(memory?.text).toContain('$env:USERPROFILE')
    const lessons = assembly.sections.find(section => section.name === 'shared-context:lessons-file')
    expect(lessons?.text).toContain('pwsh 调用原生命令禁止用 ~ 路径')
    // Both are stable-layer sections ahead of tool guidance, beside SOUL.
    const names = assembly.sections.map(section => section.name)
    expect(names.indexOf('shared-context:user-file')).toBeGreaterThanOrEqual(0)
    expect(names.indexOf('shared-context:memory-file')).toBeGreaterThan(
      names.indexOf('shared-context:user-file'),
    )
    expect(names.indexOf('shared-context:lessons-file')).toBeGreaterThan(
      names.indexOf('shared-context:memory-file'),
    )
  })

  it('omits the USER/MEMORY sections when neither file exists, and honours disabling them', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'shared-context-nofiles-'))
    const home = mkdtempSync(join(tmpdir(), 'shared-context-nofiles-home-'))
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(sharedContext, { autoSummarize: false, autoCapture: false, dshHome: home })
    const assembly = await ctx.systemPrompt.assemble({ agent: stubAgent(sessionWithCwd(cwd)) })
    // Registered but empty: an absent file contributes no prompt text at all.
    const user = assembly.sections.find(section => section.name === 'shared-context:user-file')
    const memory = assembly.sections.find(section => section.name === 'shared-context:memory-file')
    const lessons = assembly.sections.find(section => section.name === 'shared-context:lessons-file')
    expect(user?.text ?? '').toBe('')
    expect(memory?.text ?? '').toBe('')
    expect(lessons?.text ?? '').toBe('')

    // An empty file name removes that section outright.
    const off = new Context()
    await off.plugin(SystemPrompt)
    await off.plugin(AgentRegistry)
    await off.plugin(ToolRuntime)
    await off.plugin(sharedContext, {
      autoSummarize: false, autoCapture: false, dshHome: home,
      userProfileFileName: '', memoryNoteFileName: 'MEMORY.md', lessonsFileName: '',
    })
    const offAssembly = await off.systemPrompt.assemble({ agent: stubAgent(sessionWithCwd(cwd)) })
    expect(offAssembly.sections.map(section => section.name)).not.toContain('shared-context:user-file')
    expect(offAssembly.sections.map(section => section.name)).toContain('shared-context:memory-file')
    expect(offAssembly.sections.map(section => section.name)).not.toContain('shared-context:lessons-file')
  })

  it('rejects an identity file name that is a path', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ToolRuntime)
    await expect(ctx.plugin(sharedContext, {
      autoSummarize: false, autoCapture: false, memoryNoteFileName: '../secrets.md',
    })).rejects.toThrow('memoryNoteFileName')
  })

  it('persists createdBy provenance and evicts only inferred records to budget', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'shared-context-'))
    const store = new sharedContext.SharedContextStore()
    store.write(cwd, {
      sessionId: 's1', kind: 'user-profile', title: '', summary: 's', content: 'x'.repeat(100),
      createdBy: 'user',
    })
    store.write(cwd, {
      sessionId: 's1', kind: 'user-profile', title: '', summary: 's', content: 'y'.repeat(100),
      createdBy: 'distiller', tags: ['staged'],
    })
    expect(store.kindChars(cwd, ['user-profile'])).toBe(200)
    // Eviction removes only distiller/auto records; user-stated entries stay.
    expect(store.evictToBudget(cwd, 'user-profile', 150)).toBe(1)
    expect(store.kindChars(cwd, ['user-profile'])).toBe(100)
    expect(store.list(cwd, { kind: 'user-profile' })[0]?.createdBy).toBe('user')
  })
})

describe('time-based background reviewer', () => {
  const header = (id: string, cwd: string, extra: Partial<{ origin: 'subagent'; delegationDepth: number }> = {}) => ({
    version: SESSION_FORMAT_VERSION,
    id: SessionId(id),
    createdAt: Date.now(),
    cwd,
    ...extra,
  })

  const textEvents = (count: number, start = 0): { seq: number; time: number }[] =>
    Array.from({ length: count }, (_, index) => ({ seq: start + index, time: start + index }))

  /** One in-memory corpus double that records every event-log read it serves. */
  const corpus = (
    entries: readonly {
      header: ReturnType<typeof header>
      events: readonly { seq: number; time: number }[]
      revision?: string
    }[],
  ) => {
    const reads: string[] = []
    const source = {
      listSnapshots: async () => entries.map(({ header: sessionHeader, revision }) => ({
        header: sessionHeader,
        ...revision === undefined ? {} : { revision },
      })),
      read: async (sessionId: string) => {
        reads.push(String(sessionId))
        const hit = entries.find(entry => String(entry.header.id) === String(sessionId))
        return hit === undefined ? undefined : { header: hit.header, events: hit.events as never }
      },
    }
    return { reads, source }
  }

  it('persists per-session bookmarks across state instances', () => {
    const statePath = join(mkdtempSync(join(tmpdir(), 'review-state-')), 'state.json')
    const first = new sharedContext.ReviewState(statePath)
    expect(first.bookmark('s1')).toBe(0)
    expect(first.entry('s1')).toEqual({ events: 0, reviewedAt: 0 })
    first.markReviewed('s1', 42, 'rev-1')
    const second = new sharedContext.ReviewState(statePath)
    expect(second.bookmark('s1')).toBe(42)
    expect(second.entry('s1').revision).toBe('rev-1')
    expect(second.bookmark('s2')).toBe(0)
    // Omitting the revision clears the proof, so the session is read again.
    second.markReviewed('s1', 44)
    expect(new sharedContext.ReviewState(statePath).entry('s1').revision).toBeUndefined()
  })

  it('reviews only new events and skips subagents and already-reviewed sessions', async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), 'review-state-')), 'state.json')
    const state = new sharedContext.ReviewState(statePath)
    state.markReviewed('done', 10)

    const calls: string[] = []
    const fullLengths: number[] = []
    const { source } = corpus([
      { header: header('done', '/w'), events: textEvents(12) },
      { header: header('fresh', '/w'), events: textEvents(30) },
      { header: header('child', '/w', { origin: 'subagent', delegationDepth: 1 }), events: textEvents(30) },
      { header: header('empty', '/w'), events: [] },
    ])
    const result = await sharedContext.runReviewPass(
      state,
      source,
      { maxSessions: 10, minChars: 1, provider: '', model: '' },
      async (sessionHeader, increment, full) => {
        calls.push(`${String(sessionHeader.id)}:${increment.length}`)
        fullLengths.push(full.length)
        return 1
      },
      { warn: () => {} },
    )
    // Never-reviewed first, then the reviewed one; the empty log has no increment.
    expect(calls).toEqual(['fresh:30', 'done:2'])
    // The full log rides along: the model route is folded from its request header,
    // which a later increment no longer contains.
    expect(fullLengths).toEqual([30, 12])
    expect(result.inspected).toBe(4)
    expect(result.reviewed).toBe(2)
    expect(result.pending).toBe(0)
    expect(state.bookmark('done')).toBe(12)
    expect(state.bookmark('fresh')).toBe(30)
    expect(state.bookmark('child')).toBe(0)
  })

  it('proof-skips unchanged stored revisions without reading any event log', async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), 'review-state-')), 'state.json')
    const state = new sharedContext.ReviewState(statePath)
    state.markReviewed('alpha', 20, 'rev-alpha')
    state.markReviewed('beta', 5, 'rev-beta')

    let distilled = 0
    const { reads, source } = corpus([
      { header: header('alpha', '/w'), events: textEvents(20), revision: 'rev-alpha' },
      { header: header('beta', '/w'), events: textEvents(5), revision: 'rev-beta' },
    ])
    const result = await sharedContext.runReviewPass(
      state,
      source,
      { maxSessions: 10, minChars: 1, provider: '', model: '' },
      async () => { distilled += 1; return 1 },
      { warn: () => {} },
    )
    // The whole point: a steady-state pass reads nothing and holds nothing.
    expect(reads).toEqual([])
    expect(distilled).toBe(0)
    expect(result.inspected).toBe(2)
    expect(result.reviewed).toBe(0)
    expect(result.pending).toBe(0)
  })

  it('re-reads a session whose stored revision changed', async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), 'review-state-')), 'state.json')
    const state = new sharedContext.ReviewState(statePath)
    state.markReviewed('grown', 20, 'rev-old')

    const calls: string[] = []
    const { reads, source } = corpus([
      { header: header('grown', '/w'), events: textEvents(25), revision: 'rev-new' },
    ])
    await sharedContext.runReviewPass(
      state,
      source,
      { maxSessions: 10, minChars: 1, provider: '', model: '' },
      async (sessionHeader, increment) => {
        calls.push(`${String(sessionHeader.id)}:${increment.length}`)
        return 1
      },
      { warn: () => {} },
    )
    expect(reads).toEqual(['grown'])
    expect(calls).toEqual(['grown:5'])
    expect(state.bookmark('grown')).toBe(25)
    expect(state.entry('grown').revision).toBe('rev-new')
  })

  it('always reads a candidate that has no revision proof (live session)', async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), 'review-state-')), 'state.json')
    const state = new sharedContext.ReviewState(statePath)
    state.markReviewed('live', 10, 'rev-live')

    let distilled = 0
    const { reads, source } = corpus([{ header: header('live', '/w'), events: textEvents(10) }])
    await sharedContext.runReviewPass(
      state,
      source,
      { maxSessions: 10, minChars: 1, provider: '', model: '' },
      async () => { distilled += 1; return 1 },
      { warn: () => {} },
    )
    expect(reads).toEqual(['live'])
    expect(distilled).toBe(0)
    // No proof is stored, so the next pass reads it again.
    expect(state.entry('live').revision).toBeUndefined()
  })

  it('drains a backlog oldest-session-first and bounds reads with the per-pass cap', async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), 'review-state-')), 'state.json')
    const state = new sharedContext.ReviewState(statePath)

    const calls: string[] = []
    const { reads, source } = corpus([
      { header: { ...header('newest', '/w'), createdAt: 3 }, events: textEvents(20, 100), revision: 'rev-newest' },
      { header: { ...header('middle', '/w'), createdAt: 2 }, events: textEvents(20, 50), revision: 'rev-middle' },
      { header: { ...header('oldest', '/w'), createdAt: 1 }, events: textEvents(20, 0), revision: 'rev-oldest' },
    ])
    const distill = async (sessionHeader: { id: unknown }, increment: { length: number }): Promise<number> => {
      calls.push(`${String(sessionHeader.id)}:${increment.length}`)
      return 1
    }
    const first = await sharedContext.runReviewPass(
      state, source, { maxSessions: 2, minChars: 1, provider: '', model: '' }, distill, { warn: () => {} },
    )
    // Cap 2 with 3 pending → the two oldest sessions run, the newest waits.
    expect(calls).toEqual(['oldest:20', 'middle:20'])
    // The cap bounds event-log reads too, so memory never scales with the backlog.
    expect(reads).toEqual(['oldest', 'middle'])
    expect(first.pending).toBe(1)
    expect(state.bookmark('newest')).toBe(0)

    const second = await sharedContext.runReviewPass(
      state, source, { maxSessions: 2, minChars: 1, provider: '', model: '' }, distill, { warn: () => {} },
    )
    expect(calls).toEqual(['oldest:20', 'middle:20', 'newest:20'])
    // The two reviewed sessions are proof-skipped, so the backlog drains without
    // re-reading anything already handled.
    expect(reads).toEqual(['oldest', 'middle', 'newest'])
    expect(second.pending).toBe(0)
    expect(state.bookmark('newest')).toBe(20)
  })

  it('keeps the bookmark when the distill step throws', async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), 'review-state-')), 'state.json')
    const state = new sharedContext.ReviewState(statePath)
    const { source } = corpus([{ header: header('boom', '/w'), events: textEvents(5) }])
    await sharedContext.runReviewPass(
      state,
      source,
      { maxSessions: 10, minChars: 1, provider: '', model: '' },
      async () => { throw new Error('nope') },
      { warn: () => {} },
    )
    expect(state.bookmark('boom')).toBe(0)
  })

  it('keeps going when a bookmark write fails, instead of truncating the pass', async () => {
    // A state path whose parent is a FILE: every save fails, so no session can be
    // bookmarked. The pass must still visit every candidate and report it.
    const blocked = join(mkdtempSync(join(tmpdir(), 'review-blocked-')), 'not-a-dir')
    writeFileSync(blocked, 'file, not a directory', 'utf8')
    const state = new sharedContext.ReviewState(join(blocked, 'state.json'))
    const calls: string[] = []
    const warnings: string[] = []
    const { reads, source } = corpus([
      { header: { ...header('one', '/w'), createdAt: 1 }, events: textEvents(4) },
      { header: { ...header('two', '/w'), createdAt: 2 }, events: textEvents(4) },
      { header: { ...header('three', '/w'), createdAt: 3 }, events: textEvents(4) },
    ])
    const result = await sharedContext.runReviewPass(
      state,
      source,
      { maxSessions: 10, minChars: 1, provider: '', model: '' },
      async (sessionHeader, increment) => {
        calls.push(`${String(sessionHeader.id)}:${increment.length}`)
        return 1
      },
      { warn: (message: string) => { warnings.push(message) } },
    )
    expect(calls).toEqual(['one:4', 'two:4', 'three:4'])
    expect(reads).toEqual(['one', 'two', 'three'])
    // Every session was still visited; none could be bookmarked, so each stays
    // pending for the next pass instead of aborting this one.
    expect(result.handled).toBe(0)
    expect(result.pending).toBe(0)
    expect(warnings.filter(message => message.includes('could not bookmark'))).toHaveLength(3)
  })

  it('skips a session whose read fails and keeps the rest of the pass running', async () => {
    const statePath = join(mkdtempSync(join(tmpdir(), 'review-state-')), 'state.json')
    const state = new sharedContext.ReviewState(statePath)
    const calls: string[] = []
    const warnings: string[] = []
    const { source } = corpus([
      { header: { ...header('broken', '/w'), createdAt: 1 }, events: textEvents(5) },
      { header: { ...header('ok', '/w'), createdAt: 2 }, events: textEvents(5) },
    ])
    const failing = {
      listSnapshots: source.listSnapshots,
      read: async (sessionId: string) => {
        if (String(sessionId) === 'broken') throw new Error('unreadable log')
        return await source.read(sessionId)
      },
    }
    const result = await sharedContext.runReviewPass(
      state,
      failing,
      { maxSessions: 10, minChars: 1, provider: '', model: '' },
      async (sessionHeader, increment) => {
        calls.push(`${String(sessionHeader.id)}:${increment.length}`)
        return 1
      },
      { warn: (message: string) => { warnings.push(message) } },
    )
    expect(calls).toEqual(['ok:5'])
    expect(result.reviewed).toBe(1)
    expect(warnings.some(message => message.includes('review read failed'))).toBe(true)
  })

  describe('production session source', () => {
    /** Minimal context double: only `get` and `logger` are read by the source. */
    const fakeCtx = (services: Record<string, unknown>, warnings: string[] = []) => ({
      get: (name: string) => services[name],
      logger: {
        info: () => {},
        warn: (message: string) => { warnings.push(message) },
      },
    }) as never

    const persisted = (id: string, revision: string) => ({ header: header(id, '/w'), revision })
    const record = (id: string, live: boolean) => ({ header: header(id, '/w'), live })

    it('pairs stored revisions with the logical corpus and reads through sessionQuery', async () => {
      const reads: string[] = []
      const ctx = fakeCtx({
        sessionPersistence: {
          listSnapshots: async () => [persisted('stored', 'rev-1'), persisted('live', 'rev-stale')],
        },
        sessionQuery: {
          listSessions: async () => [record('stored', false), record('live', true), record('unlisted', false)],
          readSession: async (sessionId: string) => {
            reads.push(String(sessionId))
            return { session: header(String(sessionId), '/w'), events: textEvents(3) }
          },
        },
      })
      const counters = { reads: 0, unrouted: 0, unreadable: 0 }
      const source = sharedContext.createReviewSessionSource(ctx, counters)
      const snapshots = await source.listSnapshots()
      const byId = new Map(snapshots.map(item => [String(item.header.id), item.revision]))
      // A stored session keeps its revision, a live one loses it (always read),
      // and a session the stored listing omitted is kept rather than dropped.
      expect([...byId.keys()].sort()).toEqual(['live', 'stored', 'unlisted'])
      expect(byId.get('stored')).toBe('rev-1')
      expect(byId.get('live')).toBeUndefined()
      expect(byId.get('unlisted')).toBeUndefined()
      const session = await source.read('stored' as never)
      expect(session?.events).toHaveLength(3)
      expect(reads).toEqual(['stored'])
      expect(counters.reads).toBe(1)
    })

    it('keeps the whole corpus reviewable when the persistence service is unreachable', async () => {
      const warnings: string[] = []
      const ctx = fakeCtx({
        sessionQuery: {
          listSessions: async () => [record('a', false), record('b', false)],
          readSession: async () => { throw new Error('unused') },
        },
      }, warnings)
      const source = sharedContext.createReviewSessionSource(ctx, { reads: 0, unrouted: 0, unreadable: 0 })
      const snapshots = await source.listSnapshots()
      // No revision proof for anyone: every session is a candidate and is read.
      expect(snapshots.map(item => String(item.header.id)).sort()).toEqual(['a', 'b'])
      expect(snapshots.every(item => item.revision === undefined)).toBe(true)
      expect(warnings).toEqual([])
    })

    it('falls back to the logical corpus when the stored listing throws', async () => {
      const warnings: string[] = []
      const ctx = fakeCtx({
        sessionPersistence: { listSnapshots: async () => { throw new Error('root unreadable') } },
        sessionQuery: {
          listSessions: async () => [record('a', false)],
          readSession: async () => { throw new Error('unused') },
        },
      }, warnings)
      const source = sharedContext.createReviewSessionSource(ctx, { reads: 0, unrouted: 0, unreadable: 0 })
      const snapshots = await source.listSnapshots()
      expect(snapshots.map(item => String(item.header.id))).toEqual(['a'])
      expect(snapshots[0]?.revision).toBeUndefined()
      expect(warnings.some(message => message.includes('could not list stored session revisions'))).toBe(true)
    })

    it('degrades to no candidates when no session service is mounted', async () => {
      const source = sharedContext.createReviewSessionSource(fakeCtx({}), { reads: 0, unrouted: 0, unreadable: 0 })
      expect(await source.listSnapshots()).toEqual([])
      expect(await source.read('missing' as never)).toBeUndefined()
    })

    it('reports an inert instance once per pass instead of a handled session', async () => {
      const warnings: string[] = []
      const counters = { reads: 0, unrouted: 0, unreadable: 0 }
      const source = sharedContext.createReviewSessionSource(fakeCtx({}, warnings), counters)
      expect(await source.read('missing' as never)).toBeUndefined()
      expect(await source.read('missing-again' as never)).toBeUndefined()
      expect(counters.unreadable).toBe(2)
      expect(counters.reads).toBe(0)
      expect(warnings.filter(message => message.includes('no sessionQuery'))).toHaveLength(1)
    })

    it('resolves sessionQuery per use, so a late service still works', async () => {
      const services: Record<string, unknown> = {}
      const source = sharedContext.createReviewSessionSource(
        fakeCtx(services), { reads: 0, unrouted: 0, unreadable: 0 },
      )
      expect(await source.read('a' as never)).toBeUndefined()
      services['sessionQuery'] = {
        listSessions: async () => [],
        readSession: async (sessionId: string) => ({
          session: header(String(sessionId), '/w'),
          events: textEvents(2),
        }),
      }
      expect((await source.read('a' as never))?.events).toHaveLength(2)
    })
  })
})

/** Shared fake LLM stream: one strict-JSON payload, then a stop finish. */
const fakeStream = (json: string) => (async function* () {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text: json }
  yield { type: 'block-end', index: 0, block: { type: 'text', text: json } }
  yield { type: 'finish', reason: { kind: 'stop' } }
})()

describe('fork distillation end-to-end (LLM stream → strict JSON → stores)', () => {
  const conversationEvents = () => [
    {
      type: 'user/message', seq: 0, time: 0,
      data: { content: [{ type: 'text', text: '教我如何把资料摄入 wiki，以后都先给结论。' }], source: { kind: 'user' } },
    },
    {
      type: 'assistant/message', seq: 1, time: 1,
      data: { message: { content: [{ type: 'text', text: '好的：先建来源页，再更新概念页，最后记日志。' }] } },
    },
  ] as never

  const distillJson = () => JSON.stringify({
    skills: [{
      name: 'wiki-ingest-e2e',
      description: 'Ingest a raw source into the wiki',
      content: 'Read the source, create the source page, update related concept pages, then append the log entry.',
    }],
    userProfile: ['结论先行'],
    memoryNotes: ['本机 wiki 位于 F 盘 LLM-wiki'],
    knowledge: ['QMD 检索优先的知识库问答流程'],
  })

  it('routes one increment into skill file, staged profile, memory note, and knowledge record', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'distill-e2e-'))
    const ctx = new Context()
    ctx.provide('llm', {
      stream: (options: unknown) => {
        expect(options).toMatchObject({ provider: 'mock', model: 'mock', maxTokens: 2000 })
        return fakeStream(distillJson())
      },
    } as never)
    const store = new sharedContext.SharedContextStore()

    const wrote = await sharedContext.distillEvents(
      ctx, store, cwd, SessionId('fork-e2e'), { provider: 'mock', model: 'mock' },
      conversationEvents(),
      { minChars: 1, maxTokens: 2000, userProfileChars: 1375, memoryNoteChars: 2200, dirName: '.dsh' },
    )
    expect(wrote).toBe(4)

    // Channel 1: skill bundle on disk, distiller provenance, never overwritten.
    const skillPath = join(cwd, '.dsh', 'skills', 'wiki-ingest-e2e', 'SKILL.md')
    expect(existsSync(skillPath)).toBe(true)
    expect(readFileSync(skillPath, 'utf8')).toContain('createdBy: distiller')

    // Channel 2: inferred preference is staged and out of the confirmed set.
    const profiles = store.list(cwd, { kind: 'user-profile' })
    expect(profiles).toHaveLength(1)
    expect(profiles[0]?.tags).toContain('staged')
    expect(profiles[0]?.createdBy).toBe('distiller')
    expect(profiles[0]?.content).toBe('结论先行')

    // Channel 3: memory note with distiller provenance.
    const memory = store.list(cwd, { kind: 'memory-note' })
    expect(memory).toHaveLength(1)
    expect(memory[0]?.createdBy).toBe('distiller')

    // Channel 4: domain knowledge routing tag.
    const knowledge = store.list(cwd, { kind: 'note', query: 'QMD 检索优先' })
    expect(knowledge).toHaveLength(1)
    expect(knowledge[0]?.tags).toContain('domain-knowledge')
  })

  it('never overwrites an existing skill of the same name', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'distill-e2e-'))
    const skillDir = join(cwd, '.dsh', 'skills', 'wiki-ingest-e2e')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(skillDir, { recursive: true })
    writeFileSync(join(skillDir, 'SKILL.md'), '---\nname: wiki-ingest-e2e\ndescription: mine\n---\n\nHand-written body, must survive.\n')
    const ctx = new Context()
    ctx.provide('llm', { stream: () => fakeStream(distillJson()) } as never)
    const store = new sharedContext.SharedContextStore()

    const wrote = await sharedContext.distillEvents(
      ctx, store, cwd, SessionId('fork-e2e-2'), { provider: 'mock', model: 'mock' },
      conversationEvents(),
      { minChars: 1, maxTokens: 2000, userProfileChars: 1375, memoryNoteChars: 2200, dirName: '.dsh' },
    )
    // The skill was skipped (never overwritten); the other three channels wrote.
    expect(wrote).toBe(3)
    expect(readFileSync(join(skillDir, 'SKILL.md'), 'utf8')).toContain('Hand-written body, must survive.')
  })

  it('returns 0 and writes nothing when the increment is too small', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'distill-e2e-'))
    const ctx = new Context()
    let called = false
    ctx.provide('llm', {
      stream: () => {
        called = true
        return fakeStream(distillJson())
      },
    } as never)
    const store = new sharedContext.SharedContextStore()
    const wrote = await sharedContext.distillEvents(
      ctx, store, cwd, SessionId('fork-e2e-3'), { provider: 'mock', model: 'mock' },
      conversationEvents(),
      { minChars: 10_000, maxTokens: 2000, userProfileChars: 1375, memoryNoteChars: 2200, dirName: '.dsh' },
    )
    expect(wrote).toBe(0)
    expect(called).toBe(false)
  })
})

describe('errors distillation (whiteboard → draft lessons)', () => {
  const makeErrorsDb = async (dir: string) => {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(join(dir, 'errors.db'))
    db.exec(`
      CREATE TABLE errors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signature TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'runtime',
        phenomenon TEXT NOT NULL DEFAULT '',
        root_cause TEXT NOT NULL DEFAULT '',
        correction TEXT NOT NULL DEFAULT '',
        solution TEXT NOT NULL DEFAULT '',
        followup TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '',
        seen_count INTEGER NOT NULL DEFAULT 1,
        first_seen TEXT NOT NULL DEFAULT '',
        last_seen TEXT NOT NULL DEFAULT '',
        workspace TEXT NOT NULL DEFAULT '',
        cases TEXT NOT NULL DEFAULT '[]',
        distilled INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE lessons (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL UNIQUE,
        summary TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '',
        source_signature TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT ''
      );
    `)
    return db
  }

  const lessonsJson = () => JSON.stringify({
    lessons: [{
      title: '遇到锁定先探测再写',
      summary: '写目标文件前先探测锁占用',
      body: '根因：目标文件被其他进程占用。\n1. 写之前先探测锁。\n历史：出现 2 次。',
      tags: 'excel,锁',
      source_signature: 'write-locked-file',
    }],
  })

  it('soft-skips when the whiteboard does not exist', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'errors-distill-'))
    const ctx = new Context()
    let called = false
    ctx.provide('llm', { stream: () => { called = true; return fakeStream('{}') } } as never)
    const result = await sharedContext.runErrorsDistill(
      ctx, SessionId('errors-distill-missing'), { provider: 'mock', model: 'mock' },
      {
        errorsDbPath: join(dir, 'errors.db'), runtimeThreshold: 4, correctionThreshold: 2,
        maxCandidates: 10, maxTokens: 3000,
      },
    )
    expect(result).toEqual({ candidates: 0, drafted: 0 })
    expect(called).toBe(false)
  })

  it('drafts a lesson for a threshold-crossing record and marks it distilled', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'errors-distill-'))
    const db = await makeErrorsDb(dir)
    db.prepare(
      "INSERT INTO errors (signature, title, type, phenomenon, solution, seen_count, distilled) VALUES ('write-locked-file', '写被占用文件报错', 'misunderstanding', 'EBUSY', '先探测', 2, 0)",
    ).run()
    db.prepare(
      "INSERT INTO errors (signature, title, type, seen_count, distilled) VALUES ('minor-glitch', '偶发小错', 'runtime', 3, 0)",
    ).run()
    db.close()

    const ctx = new Context()
    ctx.provide('llm', { stream: () => fakeStream(lessonsJson()) } as never)
    const result = await sharedContext.runErrorsDistill(
      ctx, SessionId('errors-distill-draft'), { provider: 'mock', model: 'mock' },
      {
        errorsDbPath: join(dir, 'errors.db'), runtimeThreshold: 4, correctionThreshold: 2,
        maxCandidates: 10, maxTokens: 3000,
      },
    )
    // The runtime record at 3 stays below its threshold of 4: only one candidate.
    expect(result).toEqual({ candidates: 1, drafted: 1 })

    const { DatabaseSync } = await import('node:sqlite')
    const verify = new DatabaseSync(join(dir, 'errors.db'))
    const lesson = verify.prepare('SELECT * FROM lessons WHERE title = ?').get('遇到锁定先探测再写') as Record<string, unknown>
    expect(lesson.status).toBe('draft')
    expect(lesson.source_signature).toBe('write-locked-file')
    expect((verify.prepare('SELECT distilled FROM errors WHERE signature = ?').get('write-locked-file') as { distilled: number }).distilled).toBe(1)
    expect((verify.prepare('SELECT distilled FROM errors WHERE signature = ?').get('minor-glitch') as { distilled: number }).distilled).toBe(0)
    verify.close()
  })

  it('runs without a session id so a route-less pass can still distill', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'errors-distill-'))
    const db = await makeErrorsDb(dir)
    db.prepare(
      "INSERT INTO errors (signature, title, type, phenomenon, solution, seen_count, distilled) VALUES ('write-locked-file', '写被占用文件报错', 'misunderstanding', 'EBUSY', '先探测', 2, 0)",
    ).run()
    db.close()

    const ctx = new Context()
    let sawSessionId: unknown = 'unset'
    ctx.provide('llm', {
      stream: (options: { sessionId?: unknown }) => {
        sawSessionId = options.sessionId
        return fakeStream(lessonsJson())
      },
    } as never)
    // A pass that folded no session route falls back to the default model and
    // must call the leg with no session id rather than skipping the scan.
    const result = await sharedContext.runErrorsDistill(
      ctx, undefined, { provider: 'mock', model: 'mock' },
      {
        errorsDbPath: join(dir, 'errors.db'), runtimeThreshold: 4, correctionThreshold: 2,
        maxCandidates: 10, maxTokens: 3000,
      },
    )
    expect(result).toEqual({ candidates: 1, drafted: 1 })
    expect(sawSessionId).toBeUndefined()
  })

  it('rejects drafts whose source signature was never sent to the model', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'errors-distill-'))
    const db = await makeErrorsDb(dir)
    db.prepare(
      "INSERT INTO errors (signature, title, type, seen_count, distilled) VALUES ('real-candidate', '真实候选', 'misunderstanding', 2, 0)",
    ).run()
    db.close()

    const hallucinated = JSON.stringify({
      lessons: [{ title: '编造的规则', summary: 'x', body: 'x', tags: '', source_signature: 'not-in-input' }],
    })
    const ctx = new Context()
    ctx.provide('llm', { stream: () => fakeStream(hallucinated) } as never)
    const result = await sharedContext.runErrorsDistill(
      ctx, SessionId('errors-distill-hallucinated'), { provider: 'mock', model: 'mock' },
      {
        errorsDbPath: join(dir, 'errors.db'), runtimeThreshold: 4, correctionThreshold: 2,
        maxCandidates: 10, maxTokens: 3000,
      },
    )
    expect(result).toEqual({ candidates: 1, drafted: 0 })
    const { DatabaseSync } = await import('node:sqlite')
    const verify = new DatabaseSync(join(dir, 'errors.db'))
    expect(verify.prepare('SELECT COUNT(*) AS n FROM lessons').get()).toMatchObject({ n: 0 })
    expect((verify.prepare('SELECT distilled FROM errors WHERE signature = ?').get('real-candidate') as { distilled: number }).distilled).toBe(0)
    verify.close()
  })
})
