/**
 * Shared workspace context across conversations.
 *
 * One SQLite database per workspace persists context records written by any
 * conversation in that workspace. Each record separates an index summary from
 * the full content: the runtime-context contribution injects only indexes, and
 * `context_read` fetches full content on demand. A conversation's own content
 * is written two ways — the model calls `context_write` for facts it decides to
 * keep, and (when enabled) the plugin auto-summarizes the conversation when its
 * agent is disposed.
 *
 * @module @deepseek-ai/dsh-shared-context
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-goal'
import { BlockAssembler, createUserMessage, HarnessError } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { SharedContextStore } from './store.ts'
import type { SharedContextRecord } from './store.ts'

export { SharedContextStore } from './store.ts'
export type { SharedContextRecord, WriteInput, ListOptions } from './store.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'shared-context'

/** The tools and prompt registries are the only always-required host services. */
export const inject = ['tools', 'systemPrompt']

/** Record kinds the model may declare; free-form strings are still accepted at write time. */
const KINDS = ['note', 'decision', 'todo', 'fact', 'summary'] as const

/** Plugin configuration: injection budget, database placement, and auto-summary policy. */
export interface Config {
  /** Maximum records auto-injected into each turn's runtime context (default 20). */
  maxInjectRecords?: number
  /** Maximum characters of each injected record's summary (default 320). */
  injectContentChars?: number
  /** SQLite file name under the workspace's context directory (default `shared-context.db`). */
  dbFileName?: string
  /** Directory name under the workspace root holding the database (default `.dsh`). */
  dirName?: string
  /** Auto-summarize each conversation into a record when its agent is disposed (default true). */
  autoSummarize?: boolean
  /** Auto-capture decisive moments (goal completion/block, user confirmation) as records (default true). */
  autoCapture?: boolean
  /** Provider override for auto-summarization; empty uses the session's routed model. */
  summaryProvider?: string
  /** Model override for auto-summarization; empty uses the session's routed model. */
  summaryModel?: string
  /** Maximum tokens for one auto-summarization call (default 600). */
  summaryMaxTokens?: number
  /** Minimum conversation text length to attempt auto-summarization (default 120). */
  minSummaryChars?: number
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  maxInjectRecords: z.number().step(1).min(1).default(20),
  injectContentChars: z.number().step(1).min(40).default(320),
  dbFileName: z.string().default('shared-context.db'),
  dirName: z.string().default('.dsh'),
  autoSummarize: z.boolean().default(true),
  autoCapture: z.boolean().default(true),
  summaryProvider: z.string().default(''),
  summaryModel: z.string().default(''),
  summaryMaxTokens: z.number().step(1).min(100).default(600),
  minSummaryChars: z.number().step(1).min(40).default(120),
})

/** Fully materialized plugin policy. */
interface ResolvedConfig {
  readonly maxInjectRecords: number
  readonly injectContentChars: number
  readonly dbFileName: string
  readonly dirName: string
  readonly autoSummarize: boolean
  readonly autoCapture: boolean
  readonly summaryProvider: string
  readonly summaryModel: string
  readonly summaryMaxTokens: number
  readonly minSummaryChars: number
}

function resolveConfig(config: Config): ResolvedConfig {
  const maxInjectRecords = config.maxInjectRecords ?? 20
  const injectContentChars = config.injectContentChars ?? 320
  if (!Number.isSafeInteger(maxInjectRecords) || maxInjectRecords < 1) {
    throw new TypeError('shared-context: maxInjectRecords must be a positive safe integer')
  }
  if (!Number.isSafeInteger(injectContentChars) || injectContentChars < 40) {
    throw new TypeError('shared-context: injectContentChars must be a safe integer >= 40')
  }
  const summaryMaxTokens = config.summaryMaxTokens ?? 600
  if (!Number.isSafeInteger(summaryMaxTokens) || summaryMaxTokens < 100) {
    throw new TypeError('shared-context: summaryMaxTokens must be a safe integer >= 100')
  }
  const minSummaryChars = config.minSummaryChars ?? 120
  if (!Number.isSafeInteger(minSummaryChars) || minSummaryChars < 40) {
    throw new TypeError('shared-context: minSummaryChars must be a safe integer >= 40')
  }
  const dbFileName = (config.dbFileName ?? 'shared-context.db').trim()
  const dirName = (config.dirName ?? '.dsh').trim()
  if (dbFileName === '' || dirName === '') {
    throw new TypeError('shared-context: dbFileName and dirName must be non-empty')
  }
  return {
    maxInjectRecords,
    injectContentChars,
    dbFileName,
    dirName,
    autoSummarize: config.autoSummarize ?? true,
    autoCapture: config.autoCapture ?? true,
    summaryProvider: (config.summaryProvider ?? '').trim(),
    summaryModel: (config.summaryModel ?? '').trim(),
    summaryMaxTokens,
    minSummaryChars,
  }
}

/** Resolve the calling agent, failing structured when a tool runs outside one. */
function requireAgent(exec: ToolRunContext): Agent {
  const agent = exec.agent
  if (agent === undefined) {
    throw new HarnessError(
      'shared-context tools require a calling agent',
      'SHARED_CONTEXT_AGENT_REQUIRED',
    )
  }
  return agent
}

/** Resolve the agent's workspace directory, failing structured when absent. */
function requireCwd(agent: Agent): string {
  const cwd = agent.session.header.cwd
  if (cwd === undefined || cwd.trim() === '') {
    throw new HarnessError(
      'the calling session has no working directory to scope shared context to',
      'SHARED_CONTEXT_NO_CWD',
    )
  }
  return cwd
}

/** Render the auto-injected runtime-context snapshot: indexes only, no full content. */
function renderInjected(store: SharedContextStore, session: Session | undefined, config: ResolvedConfig): string {
  if (session === undefined) return ''
  const cwd = session.header.cwd
  if (cwd === undefined || cwd.trim() === '') return ''
  const records = store.list(cwd, { limit: config.maxInjectRecords })
  if (records.length === 0) return ''
  const body = records.map((record) => {
    const summary = record.summary.trim() !== '' ? record.summary : record.content
    const clipped = summary.length > config.injectContentChars
      ? `${summary.slice(0, config.injectContentChars)}…`
      : summary
    const tags = record.tags.length > 0 ? ` [#${record.tags.join(', ')}]` : ''
    const title = record.title.trim() === '' ? '' : ` ${record.title}`
    return `- [${record.kind}]${title}${tags} (${record.id}): ${clipped}`
  }).join('\n')
  const plural = records.length === 1 ? '' : 's'
  return 'Shared workspace context persists across conversations in this workspace. '
    + `The ${records.length} most recent index record${plural} (newest first):\n\n${body}\n\n`
    + 'These are index summaries only. Call context_read with a record_id to fetch the full '
    + 'content of any record that looks relevant, and context_write to persist new decisions, '
    + 'facts, or follow-ups that later conversations should inherit.'
}

/** One record as returned by the read tool (index view; content included only on demand). */
interface ReadRecord {
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly summary: string
  readonly content: string
  readonly tags: string[]
  readonly session_id: string
  readonly created_at: number
  readonly updated_at: number
}

function toReadRecord(record: SharedContextRecord, withContent: boolean): ReadRecord {
  return {
    id: record.id,
    kind: record.kind,
    title: record.title,
    summary: record.summary,
    content: withContent ? record.content : '',
    tags: [...record.tags],
    session_id: record.sessionId,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  }
}

function renderReadText(records: readonly ReadRecord[]): string {
  return records.map((record, index) => {
    const tags = record.tags.length > 0 ? ` [#${record.tags.join(', ')}]` : ''
    const title = record.title.trim() === '' ? '' : ` ${record.title}`
    const summary = record.summary.trim() !== '' ? record.summary : record.content
    const body = record.content !== ''
      ? `${record.content}\n(record_id: ${record.id})`
      : `Index: ${summary}\n(record_id: ${record.id} — call context_read with this id for full content)`
    return `${index + 1}. [${record.kind}]${title}${tags}\n${body}`
  }).join('\n\n')
}

// ── auto-summarization ───────────────────────────────────────────────────────

const SUMMARY_INSTRUCTION = [
  'You are summarizing a coding-assistant conversation so a later conversation in the same workspace can pick up where it left off.',
  'Output EXACTLY three labeled lines, nothing else:',
  'TITLE: <short title for this conversation>',
  'SUMMARY: <one-line index summary, at most ~20 words>',
  'CONTENT: <condensed full summary: the user\'s goal, what was done, key decisions and their rationale, and any open follow-ups>',
].join('\n')

/** Parse the three-line summary format, falling back to the raw text on any miss. */
export function parseSummary(text: string): { title: string; summary: string; content: string } {
  const title = /^\s*TITLE:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? ''
  const summary = /^\s*SUMMARY:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? ''
  const contentMatch = /^\s*CONTENT:\s*([\s\S]+)$/m.exec(text)
  const content = contentMatch?.[1]?.trim() ?? text.trim()
  return {
    title,
    summary: summary || title || 'conversation summary',
    content: content || text.trim(),
  }
}

/** Concatenate the text blocks of one message. */
function textOf(content: readonly ContentBlock[]): string {
  return content
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('')
}

/** Build a plain-text transcript of one session's human and assistant turns. */
export function extractConversationText(session: Session): string {
  const lines: string[] = []
  for (const event of session.events) {
    if (event.type === 'user/message') {
      if (event.data.source.kind !== 'user') continue
      const text = textOf(event.data.content)
      if (text.trim() !== '') lines.push(`User: ${text}`)
    } else if (event.type === 'assistant/message') {
      const text = textOf(event.data.message.content)
      if (text.trim() !== '') lines.push(`Assistant: ${text}`)
    }
  }
  return lines.join('\n\n')
}

/** Resolve a provider/model target for the auxiliary summary call, or undefined. */
function resolveSummaryTarget(agent: Agent, config: ResolvedConfig): { provider: string; model: string } | undefined {
  if (config.summaryProvider !== '' && config.summaryModel !== '') {
    return { provider: config.summaryProvider, model: config.summaryModel }
  }
  const routed = agent.session.requestHeader()?.config
  if (routed !== undefined && routed.provider.length > 0 && routed.model.length > 0) {
    return { provider: routed.provider, model: routed.model }
  }
  if (agent.options.provider !== undefined && agent.options.provider.length > 0
    && agent.options.model !== undefined && agent.options.model.length > 0) {
    return { provider: agent.options.provider, model: agent.options.model }
  }
  return undefined
}

/** Summarize one disposed agent's conversation and persist it as a `summary` record. */
async function summarizeAndStore(ctx: Context, store: SharedContextStore, agent: Agent, config: ResolvedConfig): Promise<void> {
  const cwd = agent.session.header.cwd
  if (cwd === undefined || cwd.trim() === '') return
  if (agent.session.header.origin === 'subagent' || (agent.session.header.delegationDepth ?? 0) > 0) return
  const conversation = extractConversationText(agent.session)
  if (conversation.length < config.minSummaryChars) return
  const target = resolveSummaryTarget(agent, config)
  if (target === undefined) return

  const messages = [createUserMessage({
    content: [{ type: 'text', text: `${SUMMARY_INSTRUCTION}\n\nCONVERSATION:\n${conversation}` }],
    source: { kind: 'plugin', plugin: 'shared-context' },
  })]
  const options: GenerateOptions = {
    provider: target.provider,
    model: target.model,
    messages,
    maxTokens: config.summaryMaxTokens,
    sessionId: agent.session.id,
  }
  const assembler = new BlockAssembler()
  for await (const chunk of ctx.llm.stream(options)) assembler.push(chunk)
  const finishKind = assembler.finish.kind
  if (finishKind === 'error' || finishKind === 'aborted' || finishKind === 'max-tokens') return
  const text = assembler.blocks()
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('\n')
  if (text.trim() === '') return
  const { title, summary, content } = parseSummary(text)
  store.write(cwd, {
    sessionId: String(agent.session.id),
    kind: 'summary',
    title,
    summary,
    content,
    tags: ['auto-summary'],
  })
}

// ── auto-capture of decisive moments ─────────────────────────────────────────

/** Conservative confirmation phrases that signal the user has settled a decision. */
const CONFIRM_PHRASES = [
  '就这样', '就按这个', '按这个来', '就这么办', '用这个方案', '就这个方案', '采纳', '确认了', '确定这么做',
  'confirmed', 'approved', 'agreed', 'looks good', 'lgtm', 'go ahead', 'ship it', 'sounds good', 'that works',
] as const

/** Negation, question, or over-length markers that disqualify a message as a confirmation. */
const CONFIRM_DISQUALIFIERS = /不同意|不确定|不采纳|不采用|别|不要|不用|[?？]|吗$|怎么|如何/

/** Whether a short user message reads as an explicit confirmation of a proposal. */
export function isConfirmation(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '' || trimmed.length > 200) return false
  if (CONFIRM_DISQUALIFIERS.test(trimmed)) return false
  const lower = trimmed.toLowerCase()
  return CONFIRM_PHRASES.some(phrase => lower.includes(phrase))
}

/** Register the three model-facing tools, the injection context, auto-capture, and auto-summary. */
export function apply(ctx: Context, config: Config): void {
  const resolved = resolveConfig(config)
  const store = new SharedContextStore(resolved.dbFileName, resolved.dirName)

  ctx.systemPrompt.section({
    name: 'shared-context:policy',
    order: 115,
    text: 'Persist cross-conversation workspace context with context_write; read it with '
      + 'context_read; remove stale records with context_delete. The workspace\'s most recent '
      + 'index summaries are injected automatically.\n'
      + 'Record with context_write: the user\'s explicit preferences, corrections, and constraints; '
      + 'decisions and their rationale; cross-cutting facts or conventions later conversations need; '
      + 'follow-ups and open questions; any moment the user confirms or approves a proposal.\n'
      + 'Do NOT record: intermediate process or tool output, code already visible in files, transient '
      + 'debugging state, or anything duplicating an existing record.\n'
      + 'Kind: decision for a choice, fact for a discovery/convention, todo for a follow-up, note otherwise.',
  })

  ctx.systemPrompt.context({
    name: 'shared-context',
    order: 120,
    text: assemble => renderInjected(store, assemble.agent?.session, resolved),
  })

  ctx.tools.register(defineTool({
    name: 'context_write',
    description:
      'Persist one shared context record for the current workspace, scoped to the session working '
      + 'directory and visible to every future conversation in that workspace. Records are stored in '
      + 'a per-workspace SQLite database; the index summary is auto-injected into new turns.',
    parameters: {
      content: {
        type: 'string',
        required: true,
        description: 'The full record body: a decision, fact, conclusion, or follow-up to carry forward.',
      },
      summary: {
        type: 'string',
        description: 'Optional one-line index summary (auto-injected); defaults to the content head.',
      },
      title: { type: 'string', description: 'Optional short heading for the record.' },
      kind: {
        type: 'string',
        enum: [...KINDS],
        description: 'Record kind (default note).',
      },
      tags: { type: 'array', items: { type: 'string' }, description: 'Optional tag strings.' },
      record_id: {
        type: 'string',
        description: 'Update an existing record in place instead of creating a new one.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          record_id: { type: 'string', required: true },
          created: { type: 'boolean', required: true },
          kind: { type: 'string', required: true },
          title: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.created
          ? `Saved shared context record ${value.record_id} ([${value.kind}]${value.title === '' ? '' : ` ${value.title}`}).`
          : `Updated shared context record ${value.record_id} ([${value.kind}]${value.title === '' ? '' : ` ${value.title}`}).`,
      }],
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      const cwd = requireCwd(agent)
      const summary = args.summary !== undefined && args.summary.trim() !== ''
        ? args.summary.trim()
        : args.content.slice(0, 160)
      const { record, created } = store.write(cwd, {
        ...(args.record_id === undefined ? {} : { id: args.record_id }),
        sessionId: String(agent.session.id),
        kind: args.kind ?? 'note',
        title: args.title ?? '',
        summary,
        content: args.content,
        tags: args.tags ?? [],
      })
      return {
        record_id: record.id,
        created,
        kind: record.kind,
        title: record.title,
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'context_read',
    description:
      'Read shared context records for the current workspace, newest first. By default returns only '
      + 'index summaries; pass record_id or with_content to fetch full content. Call this to retrieve '
      + 'full text or more records than the runtime context already injected.',
    parameters: {
      limit: { type: 'number', description: 'Maximum records to return (default 20).' },
      kind: { type: 'string', enum: [...KINDS], description: 'Only records of this kind.' },
      query: { type: 'string', description: 'Case-insensitive substring match over title, summary, and content.' },
      record_id: { type: 'string', description: 'Return exactly this one record with full content.' },
      with_content: { type: 'boolean', description: 'Include full content for every returned record.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          count: { type: 'integer', required: true },
          records: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                kind: { type: 'string', required: true },
                title: { type: 'string', required: true },
                summary: { type: 'string', required: true },
                content: { type: 'string', required: true },
                tags: { type: 'array', items: { type: 'string' }, required: true },
                session_id: { type: 'string', required: true },
                created_at: { type: 'number', required: true },
                updated_at: { type: 'number', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => value.count === 0
        ? [{ type: 'text', text: 'No shared context records in this workspace.' }]
        : [{
          type: 'text',
          text: `Shared context records (${value.count}, newest first):\n\n${renderReadText(value.records)}`,
        }],
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      const cwd = requireCwd(agent)
      if (args.record_id !== undefined && args.record_id !== '') {
        const record = store.get(cwd, args.record_id)
        return {
          count: record === undefined ? 0 : 1,
          records: record === undefined ? [] : [toReadRecord(record, true)],
        }
      }
      const records = store.list(cwd, {
        ...(args.limit === undefined ? {} : { limit: args.limit }),
        ...(args.kind === undefined ? {} : { kind: args.kind }),
        ...(args.query === undefined ? {} : { query: args.query }),
      })
      const withContent = args.with_content === true
      return {
        count: records.length,
        records: records.map(record => toReadRecord(record, withContent)),
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'context_delete',
    description:
      'Delete one shared context record from the current workspace by its record id (returned by '
      + 'context_write or context_read).',
    parameters: {
      record_id: { type: 'string', required: true, description: 'Record id to delete.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          removed: { type: 'boolean', required: true },
          record_id: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.removed
          ? `Deleted shared context record ${value.record_id}.`
          : `No shared context record ${value.record_id} to delete.`,
      }],
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      const cwd = requireCwd(agent)
      const removed = store.remove(cwd, args.record_id)
      return { removed, record_id: args.record_id }
    },
  }))

  if (resolved.autoCapture) {
    // Goal milestones are the cleanest decisive signal: the objective is the content.
    ctx.on('goal/changed', ({ agent, change }) => {
      if (change.operation !== 'complete' && change.operation !== 'block') return
      const goal = change.goal
      if (goal === undefined) return
      const cwd = agent.session.header.cwd
      if (cwd === undefined || cwd.trim() === '') return
      const sessionId = String(agent.session.id)
      if (change.operation === 'complete') {
        store.write(cwd, {
          sessionId,
          kind: 'decision',
          title: '目标达成',
          summary: goal.objective,
          content: `目标已达成：${goal.objective}`,
          tags: ['auto', 'goal-complete'],
        })
      } else {
        const reason = goal.blockedReason?.message ?? '未说明原因'
        store.write(cwd, {
          sessionId,
          kind: 'note',
          title: '目标受阻',
          summary: goal.objective,
          content: `目标受阻：${goal.objective}\n原因：${reason}`,
          tags: ['auto', 'goal-blocked'],
        })
      }
    })

    // An explicit user confirmation is a decisive moment worth a faithful record.
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'user/message') return
      if (event.data.source.kind !== 'user') return
      const text = textOf(event.data.content)
      if (!isConfirmation(text)) return
      const cwd = session.header.cwd
      if (cwd === undefined || cwd.trim() === '') return
      store.write(cwd, {
        sessionId: String(session.id),
        kind: 'decision',
        title: '用户拍板',
        summary: text.slice(0, 160),
        content: `用户确认：${text}`,
        tags: ['auto', 'user-confirmed'],
      })
    })
  }

  if (resolved.autoSummarize) {
    ctx.inject(['llm'], (llmCtx) => {
      ctx.on('agent/disposed', ({ agent }) => {
        void summarizeAndStore(llmCtx, store, agent, resolved).catch((error: unknown) => {
          ctx.logger.warn(`shared-context: auto-summary failed for agent "${String(agent.session.id)}": ${String(error)}`)
        })
      })
    })
  }
}
