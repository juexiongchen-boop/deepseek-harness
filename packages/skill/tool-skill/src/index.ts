/**
 * Durable session skill catalog and model-facing `skill` loader tool.
 *
 * @module @deepseek-ai/dsh-tool-skill
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import {
  escapeText,
  isModelInvocable,
  isSkillName,
  isUserInvocable,
  renderSkillContent,
  SkillUsageStore,
  skillUsageKey,
  type SkillInvocationSource,
  type SkillSummary,
} from '@deepseek-ai/dsh-skill'

export const name = 'tool-skill'
export const inject = ['agents', 'tools', 'skills']

const DEFAULT_CATALOG_DESCRIPTION_MAX_LENGTH = 500
/**
 * Durable provider and item records for one published session skill catalog. The catalog is a
 * `catalog`-form context, so it records the entries it published beside the
 * model-facing prose: a consumer presenting the list must not re-parse the
 * `<available_skills>` block, whose framing exists for the model.
 */
export interface SkillCatalogSource {
  readonly kind: 'skill-catalog'
  readonly form: 'catalog'
  /** Marks a replacement catalog rather than this session's first publication. */
  readonly update?: true
  /** Exactly the entries this message published, in catalog order. */
  readonly entries: readonly { readonly name: string; readonly description: string }[]
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'skill-catalog': SkillCatalogSource
  }
}

/** Durable entry list mirroring the rendered catalog lines, for non-model consumers. */
function catalogSourceEntries(
  skills: SkillSummary[],
  descriptionMaxLength: number,
): SkillCatalogSource['entries'] {
  return skills.map(skill => ({
    name: skill.name,
    description: catalogDescription(skill.description, descriptionMaxLength),
  }))
}

/** Model-facing skill catalog configuration. */
export interface Config {
  /** Maximum normalized description length rendered in the session catalog; minimum 3. */
  catalogDescriptionMaxLength?: number
  /** Harness home override for user-scope skill writes and the usage store; defaults to `$DSH_HOME` or `~/.dsh`. */
  dshHome?: string
  /** Record skill loads/writes into the shared usage store that feeds the curator (default true). */
  usageTracking?: boolean
}

/** Validate and default the model-facing skill catalog configuration. */
export const Config: z<Config> = z.object({
  catalogDescriptionMaxLength: z.number().default(DEFAULT_CATALOG_DESCRIPTION_MAX_LENGTH),
  dshHome: z.string().default(''),
  usageTracking: z.boolean().default(true),
})

/**
 * Register the model-facing skill loader and its visibility-matched
 * durable session catalog. The catalog is emitted only when the calling agent
 * resolves this plugin's exact tool registration; a restriction or scoped
 * same-name shadow therefore removes both the schema and its call guidance.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const catalogDescriptionMaxLength = config.catalogDescriptionMaxLength ?? DEFAULT_CATALOG_DESCRIPTION_MAX_LENGTH
  assertPositiveInteger('catalogDescriptionMaxLength', catalogDescriptionMaxLength, 3)
  const usage = config.usageTracking === false
    ? undefined
    : new SkillUsageStore(join(
      config.dshHome !== undefined && config.dshHome.trim() !== '' ? resolve(config.dshHome) : resolveDshHome(),
      'skills-usage.json',
    ))
  const userSkillRoot = join(
    config.dshHome !== undefined && config.dshHome.trim() !== '' ? resolve(config.dshHome) : resolveDshHome(),
    'skills',
  )

  const skillTool = defineTool({
    name: 'skill',
    description: 'Load the full instructions for an available skill. Call this with the exact skill name from the session skill catalog before acting on a task that names or clearly matches that skill. Prefer loading over guessing: when a task plausibly matches a skill, load it first.',
    parameters: {
      name: { type: 'string', required: true, description: 'The exact skill name from the available skills list.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          provider: { type: 'string', required: true },
          resourceBase: {
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  kind: { type: 'string', required: true, const: 'directory' },
                  path: { type: 'string', required: true },
                },
              },
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  kind: { type: 'string', required: true, const: 'url' },
                  url: { type: 'string', required: true },
                },
              },
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  kind: { type: 'string', required: true, const: 'opaque' },
                  description: { type: 'string', required: true },
                },
              },
            ],
          },
          content: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderSkillContent(value) }],
    },
    async execute(args, exec) {
      if (!isSkillName(args.name)) {
        throw new Error(`invalid skill name "${args.name}"`)
      }
      // The agent is its own scope key, so the lookup resolves the layered
      // registry exactly as this agent's composition sees it.
      const lookup = { cwd: exec.agent?.session.header.cwd, signal: exec.signal, scope: exec.agent }
      const summary = (await ctx.skills.list(lookup)).find(skill => skill.name === args.name)
      if (!summary) {
        throw new Error(`skill "${args.name}" is unknown or no longer available`)
      }
      if (!isModelInvocable(summary)) {
        throw new Error(`skill "${args.name}" is not available for model invocation`)
      }
      const skill = await ctx.skills.get(args.name, lookup)
      if (!skill) {
        throw new Error(`skill "${args.name}" is unknown or no longer available`)
      }
      if (!isModelInvocable(skill)) {
        throw new Error(`skill "${args.name}" is not available for model invocation`)
      }
      usage?.recordActivity(skillUsageKey(skill.source, skill.name))
      return {
        name: skill.name,
        provider: skill.provider,
        ...skill.resourceBase !== undefined ? {
          resourceBase: { ...skill.resourceBase },
        } : {},
        content: skill.content,
      }
    },
    presentCall(args) {
      return { card: 'generic', title: `Load skill ${args.name}`, kind: 'read', rawInput: args.name }
    },
  })
  ctx.tools.register(skillTool)

  // ── Skill write loop (Hermes-style self-improvement, front leg) ──────────
  //
  // The catalog used to be read-only: learned procedures had nowhere to land.
  // skill_create / skill_update write directory-bundle skills the filesystem
  // provider's watcher then republishes into later catalogs. Project scope is
  // the default; user scope writes under the harness home and is the
  // deployment's call to gate (e.g. a tools/pre-execute permission layer).

  ctx.tools.register(defineTool({
    name: 'skill_create',
    description:
      'Create a new reusable skill as a directory bundle (<root>/<name>/SKILL.md). Use when a '
      + 'conversation taught you a class-level procedure worth keeping ("how to do this KIND of '
      + 'task") — never one-off task checklists. Names are kebab-case without PR numbers, error '
      + 'strings, or codenames. Project scope (default) writes <projectRoot>/.dsh/skills; user '
      + 'scope writes the harness home and is visible across workspaces. The skill joins the '
      + 'catalog automatically (filesystem watcher). Fails when the skill already exists — use '
      + 'skill_update instead.',
    parameters: {
      name: { type: 'string', required: true, description: 'Kebab-case skill name.' },
      description: { type: 'string', required: true, description: 'One-line routing description shown in the catalog.' },
      content: { type: 'string', required: true, description: 'Markdown instruction body.' },
      whenToUse: { type: 'string', description: 'Optional extra routing guidance.' },
      scope: { type: 'string', enum: ['project', 'user'], description: 'Write scope (default project).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          path: { type: 'string', required: true },
          scope: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Created skill "${value.name}" at ${value.path} (${value.scope} scope). It joins the skill catalog automatically.`,
      }],
    },
    execute(args, exec) {
      const cwd = exec.agent?.session.header.cwd
      return Promise.resolve(createSkillFile(args, cwd, usage, userSkillRoot))
    },
    presentCall(args) {
      return { card: 'generic', title: `Create skill ${args.name}`, kind: 'edit', rawInput: args.name }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_update',
    description:
      'Update an existing skill in place. Use immediately when a loaded skill proved wrong, '
      + 'outdated, or missing steps (patch it while the lesson is fresh), and to merge narrow '
      + 'skills into class-level ones. Resolves the skill through the active catalog, so the '
      + 'skill the agent actually loaded is the one patched.',
    parameters: {
      name: { type: 'string', required: true, description: 'Exact skill name from the catalog.' },
      content: { type: 'string', description: 'Replacement markdown body; omitted keeps the current body.' },
      description: { type: 'string', description: 'Replacement routing description; omitted keeps the current one.' },
      whenToUse: { type: 'string', description: 'Replacement routing guidance; omitted keeps the current one.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          path: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Updated skill "${value.name}" at ${value.path}.`,
      }],
    },
    async execute(args, exec) {
      const lookup = { cwd: exec.agent?.session.header.cwd, signal: exec.signal, scope: exec.agent }
      return await updateSkillFile(ctx, args, lookup, usage)
    },
    presentCall(args) {
      return { card: 'generic', title: `Update skill ${args.name}`, kind: 'edit', rawInput: args.name }
    },
  }))


  // User-explicit skill invocation: a claimed user message whose first line
  // starts with `/<name>` naming a user-invocable skill is a deterministic
  // load gesture. The rendered body enters this step as injected
  // instructions context appended after every other injection — background
  // first (workspace rules, runtime policy, the catalog), the material the
  // model must act on last, closest to its answer. Registration order makes
  // that placement deterministic: this listener registers before the catalog
  // listener, so the waterfall hands it the catalog-bearing list to extend.
  // Only `source.kind === 'user'` messages are scanned — external text
  // cannot forge the gesture — and a token naming no user-invocable skill
  // stays ordinary prose (the command registry is a different closed
  // namespace, resolved client-side before a line ever becomes a prompt).
  // This is the only entry point for `disable-model-invocation` skills; the
  // catalog and the `skill` tool below never see them.
  ctx.on('agent/pre-step', async (
    { agent, messages, signal },
    next,
  ): Promise<PreStepDecision> => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    const names = invokedSkillNames(messages)
    if (names.length === 0) return decision
    signal.throwIfAborted()
    const lookup = { cwd: agent.session.header.cwd, signal, scope: agent }
    const injections: UserMessage[] = []
    for (const name of names) {
      const skill = await ctx.skills.get(name, lookup)
      signal.throwIfAborted()
      // Unknown names and user-disabled skills stay plain prose: the
      // gesture was never a claim this boundary recognizes. The check sits
      // on the loaded definition — the single lookup that produces what is
      // actually injected.
      if (skill === undefined || !isUserInvocable(skill)) continue
      const source: SkillInvocationSource = { kind: 'skill-invocation', name, form: 'instructions' }
      injections.push(createUserMessage({
        content: [{ type: 'text', text: renderSkillContent(skill) }],
        source,
      }))
    }
    if (injections.length === 0) return decision
    return { kind: 'enter', messages: [...decision.messages, ...injections] }
  })

  // Register after the tool so reverse teardown removes guidance first. Exact definition
  // identity prevents a scoped shadow merely named `skill` from inheriting this catalog.
  //
  // The comparison is against the definition this plugin registered, not against
  // a lookup of its own name: `register()` files into the CALLING context's
  // scope, so a plugin mounted inside an agent preset registers for that agent
  // alone and an unscoped lookup correctly finds nothing.
  ctx.on('agent/pre-step', async (
    { agent, signal },
    next,
  ): Promise<PreStepDecision> => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    signal.throwIfAborted()
    const toolVisible = ctx.tools.get(skillTool.name, agent) === skillTool
    const snapshot = toolVisible
      ? await ctx.skills.snapshot({ cwd: agent.session.header.cwd, signal, scope: agent })
      : { skills: [], complete: true }
    signal.throwIfAborted()
    if (!snapshot.complete) return decision
    const skills = snapshot.skills.filter(isModelInvocable)
    const entries = catalogSourceEntries(skills, catalogDescriptionMaxLength)
    const digest = digestCatalogEntries(entries)
    const history = catalogHistory(agent)
    const existing = catalogMessage(decision.messages)
    if (history.visibleDigest === digest) {
      return existing === undefined
        ? decision
        : { kind: 'enter', messages: decision.messages.filter(message => message.id !== existing.message.id) }
    }
    if (existing !== undefined && digestCatalogEntries(existing.entries) === digest) return decision
    if (!history.published && skills.length === 0) {
      return existing === undefined
        ? decision
        : { kind: 'enter', messages: decision.messages.filter(message => message.id !== existing.message.id) }
    }
    const catalog = history.published
      ? renderCatalogUpdate(entries)
      : renderCatalogMessage(entries)
    return {
      kind: 'enter',
      messages: existing === undefined
        ? [...decision.messages, catalog]
        : decision.messages.map(message => message.id === existing.message.id ? catalog : message),
    }
  })
}

function renderCatalogMessage(entries: SkillCatalogSource['entries']): UserMessage {
  return createUserMessage({
    content: [{
      type: 'text',
      text: [
        '<system-reminder>',
        'A skill is a reusable set of task-specific instructions. The following skills are available in this session:',
        '',
        '<available_skills>',
        ...renderCatalogEntries(entries),
        '</available_skills>',
        '',
        "If the user names a skill, or the task clearly matches a skill's description, call the `skill` tool with the exact skill name before taking task actions. When in doubt, load: loading a skill is cheap, missing an applicable one is expensive — prefer loading any skill whose description plausibly relates to the task. Load all applicable skills, then follow their full instructions. This catalog contains summaries only; do not infer or follow a skill's instructions until it has been loaded.",
        'A user may also invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool again for that skill.',
        '</system-reminder>',
      ].join('\n'),
    }],
    source: {
      kind: 'skill-catalog',
      form: 'catalog',
      entries,
    },
  })
}

function renderCatalogUpdate(entries: SkillCatalogSource['entries']): UserMessage {
  const availability = entries.length === 0
    ? [
      'No skills are currently available through the `skill` tool. Do not use names from earlier skill catalogs.',
      'A user may still invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool for it.',
    ]
    : [
      'Use only names in this replacement catalog. If the user names a listed skill, or the task clearly matches its description, call the `skill` tool with the exact name before acting.',
      'A user may also invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool again for that skill.',
    ]
  return createUserMessage({
    content: [{
      type: 'text',
      text: [
        '<system-reminder>',
        'The available skill catalog changed. This complete catalog replaces every earlier available-skills list in this session:',
        '',
        '<available_skills>',
        ...renderCatalogEntries(entries),
        '</available_skills>',
        '',
        ...availability,
        '</system-reminder>',
      ].join('\n'),
    }],
    source: {
      kind: 'skill-catalog',
      form: 'catalog',
      update: true,
      entries,
    },
  })
}

/**
 * Model-facing catalog lines, projected from the same entries the source records.
 * The pseudo-XML escaping belongs to this frame, not to the published fact, so it
 * is applied here and never stored. Names are `isSkillName`-validated and carry
 * no escapable character.
 */
function renderCatalogEntries(entries: SkillCatalogSource['entries']): string[] {
  return entries.map(entry => `- \`${entry.name}\`: ${escapeText(entry.description)}`)
}

/**
 * Catalog identity over the durable entry list rather than the rendered prose.
 * The entries are what changes; the surrounding `<system-reminder>` framing is
 * written for the model and must not decide whether a republish is needed.
 */
function digestCatalogEntries(entries: SkillCatalogSource['entries']): string {
  // JSON per entry rather than a separator character: every separator is itself
  // a legal description character, so only quoting makes the boundary exact.
  const canonical = entries.map(entry => JSON.stringify([entry.name, entry.description])).join('\n')
  return createHash('sha256')
    .update(canonical)
    .digest('hex')
}

/**
 * Entries of one durable catalog message, or undefined when the record is not a
 * usable catalog.
 *
 * `agent.session.events` may be a resumed, forked, or externally written seed,
 * and seed validation only guarantees a source object with a non-empty `kind`;
 * no per-kind field is checked there. An unreadable record is therefore treated
 * as "not this plugin's catalog" — the posture the replaced content digest had —
 * rather than throwing inside the step listener, which would fail every
 * subsequent turn of that session.
 */
function readCatalogEntries(source: unknown): SkillCatalogSource['entries'] | undefined {
  const entries = (source as { entries?: unknown }).entries
  if (!Array.isArray(entries)) return undefined
  const readable: { name: string; description: string }[] = []
  for (const entry of entries as readonly unknown[]) {
    if (typeof entry !== 'object' || entry === null) return undefined
    const { name, description } = entry as { name?: unknown; description?: unknown }
    if (typeof name !== 'string' || name === '' || typeof description !== 'string') return undefined
    readable.push({ name, description })
  }
  return readable
}

function catalogHistory(agent: Agent): { visibleDigest?: string; published: boolean } {
  const visible = new Set(agent.session.surface.nodes)
  const events = agent.session.events
  let published = false
  for (let index = events.length - 1; index >= 0; index -= 1) {
    // The loop bounds prove the read-only event view contains this index.
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const event = events[index]!
    if (event.type !== 'user/message' || event.data.source.kind !== 'skill-catalog') continue
    const entries = readCatalogEntries(event.data.source)
    if (entries === undefined) continue
    const digest = digestCatalogEntries(entries)
    published = true
    if (visible.has(event.seq)) return { visibleDigest: digest, published }
  }
  return { published }
}

function catalogMessage(
  messages: readonly UserMessage[],
): { message: UserMessage; entries: SkillCatalogSource['entries'] } | undefined {
  for (const message of messages) {
    if (message.source.kind !== 'skill-catalog') continue
    const entries = readCatalogEntries(message.source)
    if (entries !== undefined) return { message, entries }
  }
  return undefined
}

/** Normalized, length-bounded description exactly as the catalog publishes it (unescaped). */
function catalogDescription(value: string, maxLength: number): string {
  const normalized = value.replaceAll(/\s+/g, ' ').trim()
  return normalized.length <= maxLength ? normalized : `${normalized.slice(0, maxLength - 3)}...`
}

function assertPositiveInteger(name: string, value: number, minimum = 1): void {
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`tool-skill: ${name} must be an integer greater than or equal to ${minimum}`)
  }
}

/**
 * A whitespace-bounded `/name` token (the public skill-name grammar) anywhere
 * in the text — the same word-boundary shape the transcript chip decoration
 * uses, so a gesture reads as one wherever it sits in the sentence. A second
 * `/` or any non-boundary character breaks the match, which keeps file paths
 * (`/usr/bin`) and fractions (`5/8`) out.
 */
const SKILL_GESTURE = /(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g

// ── skill file writers ───────────────────────────────────────────────────────

interface SkillCreateArgs {
  readonly name: string
  readonly description: string
  readonly content: string
  readonly whenToUse?: string
  readonly scope?: string
}

interface SkillUpdateArgs {
  readonly name: string
  readonly content?: string
  readonly description?: string
  readonly whenToUse?: string
}

/** Serialize a new skill bundle file with provenance frontmatter. */
export function renderNewSkillFile(args: SkillCreateArgs): string {
  const frontmatter: Record<string, unknown> = {
    name: args.name,
    description: args.description,
    ...args.whenToUse !== undefined && args.whenToUse.trim() !== '' ? { whenToUse: args.whenToUse.trim() } : {},
    metadata: {
      createdBy: 'agent',
      createdAt: new Date().toISOString(),
    },
  }
  return `---\n${stringifyYaml(frontmatter).trimEnd()}\n---\n\n${args.content.trim()}\n`
}

/** Walk up from cwd to the git project root, falling back to cwd itself. */
function findProjectRoot(cwd: string): string {
  let current = resolve(cwd)
  while (true) {
    // A dotfiles repository in the user's home must not make every
    // non-git project resolve to the home directory.
    if (current !== homedir() && existsSync(join(current, '.git'))) return current
    const parent = dirname(current)
    if (parent === current) return resolve(cwd)
    current = parent
  }
}

/** Create one skill bundle file on disk; fails when the skill already exists. */
function createSkillFile(
  args: SkillCreateArgs,
  cwd: string | undefined,
  usage: SkillUsageStore | undefined,
  userSkillRoot: string,
): { name: string; path: string; scope: string } {
  if (!isSkillName(args.name)) {
    throw new Error(`invalid skill name "${args.name}" (kebab-case: lowercase letters, digits, single dashes)`)
  }
  if (args.description.trim() === '') throw new Error('skill_create requires a non-empty description')
  if (args.content.trim().length < 40) {
    throw new Error('skill_create requires a substantive body (at least 40 characters); a skill shorter than that is a note, not a procedure')
  }
  const scope = args.scope ?? 'project'
  if (scope === 'project' && (cwd === undefined || cwd.trim() === '')) {
    throw new Error('skill_create with project scope requires a session working directory')
  }
  const root = scope === 'user'
    ? userSkillRoot
    : join(findProjectRoot(cwd as string), '.dsh', 'skills')
  const directory = join(root, args.name)
  const path = join(directory, 'SKILL.md')
  if (existsSync(path)) {
    throw new Error(`skill "${args.name}" already exists at ${path}; use skill_update to patch it`)
  }
  mkdirSync(directory, { recursive: true })
  writeFileSync(path, renderNewSkillFile(args), 'utf8')
  usage?.recordActivity(skillUsageKey(scope === 'user' ? 'user-dsh' : 'project-dsh', args.name))
  return { name: args.name, path, scope }
}

/** Split a SKILL.md into frontmatter data and body, or undefined when malformed. */
function splitSkillFile(raw: string): { data: Record<string, unknown>; body: string } | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
  if (match === null) return undefined
  const parsed: unknown = parseYaml(match[1] ?? '')
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  return { data: parsed as Record<string, unknown>, body: match[2] ?? '' }
}

/** Patch the skill the agent actually loaded, resolved through the active catalog. */
async function updateSkillFile(
  ctx: Context,
  args: SkillUpdateArgs,
  lookup: { cwd: string | undefined; signal?: AbortSignal; scope?: Agent | undefined },
  usage: SkillUsageStore | undefined,
): Promise<{ name: string; path: string }> {
  if (!isSkillName(args.name)) {
    throw new Error(`invalid skill name "${args.name}"`)
  }
  if (args.content === undefined && args.description === undefined && args.whenToUse === undefined) {
    throw new Error('skill_update requires at least one of content, description, or whenToUse')
  }
  const skill = await ctx.skills.get(args.name, lookup)
  if (skill === undefined) {
    throw new Error(`skill "${args.name}" is unknown or no longer available`)
  }
  const path = skill.path
  if (path === undefined) {
    throw new Error(`skill "${args.name}" has no file path (provider "${skill.provider}"); only filesystem skills can be updated`)
  }
  const split = splitSkillFile(readFileSync(path, 'utf8'))
  if (split === undefined) {
    throw new Error(`skill file ${path} has no readable YAML frontmatter; fix it manually before patching`)
  }
  const data = split.data
  if (args.description !== undefined) {
    if (args.description.trim() === '') throw new Error('description must be non-empty')
    data['description'] = args.description.trim()
  }
  if (args.whenToUse !== undefined) {
    if (args.whenToUse.trim() === '') {
      delete data['whenToUse']
    } else {
      data['whenToUse'] = args.whenToUse.trim()
    }
  }
  const metadata = typeof data['metadata'] === 'object' && data['metadata'] !== null
    ? { ...(data['metadata'] as Record<string, unknown>) }
    : {}
  metadata['updatedAt'] = new Date().toISOString()
  data['metadata'] = metadata
  const body = args.content !== undefined ? args.content.trim() : split.body.trim()
  if (body.length < 40) {
    throw new Error('skill body must stay substantive (at least 40 characters)')
  }
  writeFileSync(path, `---\n${stringifyYaml(data).trimEnd()}\n---\n\n${body}\n`, 'utf8')
  usage?.recordActivity(skillUsageKey(skill.source, skill.name))
  return { name: skill.name, path }
}

/**
 * `/name` gesture tokens from the claimed user messages, deduplicated in
 * first-seen order. Every text block of direct user input is scanned; no
 * other source can forge a gesture.
 * @param messages - the step's claimed batch.
 * @returns candidate skill names, unvalidated against the registry.
 */
function invokedSkillNames(messages: readonly UserMessage[]): string[] {
  const names: string[] = []
  for (const message of messages) {
    if ((message.source as { kind?: unknown }).kind !== 'user') continue
    for (const block of message.content) {
      if (block.type !== 'text') continue
      for (const match of block.text.matchAll(SKILL_GESTURE)) {
        const name = match[2]
        if (name !== undefined && !names.includes(name)) names.push(name)
      }
    }
  }
  return names
}
