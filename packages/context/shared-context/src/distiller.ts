/**
 * Background conversation distiller: the self-improvement loop's review leg.
 *
 * Every N completed turns (and once more at agent disposal) the distiller
 * feeds the conversation-so-far increment to a single auxiliary LLM call with
 * a Hermes-style "be active, but record nothing one-off" prompt, parses the
 * strict JSON result, and routes each channel to its store:
 *
 * - `skills`      → `<cwd>/<dirName>/skills/<name>/SKILL.md` (createdBy distiller; never overwrites)
 * - `userProfile` → `user-profile` records tagged `staged` (inferred preferences
 *                   stay out of the injected profile until the user confirms)
 * - `memoryNotes` → `memory-note` records (declarative facts only)
 * - `knowledge`   → `note` records tagged `domain-knowledge`, routed at the
 *                   knowledge-base boundary by the next conversation
 *
 * Subagent sessions are never distilled (recursion immunity), and every write
 * carries `createdBy: 'distiller'` provenance so lifecycle tooling can tell
 * background output apart from user-stated and agent-written records.
 *
 * @module @deepseek-ai/dsh-shared-context/distiller
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { isSkillName } from '@deepseek-ai/dsh-skill'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type { SharedContextStore } from './store.ts'
import { extractConversationTextFromEvents, resolveAuxTarget, runAuxCompletion } from './aux-llm.ts'

/** Distiller runtime policy resolved from plugin config. */
export interface DistillerOptions {
  /** Distill every N completed turns. */
  readonly everyTurns: number
  /** Distill the remaining conversation when the agent is disposed. */
  readonly onDispose: boolean
  /** Minimum new conversation text to attempt a distillation. */
  readonly minChars: number
  /** Maximum tokens for one distillation call. */
  readonly maxTokens: number
  /** Provider override; empty uses the session's routed model. */
  readonly provider: string
  /** Model override; empty uses the session's routed model. */
  readonly model: string
  /** USER profile character budget (distiller contributions must fit). */
  readonly userProfileChars: number
  /** MEMORY note character budget. */
  readonly memoryNoteChars: number
  /** Directory name under the workspace root holding memory data. */
  readonly dirName: string
}

/** One distilled skill candidate. */
export interface DistilledSkill {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly content: string
}

/** Strict-JSON distillation result; every channel is optional. */
export interface DistillOutput {
  readonly skills: DistilledSkill[]
  readonly userProfile: string[]
  readonly memoryNotes: string[]
  readonly knowledge: string[]
}

const DISTILL_INSTRUCTION = [
  'You are reviewing a coding-assistant conversation to distill durable knowledge for future conversations in the same workspace.',
  'Be ACTIVE: extract genuinely reusable knowledge. But record NOTHING when the conversation only contains one-off task mechanics.',
  'Output STRICT JSON (no markdown fences, no prose) with this shape:',
  '{',
  '  "skills": [{ "name": "kebab-case", "description": "one-line when-to-use", "whenToUse": "optional", "content": "markdown procedure" }],',
  '  "userProfile": ["observed durable user preference or habit, stated as a fact"],',
  '  "memoryNotes": ["declarative environment/project/tool fact worth remembering"],',
  '  "knowledge": ["domain knowledge that belongs in an external knowledge base"]',
  '}',
  'Rules:',
  '- skills: class-level reusable procedures only ("how to do this KIND of task"); never one-session-one-task narrow checklists; kebab-case names without PR numbers, error strings, or codenames.',
  '- userProfile: only preferences/habits the user explicitly stated or repeatedly showed; they will be staged for user confirmation, so never invent them.',
  '- memoryNotes: facts only — never imperatives, never processes (those belong to skills), never one-time failures or already-fixed errors.',
  '- knowledge: domain concepts and reference material, not project state.',
  '- Omit empty arrays. Do not restate what was merely done; record what future conversations must know.',
].join('\n')

/**
 * Parse the distiller's strict-JSON output, tolerating a surrounding markdown
 * fence. Invalid entries are dropped individually; a wholly unparseable
 * result yields four empty channels.
 */
export function parseDistillOutput(text: string): DistillOutput {
  const empty: DistillOutput = { skills: [], userProfile: [], memoryNotes: [], knowledge: [] }
  let trimmed = text.trim()
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed)
  if (fence?.[1] !== undefined) trimmed = fence[1]
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed.slice(start, end + 1))
  } catch {
    return empty
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return empty
  const record = parsed as Record<string, unknown>
  return {
    skills: parseSkills(record['skills']),
    userProfile: parseStringArray(record['userProfile']),
    memoryNotes: parseStringArray(record['memoryNotes']),
    knowledge: parseStringArray(record['knowledge']),
  }
}

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map(entry => entry.trim())
    .filter(entry => entry !== '' && entry.length <= 2000)
}

function parseSkills(value: unknown): DistilledSkill[] {
  if (!Array.isArray(value)) return []
  const skills: DistilledSkill[] = []
  for (const entry of value as readonly unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue
    const candidate = entry as Record<string, unknown>
    const name = candidate['name']
    const description = candidate['description']
    const content = candidate['content']
    const whenToUse = candidate['whenToUse']
    if (typeof name !== 'string' || !isSkillName(name)) continue
    if (typeof description !== 'string' || description.trim() === '') continue
    if (typeof content !== 'string' || content.trim().length < 40) continue
    skills.push({
      name,
      description: description.trim(),
      ...typeof whenToUse === 'string' && whenToUse.trim() !== '' ? { whenToUse: whenToUse.trim() } : {},
      content: content.trim(),
    })
  }
  return skills
}

/** Serialize one distilled skill as a discoverable SKILL.md bundle file. */
export function renderSkillFile(skill: DistilledSkill): string {
  const frontmatter = [
    '---',
    `name: ${skill.name}`,
    `description: ${JSON.stringify(skill.description)}`,
    ...skill.whenToUse !== undefined ? [`whenToUse: ${JSON.stringify(skill.whenToUse)}`] : [],
    'metadata:',
    '  createdBy: distiller',
    `  createdAt: ${JSON.stringify(new Date().toISOString())}`,
    '---',
    '',
  ].join('\n')
  return `${frontmatter}${skill.content}\n`
}

/** Per-session incremental distillation progress. */
interface SessionDistillState {
  /** Conversation events already submitted to the distiller. */
  eventCount: number
  /** Completed turns since the last distillation. */
  turnsSince: number
  /** Serializes overlapping distill runs for one session. */
  running: boolean
}

/** Whether the session belongs to a subagent (distillation must not recurse). */
function isSubagentSession(session: Session): boolean {
  return session.header.origin === 'subagent' || (session.header.delegationDepth ?? 0) > 0
}

/** Register the turn counter, periodic distiller, and disposal distiller. */
export function registerDistiller(ctx: Context, store: SharedContextStore, options: DistillerOptions): void {
  const states = new Map<string, SessionDistillState>()

  const distill = (agent: Agent, state: SessionDistillState): void => {
    if (state.running) return
    state.running = true
    void runDistillation(ctx, store, agent, state, options)
      .catch((error: unknown) => {
        ctx.logger.warn(`shared-context: distillation failed for agent "${String(agent.session.id)}": ${String(error)}`)
      })
      .finally(() => {
        state.running = false
      })
  }

  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/end') return
    if (isSubagentSession(session)) return
    const key = String(session.id)
    const state = states.get(key) ?? { eventCount: 0, turnsSince: 0, running: false }
    states.set(key, state)
    state.turnsSince += 1
    if (state.turnsSince < options.everyTurns) return
    const agent = findAgent(ctx, session)
    if (agent === undefined) return
    distill(agent, state)
  })

  if (options.onDispose) {
    ctx.on('agent/disposed', ({ agent }) => {
      if (isSubagentSession(agent.session)) return
      const key = String(agent.session.id)
      const state = states.get(key) ?? { eventCount: 0, turnsSince: 0, running: false }
      states.delete(key)
      distill(agent, state)
    })
  }
}

/** Resolve the live agent for a session through the agents registry, when present. */
function findAgent(ctx: Context, session: Session): Agent | undefined {
  try {
    return ctx.agents.get(session.id)
  } catch {
    // The agents service is optional for this plugin; without it periodic
    // distillation is skipped and disposal distillation still runs.
    return undefined
  }
}

async function runDistillation(
  ctx: Context,
  store: SharedContextStore,
  agent: Agent,
  state: SessionDistillState,
  options: DistillerOptions,
): Promise<void> {
  const cwd = agent.session.header.cwd
  if (cwd === undefined || cwd.trim() === '') return
  const events = agent.session.events
  const from = Math.min(state.eventCount, events.length)
  state.eventCount = events.length
  state.turnsSince = 0
  const target = resolveAuxTarget(agent, options.provider, options.model)
  if (target === undefined) return
  await distillEvents(ctx, store, cwd, agent.session.id, target, events.slice(from), options)
}

/**
 * Core distillation step shared by the turn-based distiller and the
 * time-based background reviewer: extract the incremental text, run one
 * auxiliary LLM call, parse the strict JSON, and route each channel to its
 * store. Returns the number of records/skills written (0 when the slice was
 * too small, the call failed, or nothing was worth keeping).
 */
export async function distillEvents(
  ctx: Context,
  store: SharedContextStore,
  cwd: string,
  sessionId: SessionId,
  target: { provider: string; model: string },
  events: readonly SessionEvent[],
  options: Pick<DistillerOptions, 'minChars' | 'maxTokens' | 'userProfileChars' | 'memoryNoteChars' | 'dirName'>,
): Promise<number> {
  const incremental = extractConversationTextFromEvents(events)
  if (incremental.length < options.minChars) return 0
  const text = await runAuxCompletion(
    ctx, sessionId, target, `${DISTILL_INSTRUCTION}\n\nCONVERSATION:\n${incremental}`, options.maxTokens,
  )
  if (text === undefined) return 0
  const output = parseDistillOutput(text)
  const sessionKey = String(sessionId)
  let wrote = 0
  wrote += writeSkills(cwd, options.dirName, output.skills, ctx)
  wrote += writeRecords(store, cwd, sessionKey, 'user-profile', output.userProfile,
    ['auto', 'distiller', 'staged'], options.userProfileChars)
  wrote += writeRecords(store, cwd, sessionKey, 'memory-note', output.memoryNotes,
    ['auto', 'distiller'], options.memoryNoteChars)
  wrote += writeRecords(store, cwd, sessionKey, 'note', output.knowledge,
    ['auto', 'distiller', 'domain-knowledge'], Number.POSITIVE_INFINITY)
  if (wrote > 0) {
    ctx.logger.info(`shared-context: distilled ${wrote} record(s)/skill(s) from session "${sessionKey}"`)
  }
  return wrote
}

/** Write distilled skills as new bundle files; existing skills are never overwritten here. */
function writeSkills(cwd: string, dirName: string, skills: readonly DistilledSkill[], ctx: Context): number {
  let wrote = 0
  for (const skill of skills) {
    const directory = join(resolve(cwd), dirName, 'skills', skill.name)
    const path = join(directory, 'SKILL.md')
    if (existsSync(path)) continue
    try {
      mkdirSync(directory, { recursive: true })
      writeFileSync(path, renderSkillFile(skill), 'utf8')
      wrote += 1
    } catch (error) {
      ctx.logger.warn(`shared-context: failed to write distilled skill "${skill.name}": ${String(error)}`)
    }
  }
  return wrote
}

/** Write distilled record entries, skipping duplicates already in the store. */
function writeRecords(
  store: SharedContextStore,
  cwd: string,
  sessionId: string,
  kind: string,
  entries: readonly string[],
  tags: readonly string[],
  budget: number,
): number {
  let wrote = 0
  for (const entry of entries) {
    const duplicates = store.list(cwd, { kind, query: entry.slice(0, 40), limit: 3 })
    if (duplicates.some(record => record.content.includes(entry.slice(0, 60)))) continue
    if (Number.isFinite(budget)
      && store.kindChars(cwd, [kind]) + entry.length > budget
      && store.evictToBudget(cwd, kind, budget - entry.length) === 0
      && store.kindChars(cwd, [kind]) + entry.length > budget) {
      break
    }
    store.write(cwd, {
      sessionId,
      kind,
      title: '',
      summary: entry.slice(0, 160),
      content: entry,
      tags: [...tags],
      createdBy: 'distiller',
    })
    wrote += 1
  }
  return wrote
}
