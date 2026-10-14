/**
 * Shared workspace context across conversations.
 *
 * One SQLite database per workspace persists context records written by any
 * conversation in that workspace. Records carry a `kind` that separates the
 * Hermes-style memory roles: `user-profile` (who the user is — preferences,
 * habits, communication style) and `memory-note` (declarative environment /
 * project / tool facts) are injected as full-content volatile blocks under
 * character budgets, while the remaining kinds surface as cheap index
 * summaries fetched on demand. A conversation's own content is written two
 * ways — the model calls `context_write` for facts it decides to keep, and
 * (when enabled) the plugin auto-summarizes and distills the conversation
 * when its agent is disposed or every N turns.
 *
 * @module @deepseek-ai/dsh-shared-context
 */

import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type {} from '@deepseek-ai/dsh-goal'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { SharedContextStore } from './store.ts'
import type { SharedContextRecord } from './store.ts'
import { registerDistiller } from './distiller.ts'
import { registerReviewer } from './reviewer.ts'
import { extractConversationText, resolveAuxTarget, runAuxCompletion, textOf } from './aux-llm.ts'

export { SharedContextStore } from './store.ts'
export type { SharedContextRecord, WriteInput, ListOptions } from './store.ts'
export { parseDistillOutput, renderSkillFile, distillEvents } from './distiller.ts'
export type { DistillOutput, DistilledSkill } from './distiller.ts'
export { ReviewState, runReviewPass, registerReviewer, createReviewSessionSource } from './reviewer.ts'
export type {
  ReviewerOptions,
  ReviewPassCounters,
  ReviewSession,
  ReviewSessionSnapshot,
  ReviewSessionSource,
} from './reviewer.ts'
export { extractConversationText } from './aux-llm.ts'
export { runErrorsDistill } from './errors-distill.ts'
export type { ErrorsDistillOptions, ErrorsDistillResult } from './errors-distill.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'shared-context'

/** The tools and prompt registries are the only always-required host services. */
export const inject = ['tools', 'systemPrompt']

/** Record kinds the model may declare; free-form strings are still accepted at write time. */
const KINDS = ['note', 'decision', 'todo', 'fact', 'summary', 'user-profile', 'memory-note'] as const

/** Kind carrying the USER file's role: who the user is (preferences, habits, style). */
export const KIND_USER_PROFILE = 'user-profile'
/** Kind carrying the MEMORY file's role: declarative environment/project/tool facts. */
export const KIND_MEMORY_NOTE = 'memory-note'
/** Kinds injected as full-content volatile blocks rather than index summaries. */
const FULL_CONTENT_KINDS = [KIND_USER_PROFILE, KIND_MEMORY_NOTE] as const

/** Plugin configuration: injection budget, database placement, and auto-summary policy. */
export interface Config {
  /**
   * Maximum records auto-injected into each turn's runtime context (default 0 =
   * conversations are isolated; records are read back on demand via context_read).
   * A value > 0 injects the N most recent index summaries every turn.
   */
  maxInjectRecords?: number
  /** Maximum characters of each injected record's summary (default 320). */
  injectContentChars?: number
  /** SQLite file name under the workspace's context directory (default `shared-context.db`). */
  dbFileName?: string
  /** Directory name under the workspace root holding the database (default `.dsh`). */
  dirName?: string
  /** Auto-summarize each conversation into a record when its agent is disposed (default true). */
  autoSummarize?: boolean
  /** Auto-capture decisive moments (goal completion/block, user confirmation, stated preferences) as records (default true). */
  autoCapture?: boolean
  /** Provider override for auto-summarization; empty uses the session's routed model. */
  summaryProvider?: string
  /** Model override for auto-summarization; empty uses the session's routed model. */
  summaryModel?: string
  /** Maximum tokens for one auto-summarization call (default 600). */
  summaryMaxTokens?: number
  /** Minimum conversation text length to attempt auto-summarization (default 120). */
  minSummaryChars?: number
  /** Character budget for the injected USER profile block (default 1375, Hermes USER.md). */
  userProfileChars?: number
  /** Character budget for the injected MEMORY note block (default 2200, Hermes MEMORY.md). */
  memoryNoteChars?: number
  /** Inject the user-authored SOUL identity file into the stable system-prompt layer (default true). */
  soul?: boolean
  /** SOUL file name resolved at `<cwd>/<dirName>/` and the harness home (default `SOUL.md`). */
  soulFileName?: string
  /**
   * USER profile file name resolved at `<cwd>/<dirName>/` and the harness home
   * (default `USER.md`). The file is the durable, cross-workspace home of user
   * preferences, injected into the stable layer beside the per-workspace
   * `user-profile` records. Empty disables the file entirely.
   */
  userProfileFileName?: string
  /**
   * MEMORY file name resolved at `<cwd>/<dirName>/` and the harness home
   * (default `MEMORY.md`). The file is the durable, cross-workspace home of
   * environment facts and work-process lessons, injected into the stable layer
   * beside the per-workspace `memory-note` records. Empty disables the file.
   */
  memoryNoteFileName?: string
  /**
   * LESSONS file name resolved at `<cwd>/<dirName>/` and the harness home
   * (default `LESSONS.md`). The file is the auto-exported index of approved
   * error-log lessons (`errors.db` lessons table, maintained by errors.mjs),
   * injected into the stable layer so distilled rules are always visible at
   * conversation start instead of relying on the agent reading them. Empty
   * disables the file.
   */
  lessonsFileName?: string
  /** Harness home override for the global SOUL file; defaults to `$DSH_HOME` or `~/.dsh`. */
  dshHome?: string
  /** Optional stable platform hint (reserved for multi-platform deployments; empty disables). */
  platformHint?: string
  /** Optional stable environment hint (reserved for multi-environment deployments; empty disables). */
  environmentHint?: string
  /** Background conversation distillation into skills/profile/memory records (default true). */
  distill?: boolean
  /** Distill every N completed turns (default 10); the agent's disposal always distills. */
  distillEveryTurns?: number
  /** Distill the remaining conversation when the agent is disposed (default true). */
  distillOnDispose?: boolean
  /** Minimum new conversation text to attempt a distillation (default 400). */
  distillMinChars?: number
  /** Maximum tokens for one distillation call (default 2000). */
  distillMaxTokens?: number
  /** Provider override for distillation; empty uses the session's routed model. */
  distillProvider?: string
  /** Model override for distillation; empty uses the session's routed model. */
  distillModel?: string
  /** Time-based background review of persisted sessions (default true). */
  review?: boolean
  /** Wall-clock minutes between background review passes (default 360 = 6h). */
  reviewIntervalMinutes?: number
  /** Delay before the first startup catch-up pass, in milliseconds (default 5000). */
  reviewStartupDelayMs?: number
  /** Maximum sessions read and distilled per review pass, oldest review frontier first (default 50). */
  reviewMaxSessions?: number
  /** Provider override for background review; empty folds the session's own route. */
  reviewProvider?: string
  /** Model override for background review; empty folds the session's own route. */
  reviewModel?: string
  /** Scan the error whiteboard for draft lessons after each review pass (default true). */
  reviewErrorsDistill?: boolean
  /** Error whiteboard path (default `$DSH_ERRORS_DB` or `<dshHome>/errors.db`). */
  errorsDbPath?: string
  /** Maximum error candidates distilled per review pass (default 10). */
  reviewErrorsDistillMaxCandidates?: number
  /** Maximum output tokens of one error-distillation call (default 3000). */
  reviewErrorsDistillMaxTokens?: number
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  maxInjectRecords: z.number().step(1).min(0).default(0),
  injectContentChars: z.number().step(1).min(40).default(320),
  dbFileName: z.string().default('shared-context.db'),
  dirName: z.string().default('.dsh'),
  autoSummarize: z.boolean().default(true),
  autoCapture: z.boolean().default(true),
  summaryProvider: z.string().default(''),
  summaryModel: z.string().default(''),
  summaryMaxTokens: z.number().step(1).min(100).default(600),
  minSummaryChars: z.number().step(1).min(40).default(120),
  userProfileChars: z.number().step(1).min(200).default(1375),
  memoryNoteChars: z.number().step(1).min(200).default(2200),
  soul: z.boolean().default(true),
  soulFileName: z.string().default('SOUL.md'),
  userProfileFileName: z.string().default('USER.md'),
  memoryNoteFileName: z.string().default('MEMORY.md'),
  lessonsFileName: z.string().default('LESSONS.md'),
  dshHome: z.string().default(''),
  platformHint: z.string().default(''),
  environmentHint: z.string().default(''),
  distill: z.boolean().default(true),
  distillEveryTurns: z.number().step(1).min(1).default(10),
  distillOnDispose: z.boolean().default(true),
  distillMinChars: z.number().step(1).min(40).default(400),
  distillMaxTokens: z.number().step(1).min(200).default(2000),
  distillProvider: z.string().default(''),
  distillModel: z.string().default(''),
  review: z.boolean().default(true),
  reviewIntervalMinutes: z.number().step(1).min(5).default(360),
  reviewStartupDelayMs: z.number().step(1).min(100).default(5000),
  reviewMaxSessions: z.number().step(1).min(1).default(50),
  reviewProvider: z.string().default(''),
  reviewModel: z.string().default(''),
  reviewErrorsDistill: z.boolean().default(true),
  errorsDbPath: z.string().default(''),
  reviewErrorsDistillMaxCandidates: z.number().step(1).min(1).default(10),
  reviewErrorsDistillMaxTokens: z.number().step(1).min(500).default(3000),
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
  readonly userProfileChars: number
  readonly memoryNoteChars: number
  readonly soul: boolean
  readonly soulFileName: string
  readonly userProfileFileName: string
  readonly memoryNoteFileName: string
  readonly lessonsFileName: string
  readonly dshHome: string
  readonly platformHint: string
  readonly environmentHint: string
  readonly distill: boolean
  readonly distillEveryTurns: number
  readonly distillOnDispose: boolean
  readonly distillMinChars: number
  readonly distillMaxTokens: number
  readonly distillProvider: string
  readonly distillModel: string
  readonly review: boolean
  readonly reviewIntervalMinutes: number
  readonly reviewStartupDelayMs: number
  readonly reviewMaxSessions: number
  readonly reviewProvider: string
  readonly reviewModel: string
  readonly reviewErrorsDistill: boolean
  readonly errorsDbPath: string
  readonly reviewErrorsDistillMaxCandidates: number
  readonly reviewErrorsDistillMaxTokens: number
}

function boundedInt(name: string, value: number, minimum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new TypeError(`shared-context: ${name} must be a safe integer >= ${minimum}`)
  }
  return value
}

/**
 * Validate one identity file name: a bare name, or an explicit empty string that
 * disables that file. Paths are refused so a misconfiguration cannot read an
 * arbitrary file into the prompt.
 * @param name - the config field name, for the error message.
 * @param value - the configured file name.
 * @returns the trimmed file name (possibly empty, meaning "disabled").
 */
function identityFileName(name: string, value: string): string {
  const trimmed = value.trim()
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    throw new TypeError(`shared-context: ${name} must be a bare file name`)
  }
  return trimmed
}

function resolveConfig(config: Config): ResolvedConfig {
  const maxInjectRecords = boundedInt('maxInjectRecords', config.maxInjectRecords ?? 0, 0)
  const injectContentChars = boundedInt('injectContentChars', config.injectContentChars ?? 320, 40)
  const summaryMaxTokens = boundedInt('summaryMaxTokens', config.summaryMaxTokens ?? 600, 100)
  const minSummaryChars = boundedInt('minSummaryChars', config.minSummaryChars ?? 120, 40)
  const dbFileName = (config.dbFileName ?? 'shared-context.db').trim()
  const dirName = (config.dirName ?? '.dsh').trim()
  if (dbFileName === '' || dirName === '') {
    throw new TypeError('shared-context: dbFileName and dirName must be non-empty')
  }
  const soulFileName = identityFileName('soulFileName', config.soulFileName ?? 'SOUL.md')
  const userProfileFileName = identityFileName('userProfileFileName', config.userProfileFileName ?? 'USER.md')
  const memoryNoteFileName = identityFileName('memoryNoteFileName', config.memoryNoteFileName ?? 'MEMORY.md')
  const lessonsFileName = identityFileName('lessonsFileName', config.lessonsFileName ?? 'LESSONS.md')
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
    userProfileChars: boundedInt('userProfileChars', config.userProfileChars ?? 1375, 200),
    memoryNoteChars: boundedInt('memoryNoteChars', config.memoryNoteChars ?? 2200, 200),
    soul: config.soul ?? true,
    soulFileName,
    userProfileFileName,
    memoryNoteFileName,
    lessonsFileName,
    dshHome: (config.dshHome ?? '').trim(),
    platformHint: (config.platformHint ?? '').trim(),
    environmentHint: (config.environmentHint ?? '').trim(),
    distill: config.distill ?? true,
    distillEveryTurns: boundedInt('distillEveryTurns', config.distillEveryTurns ?? 10, 1),
    distillOnDispose: config.distillOnDispose ?? true,
    distillMinChars: boundedInt('distillMinChars', config.distillMinChars ?? 400, 40),
    distillMaxTokens: boundedInt('distillMaxTokens', config.distillMaxTokens ?? 2000, 200),
    distillProvider: (config.distillProvider ?? '').trim(),
    distillModel: (config.distillModel ?? '').trim(),
    review: config.review ?? true,
    reviewIntervalMinutes: boundedInt('reviewIntervalMinutes', config.reviewIntervalMinutes ?? 360, 5),
    reviewStartupDelayMs: boundedInt('reviewStartupDelayMs', config.reviewStartupDelayMs ?? 5000, 100),
    reviewMaxSessions: boundedInt('reviewMaxSessions', config.reviewMaxSessions ?? 50, 1),
    reviewProvider: (config.reviewProvider ?? '').trim(),
    reviewModel: (config.reviewModel ?? '').trim(),
    reviewErrorsDistill: config.reviewErrorsDistill ?? true,
    errorsDbPath: (config.errorsDbPath ?? '').trim(),
    reviewErrorsDistillMaxCandidates: boundedInt('reviewErrorsDistillMaxCandidates', config.reviewErrorsDistillMaxCandidates ?? 10, 1),
    reviewErrorsDistillMaxTokens: boundedInt('reviewErrorsDistillMaxTokens', config.reviewErrorsDistillMaxTokens ?? 3000, 500),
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

// ── volatile memory blocks (USER profile + MEMORY notes) ─────────────────────

/**
 * Frozen per-session snapshot of the full-content memory blocks. Writes land
 * in the store immediately, but the injected USER/MEMORY blocks are computed
 * once per session and reused verbatim — Hermes's frozen-snapshot rule keeps
 * mid-session memory writes from churning every later prompt, and the next
 * session picks up the fresh state.
 */
interface FrozenMemoryBlocks {
  readonly user: string
  readonly memory: string
}

/** Render one full-content block, oldest first, clipped to the character budget. */
function renderMemoryBlock(
  heading: string,
  records: readonly SharedContextRecord[],
  budget: number,
): string {
  if (records.length === 0) return ''
  const lines: string[] = []
  let used = 0
  let clipped = false
  for (const record of records) {
    const line = `- ${record.content} (record: ${record.id})`
    if (used + line.length > budget) {
      clipped = true
      break
    }
    lines.push(line)
    used += line.length
  }
  if (lines.length === 0) return ''
  const suffix = clipped ? `\n- …(超出 ${budget} 字符预算的条目被截断；请合并或删除旧条目)` : ''
  return `${heading}\n${lines.join('\n')}${suffix}`
}

function computeFrozenBlocks(
  store: SharedContextStore,
  cwd: string,
  config: ResolvedConfig,
): FrozenMemoryBlocks {
  const confirmed = store.list(cwd, {
    kind: KIND_USER_PROFILE,
    oldestFirst: true,
    limit: 200,
  }).filter(record => !record.tags.includes('staged'))
  const user = renderMemoryBlock(
    '## 用户档案（USER：用户是谁——偏好 / 习惯 / 沟通风格，事实陈述）',
    confirmed,
    config.userProfileChars,
  )
  const stagedCount = store.list(cwd, { kind: KIND_USER_PROFILE, limit: 200 })
    .filter(record => record.tags.includes('staged')).length
  const stagedNote = stagedCount > 0
    ? `\n另有 ${stagedCount} 条推断的待确认偏好（用 context_read query "staged" 查看；用户确认后用 context_write 去掉 staged 标签转正）。`
    : ''
  const memory = renderMemoryBlock(
    '## 环境笔记（MEMORY：环境事实 / 项目约定 / 工具怪癖，写事实不写祈使句）',
    store.list(cwd, { kind: KIND_MEMORY_NOTE, oldestFirst: true, limit: 200 }),
    config.memoryNoteChars,
  )
  return { user: user + stagedNote, memory }
}

/** Render the auto-injected runtime-context snapshot: frozen memory blocks plus the live index. */
function renderInjected(
  store: SharedContextStore,
  session: Session | undefined,
  config: ResolvedConfig,
  frozen: Map<string, FrozenMemoryBlocks>,
): string {
  if (session === undefined) return ''
  const cwd = session.header.cwd
  if (cwd === undefined || cwd.trim() === '') return ''
  const sessionKey = String(session.id)
  let blocks = frozen.get(sessionKey)
  if (blocks === undefined) {
    blocks = computeFrozenBlocks(store, cwd, config)
    frozen.set(sessionKey, blocks)
  }
  const records = config.maxInjectRecords > 0
    ? store.list(cwd, {
      limit: config.maxInjectRecords,
      excludeKinds: [...FULL_CONTENT_KINDS],
    })
    : []
  const parts: string[] = []
  if (blocks.user !== '') parts.push(blocks.user)
  if (blocks.memory !== '') parts.push(blocks.memory)
  if (records.length > 0) {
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
    parts.push(
      'Shared workspace context persists across conversations in this workspace. '
      + `The ${records.length} most recent index record${plural} (newest first):\n\n${body}`,
    )
  }
  if (parts.length === 0) return ''
  const trailer = config.maxInjectRecords > 0
    ? 'These are index summaries only (except the USER/MEMORY blocks, which are full content). '
      + 'Call context_read with a record_id to fetch the full '
      + 'content of any record that looks relevant, and context_write to persist new decisions, '
      + 'facts, or follow-ups that later conversations should inherit.'
    : 'Conversations in this workspace are isolated: shared-context records are NOT auto-injected '
      + '(the USER/MEMORY blocks above, when present, are full content). Call context_read to fetch '
      + 'records on demand, and context_write to persist new decisions, facts, or follow-ups that '
      + 'later conversations should inherit.'
  return parts.join('\n\n') + '\n\n' + trailer
}

// ── identity files: SOUL / USER / MEMORY (user-authored, stable layer) ───────

interface SoulCacheEntry {
  readonly mtimeMs: number
  readonly text: string
}

/** mtime-keyed file cache: byte-stable within a session unless the user edits the file. */
const soulCache = new Map<string, SoulCacheEntry>()

function readSoulFile(path: string): string {
  let mtimeMs: number
  try {
    mtimeMs = statSync(path).mtimeMs
  } catch {
    soulCache.delete(path)
    return ''
  }
  const cached = soulCache.get(path)
  if (cached !== undefined && cached.mtimeMs === mtimeMs) return cached.text
  let text = ''
  try {
    text = readFileSync(path, 'utf8').trim()
  } catch {
    text = ''
  }
  soulCache.set(path, { mtimeMs, text })
  return text
}

/** The harness home these identity files resolve against. */
function identityHome(config: ResolvedConfig): string {
  return config.dshHome !== '' ? resolve(config.dshHome) : resolveDshHome()
}

/**
 * Render one identity file as a stable-layer section body: the project file
 * (`<cwd>/<dirName>/<fileName>`) and the global file (`<dshHome>/<fileName>`)
 * both contribute, project first, and an absent or empty pair renders nothing.
 * @param session - the assembling agent's session (for `cwd`), when any.
 * @param config - resolved plugin policy.
 * @param fileName - the bare identity file name, e.g. `USER.md`.
 * @param heading - the Chinese section heading the model reads.
 * @returns the section text, or an empty string when no file contributes.
 */
function renderIdentityFile(
  session: Session | undefined,
  config: ResolvedConfig,
  fileName: string,
  heading: string,
): string {
  const parts: string[] = []
  const cwd = session?.header.cwd
  if (cwd !== undefined && cwd.trim() !== '') {
    const project = readSoulFile(join(resolve(cwd), config.dirName, fileName))
    if (project !== '') parts.push(project)
  }
  const global = readSoulFile(join(identityHome(config), fileName))
  if (global !== '') parts.push(global)
  if (parts.length === 0) return ''
  return `${heading}\n\n${parts.join('\n\n')}`
}

/**
 * Render the SOUL identity section: the user-authored "who I am" for the agent.
 * SOUL answers "who am I" (the user defines the agent) — the opposite direction
 * of the USER profile file, which records who the user is.
 */
function renderSoul(session: Session | undefined, config: ResolvedConfig): string {
  return renderIdentityFile(
    session, config, config.soulFileName,
    '用户自定义的身份与行为准则（SOUL，stable 层；修改对应 SOUL.md 文件即可调整）：',
  )
}

/** Render the USER profile file: durable, cross-workspace preferences of the user. */
function renderUserProfileFile(session: Session | undefined, config: ResolvedConfig): string {
  return renderIdentityFile(
    session, config, config.userProfileFileName,
    '用户档案（USER.md，stable 层；跨工作区通用的用户偏好，来自后台复盘提炼 + 人工确认）：',
  )
}

/** Render the MEMORY file: durable environment facts and work-process lessons. */
function renderMemoryFile(session: Session | undefined, config: ResolvedConfig): string {
  return renderIdentityFile(
    session, config, config.memoryNoteFileName,
    '环境与工作记忆（MEMORY.md，stable 层；跨工作区通用的环境事实 / 工具怪癖 / 踩过的坑）：',
  )
}

/**
 * Render the LESSONS file: the auto-exported index of approved error-log
 * lessons. Distilled "do this up front" rules must be visible at conversation
 * start; relying on the agent to read the lessons table was proven unreliable.
 */
function renderLessonsFile(session: Session | undefined, config: ResolvedConfig): string {
  return renderIdentityFile(
    session, config, config.lessonsFileName,
    '全局教训（LESSONS.md，stable 层；错题库蒸馏出的事前规则索引，开局必读，命中场景再用 errors.mjs lessons get 读全文）：',
  )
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

/** Summarize one disposed agent's conversation and persist it as a `summary` record. */
async function summarizeAndStore(ctx: Context, store: SharedContextStore, agent: Agent, config: ResolvedConfig): Promise<void> {
  const cwd = agent.session.header.cwd
  if (cwd === undefined || cwd.trim() === '') return
  if (agent.session.header.origin === 'subagent' || (agent.session.header.delegationDepth ?? 0) > 0) return
  const conversation = extractConversationText(agent.session)
  if (conversation.length < config.minSummaryChars) return
  const target = resolveAuxTarget(agent, config.summaryProvider, config.summaryModel)
  if (target === undefined) return

  const text = await runAuxCompletion(
    ctx, agent.session.id, target, `${SUMMARY_INSTRUCTION}\n\nCONVERSATION:\n${conversation}`, config.summaryMaxTokens,
  )
  if (text === undefined) return
  const { title, summary, content } = parseSummary(text)
  store.write(cwd, {
    sessionId: String(agent.session.id),
    kind: 'summary',
    title,
    summary,
    content,
    tags: ['auto-summary'],
    createdBy: 'auto',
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

/**
 * Explicit-preference markers: the user is stating a durable preference or
 * habit about how the agent should work. Deliberately conservative — inferred
 * preferences belong to the distiller's staged channel instead.
 */
const PREFERENCE_MARKERS = new RegExp([
  '以后都|以后就|记住我|请记住|我喜欢|我不喜欢|我讨厌|我希望你|先给结论|结论先行',
  "\\bfrom now on\\b|\\balways\\b|\\bnever\\b|\\bi prefer\\b|\\bi like\\b|\\bi don't like\\b|\\bi hate\\b",
].join('|'), 'i')

/** Whether a short user message explicitly states a durable preference (USER-profile material). */
export function isPreferenceStatement(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '' || trimmed.length > 300) return false
  if (/[?？]/.test(trimmed) || /吗$/.test(trimmed)) return false
  return PREFERENCE_MARKERS.test(trimmed)
}

/** Register the three model-facing tools, the injection context, auto-capture, and auto-summary. */
export function apply(ctx: Context, config: Config): void {
  const resolved = resolveConfig(config)
  const store = new SharedContextStore(resolved.dbFileName, resolved.dirName)
  const frozen = new Map<string, FrozenMemoryBlocks>()

  ctx.systemPrompt.section({
    name: 'shared-context:policy',
    order: 115,
    text: 'Persist cross-conversation workspace context with context_write; read it with '
      + 'context_read; remove stale records with context_delete. '
      + (resolved.maxInjectRecords > 0
        ? 'The workspace\'s most recent index summaries are injected automatically, and the '
          + 'USER/MEMORY blocks are full content.\n'
        : 'Conversations in this workspace are isolated by default: records are NOT auto-injected; '
          + 'fetch them with context_read when needed. Only the USER/MEMORY blocks are full content.\n')
      + 'Record with context_write: the user\'s explicit preferences, corrections, and constraints; '
      + 'decisions and their rationale; cross-cutting facts or conventions later conversations need; '
      + 'follow-ups and open questions; any moment the user confirms or approves a proposal.\n'
      + 'Do NOT record: intermediate process or tool output, code already visible in files, transient '
      + 'debugging state, or anything duplicating an existing record.\n'
      + 'Kind: decision for a choice, fact for a discovery/convention, todo for a follow-up, '
      + 'user-profile for who the user is (preferences/habits/communication style — only what the '
      + 'user explicitly stated; inferred preferences stay staged until the user confirms), '
      + 'memory-note for declarative environment/project/tool facts (facts, never imperatives or '
      + 'processes — reusable procedures belong to skills, not memory), summary for session logs, '
      + 'note otherwise.\n'
      + `Budgets: user-profile ${resolved.userProfileChars} chars, memory-note `
      + `${resolved.memoryNoteChars} chars of injected content. When a write reports the kind is over `
      + 'budget, merge in the same pass: update overlapping records in place (context_write with '
      + 'record_id), delete stale ones (context_delete), then add the new entry.',
  })

  // SOUL identity (user-authored), the USER/MEMORY files, and the reserved
  // platform/environment hints join the stable layer, before tool guidance
  // (orders 100–199). The files are the cross-workspace home of memory;
  // `user-profile`/`memory-note` records stay the per-workspace store.
  if (resolved.soul) {
    ctx.systemPrompt.section({
      name: 'shared-context:soul',
      order: 50,
      text: assemble => renderSoul(assemble.agent?.session, resolved),
    })
  }
  if (resolved.userProfileFileName !== '') {
    ctx.systemPrompt.section({
      name: 'shared-context:user-file',
      order: 51,
      text: assemble => renderUserProfileFile(assemble.agent?.session, resolved),
    })
  }
  if (resolved.memoryNoteFileName !== '') {
    ctx.systemPrompt.section({
      name: 'shared-context:memory-file',
      order: 52,
      text: assemble => renderMemoryFile(assemble.agent?.session, resolved),
    })
  }
  if (resolved.lessonsFileName !== '') {
    ctx.systemPrompt.section({
      name: 'shared-context:lessons-file',
      order: 53,
      text: assemble => renderLessonsFile(assemble.agent?.session, resolved),
    })
  }
  if (resolved.platformHint !== '' || resolved.environmentHint !== '') {
    const hint = [
      resolved.platformHint !== '' ? `Platform: ${resolved.platformHint}` : '',
      resolved.environmentHint !== '' ? `Environment: ${resolved.environmentHint}` : '',
    ].filter(line => line !== '').join('\n')
    ctx.systemPrompt.section({ name: 'shared-context:platform-hint', order: 45, text: hint })
  }

  ctx.systemPrompt.context({
    name: 'shared-context',
    order: 120,
    text: assemble => renderInjected(store, assemble.agent?.session, resolved, frozen),
  })

  ctx.on('agent/disposed', ({ agent }) => {
    frozen.delete(String(agent.session.id))
  })

  ctx.tools.register(defineTool({
    name: 'context_write',
    description:
      'Persist one shared context record for the current workspace, scoped to the session working '
      + 'directory and visible to every future conversation in that workspace. Records are stored in '
      + 'a per-workspace SQLite database and read back on demand via context_read. Kinds '
      + 'user-profile and memory-note are injected as full content under a character budget — when '
      + 'the result reports over_budget, merge overlapping records and delete stale ones instead of '
      + 'appending.',
    parameters: {
      content: {
        type: 'string',
        required: true,
        description: 'The full record body: a decision, fact, conclusion, or follow-up to carry forward.',
      },
      summary: {
        type: 'string',
        description: 'Optional one-line index summary; defaults to the content head.',
      },
      title: { type: 'string', description: 'Optional short heading for the record.' },
      kind: {
        type: 'string',
        enum: [...KINDS],
        description: 'Record kind (default note). user-profile = who the user is (explicit statements '
          + 'only); memory-note = declarative environment/project/tool facts.',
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
          over_budget: { type: 'boolean' },
          kind_chars: { type: 'number' },
          budget: { type: 'number' },
        },
      },
      render: (_args, value) => {
        const head = value.created
          ? `Saved shared context record ${value.record_id} ([${value.kind}]${value.title === '' ? '' : ` ${value.title}`}).`
          : `Updated shared context record ${value.record_id} ([${value.kind}]${value.title === '' ? '' : ` ${value.title}`}).`
        const budget = value.over_budget === true
          ? ` Kind "${value.kind}" is over its ${String(value.budget)}-character budget `
            + `(${String(value.kind_chars)} chars): merge overlapping records with context_write `
            + '(record_id) and delete stale ones with context_delete in this same pass.'
          : ''
        return [{ type: 'text', text: head + budget }]
      },
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      const cwd = requireCwd(agent)
      const kind = args.kind ?? 'note'
      const summary = args.summary !== undefined && args.summary.trim() !== ''
        ? args.summary.trim()
        : args.content.slice(0, 160)
      const { record, created } = store.write(cwd, {
        ...(args.record_id === undefined ? {} : { id: args.record_id }),
        sessionId: String(agent.session.id),
        kind,
        title: args.title ?? '',
        summary,
        content: args.content,
        tags: args.tags ?? [],
        createdBy: 'agent',
      })
      const budget = kind === KIND_USER_PROFILE
        ? resolved.userProfileChars
        : kind === KIND_MEMORY_NOTE ? resolved.memoryNoteChars : undefined
      if (budget === undefined) {
        return { record_id: record.id, created, kind: record.kind, title: record.title }
      }
      const kindChars = store.kindChars(cwd, [kind])
      return {
        record_id: record.id,
        created,
        kind: record.kind,
        title: record.title,
        over_budget: kindChars > budget,
        kind_chars: kindChars,
        budget,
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
          createdBy: 'auto',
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
          createdBy: 'auto',
        })
      }
    })

    ctx.on('session/event', (session, event) => {
      if (event.type !== 'user/message') return
      if (event.data.source.kind !== 'user') return
      const text = textOf(event.data.content)
      const cwd = session.header.cwd
      if (cwd === undefined || cwd.trim() === '') return
      const sessionId = String(session.id)

      // An explicit user confirmation is a decisive moment worth a faithful record.
      if (isConfirmation(text)) {
        store.write(cwd, {
          sessionId,
          kind: 'decision',
          title: '用户拍板',
          summary: text.slice(0, 160),
          content: `用户确认：${text}`,
          tags: ['auto', 'user-confirmed'],
          createdBy: 'auto',
        })
        return
      }

      // An explicit preference statement goes straight into the USER profile
      // (createdBy user = high confidence; inferred preferences stay staged).
      if (!isPreferenceStatement(text)) return
      if (store.kindChars(cwd, [KIND_USER_PROFILE]) + text.length > resolved.userProfileChars) {
        store.evictToBudget(cwd, KIND_USER_PROFILE, resolved.userProfileChars - text.length)
      }
      if (store.kindChars(cwd, [KIND_USER_PROFILE]) + text.length > resolved.userProfileChars) {
        ctx.logger.warn('shared-context: user-profile budget exhausted by confirmed entries; preference not auto-captured')
        return
      }
      store.write(cwd, {
        sessionId,
        kind: KIND_USER_PROFILE,
        title: '用户偏好',
        summary: text.slice(0, 160),
        content: `用户明确表达：${text.trim()}`,
        tags: ['auto', 'user-preference'],
        createdBy: 'user',
      })
    })
  }

  ctx.inject(['llm'], (llmCtx) => {
    if (resolved.autoSummarize) {
      llmCtx.on('agent/disposed', ({ agent }) => {
        void summarizeAndStore(llmCtx, store, agent, resolved).catch((error: unknown) => {
          ctx.logger.warn(`shared-context: auto-summary failed for agent "${String(agent.session.id)}": ${String(error)}`)
        })
      })
    }
    if (resolved.distill) {
      registerDistiller(llmCtx, store, {
        everyTurns: resolved.distillEveryTurns,
        onDispose: resolved.distillOnDispose,
        minChars: resolved.distillMinChars,
        maxTokens: resolved.distillMaxTokens,
        provider: resolved.distillProvider,
        model: resolved.distillModel,
        userProfileChars: resolved.userProfileChars,
        memoryNoteChars: resolved.memoryNoteChars,
        dirName: resolved.dirName,
      })
    }
    if (resolved.review) {
      registerReviewer(llmCtx, store, {
        enabled: true,
        intervalMinutes: resolved.reviewIntervalMinutes,
        startupDelayMs: resolved.reviewStartupDelayMs,
        maxSessions: resolved.reviewMaxSessions,
        minChars: resolved.distillMinChars,
        maxTokens: resolved.distillMaxTokens,
        provider: resolved.reviewProvider,
        model: resolved.reviewModel,
        userProfileChars: resolved.userProfileChars,
        memoryNoteChars: resolved.memoryNoteChars,
        dirName: resolved.dirName,
        statePath: join(
          resolved.dshHome !== '' ? resolve(resolved.dshHome) : resolveDshHome(),
          'review-state.json',
        ),
        errorsDistill: resolved.reviewErrorsDistill,
        errorsDbPath: resolved.errorsDbPath !== ''
          ? resolved.errorsDbPath
          : (process.env.DSH_ERRORS_DB ?? join(
            resolved.dshHome !== '' ? resolve(resolved.dshHome) : resolveDshHome(),
            'errors.db',
          )),
        errorsDistillMaxCandidates: resolved.reviewErrorsDistillMaxCandidates,
        errorsDistillMaxTokens: resolved.reviewErrorsDistillMaxTokens,
      })
    }
  })
}
