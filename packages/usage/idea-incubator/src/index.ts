/**
 * Host-plane idea incubator (想法孵化器): event-driven with continuous drain.
 * Claims ONE accumulated todo idea per pass and drives a background agent
 * session to draft a proposal — 需求分析 + 方案 only, never implementation.
 * The proposal lands in the board as 待确认 and waits for the operator in the
 * todo panel; nothing is ever posted into a user conversation.
 *
 * Four trigger sources converge on the scheduler's single idempotent booking
 * (see `./scheduler.ts` for the state machine):
 *
 * 1. startup catch-up pass after `startupDelayMs`;
 * 2. drain chaining — a pass that left pickable ideas rebooks itself after
 *    `chainDelayMinutes` until the pool is empty;
 * 3. `todoBoard/changed` (kinds status/thought: operator decided a proposal
 *    or appended an idea) — a chain-cooldown pass while the change is fresh;
 * 4. the quota-exempt fallback interval (`intervalMinutes`, default 12h)
 *    guarding against event loss.
 *
 * Cost gate: non-fallback passes are capped at `maxRunsPerDay` per UTC day
 * (in-memory; restart resets). The two model tools (`incubator_pick` /
 * `incubator_submit_proposal`) are registered on the ROOT tool layer, so they
 * are visible to every agent scope: the background session uses
 * `incubator_submit_proposal` to write back, and a person can run a manual
 * pick-and-draft from any conversation.
 *
 * The background session's cwd defaults to the harness home: the board is
 * global (`<dsh-home>/todo-board.db`), and pinning the session outside any
 * project workspace keeps the incubator from holding a real workspace as its
 * working directory.
 *
 * @module @deepseek-ai/dsh-idea-incubator
 */

import type { Context } from '@deepseek-ai/cordis'
import type { DatabaseSync } from 'node:sqlite'
import z from '@deepseek-ai/schemastery'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type { ModelSelectionRef } from '@deepseek-ai/dsh-agent'
// Empty type imports carry the loader Context merge (startup await), the
// default-model service type, and the sessions service type (flush).
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { createIncubatorTools } from './tools.ts'
import { IncubatorScheduler } from './scheduler.ts'
import type { PassOutcome, PassTrigger, SchedulerTimers } from './scheduler.ts'
import { claimIdea, defaultBoardPath, hasPickable, isClaimed, openBoard, releaseClaim, resetStaleClaims } from './store.ts'
import type { ClaimedIdea } from './store.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'idea-incubator'

/** The root tool registry is required; agents/sessions/default-model are read lazily per pass. */
export const inject = ['tools']

/** Host-plane incubator configuration. */
export interface Config {
  /** Master switch; false still registers the model tools but never runs a pass (default true). */
  enabled?: boolean
  /** Wall-clock minutes between scheduled passes (default 720 = 12h). */
  intervalMinutes?: number
  /** Delay before the startup catch-up pass, in milliseconds (default 30000). */
  startupDelayMs?: number
  /** A 孵化中 claim older than this is recovered to 待孵化 — crash fallback (default 120). */
  staleIncubatingMinutes?: number
  /** Cooldown between chained/event-driven passes, in minutes (default 10). */
  chainDelayMinutes?: number
  /** Non-fallback passes per UTC day; beyond it only the fallback interval runs (default 24). */
  maxRunsPerDay?: number
  /** Stable id of the dedicated background session (default 'idea-incubator'). */
  sessionId?: string
  /** Board file override; defaults to `<dsh-home>/todo-board.db`. */
  dbPath?: string
  /** Background session cwd override; defaults to the harness home. */
  cwd?: string
  /** Provider override; empty folds the deployment's default model selection. */
  provider?: string
  /** Model override; empty folds the deployment's default model selection. */
  model?: string
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  intervalMinutes: z.number().step(1).min(5).default(720),
  startupDelayMs: z.number().step(1).min(1000).default(30000),
  staleIncubatingMinutes: z.number().step(1).min(10).default(120),
  chainDelayMinutes: z.number().step(1).min(1).default(10),
  maxRunsPerDay: z.number().step(1).min(1).default(24),
  sessionId: z.string().default('idea-incubator'),
  dbPath: z.string().default(''),
  cwd: z.string().default(''),
  provider: z.string().default(''),
  model: z.string().default(''),
})

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Request one immediate incubation pass for a specific todo. The contract
     * is owned by `@deepseek-ai/dsh-todo-board` (its `requestIncubate` Remote
     * validates and emits); mirrored here so this package typechecks standalone.
     * @param payload - the todo the pass should claim.
     */
    'idea-incubator/requested'(payload: { todoId: string }): void
    /**
     * Board-change broadcast, contract owned by `@deepseek-ai/dsh-todo-board`'s
     * `./types` export (it sits on the api-remotes forwarding allowlist). This
     * package emits the `proposal` kind when a background write-back lands;
     * mirrored here to keep this package dependency-free.
     * @param payload - what changed and on which todo.
     */
    'todoBoard/changed'(payload: { kind: 'thought' | 'proposal' | 'status' | 'todo'; todoId: string; at: number }): void
  }
}

interface ModelRoute {
  provider: string
  model: string
}

/** The incubation task prompt handed to the background session. */
function buildPrompt(idea: ClaimedIdea): string {
  const thoughts = idea.thoughts.length === 0
    ? '（暂无累积想法）'
    : idea.thoughts
      .map((thought, index) => `${index + 1}. [${thought.source === 'rejection' ? '打回意见' : '用户想法'}] ${thought.text}`)
      .join('\n')
  return [
    '你在「想法孵化器」后台会话中执行一次需求分析任务。严格约束：只做需求分析并产出方案，绝不实现——不要修改、创建任何代码或文件，不要执行任何落地操作。',
    '',
    `待办原文：${idea.text}`,
    '',
    '已累积的想法（按时间顺序；「打回意见」是上一轮方案被否决的原因，本轮方案必须回应它）：',
    thoughts,
    '',
    '完成分析后，必须调用 incubator_submit_proposal 工具把方案写回，三个字段：',
    '- requirement：需求理解（这条待办要做什么、边界是什么）',
    '- plan：方案（分步骤的实施建议，只到方案层，不写代码）',
    '- risks：风险与待定项（没有就写「无」）',
    `其中 todoId 参数固定为 ${JSON.stringify(idea.todoId)}。`,
    '',
    '工具写回成功后，用一两句话总结即可结束。',
  ].join('\n')
}

/** Register the timer, the request listener, and the two model tools. */
export function apply(ctx: Context, config: Config): void {
  const dbPath = config.dbPath !== undefined && config.dbPath.trim() !== '' ? config.dbPath.trim() : defaultBoardPath()
  const cwd = config.cwd !== undefined && config.cwd.trim() !== '' ? config.cwd.trim() : resolveDshHome()
  // Schemastery fills defaults for loader-driven mounts; the ?? below keeps
  // direct construction (tests) equally explicit under exactOptionalPropertyTypes.
  const intervalMinutes = config.intervalMinutes ?? 720
  const startupDelayMs = config.startupDelayMs ?? 30000
  const staleMs = (config.staleIncubatingMinutes ?? 120) * 60_000
  const sessionId = SessionId(config.sessionId ?? 'idea-incubator')

  // Root-layer registration: visible to every agent scope, including the
  // background session created below (which joins no preset roster). The
  // submit hook broadcasts on the ROOT context — cordis events bubble, and the
  // apiproxy forwarding loop listens at the root, so a tool executing deep in
  // an agent scope still reaches clients through this one closure.
  const onProposalSubmitted = (todoId: string): void => {
    ctx.emit('todoBoard/changed', { kind: 'proposal', todoId, at: Date.now() })
  }
  for (const tool of createIncubatorTools(dbPath, onProposalSubmitted)) ctx.tools.register(tool)

  if (config.enabled === false) return

  const resolveRoute = (): ModelRoute | undefined => {
    const provider = config.provider?.trim() ?? ''
    const model = config.model?.trim() ?? ''
    if (provider !== '' && model !== '') {
      return { provider, model }
    }
    const selection = ctx.get('agentDefaultModel')?.currentSelection()
    if (selection === undefined || selection.provider === '' || selection.model === '') return undefined
    return { provider: selection.provider, model: selection.model }
  }

  /** Consumed by the next 'requested' pass: the todo the operator poked. */
  let requestedTodoId: string | undefined

  /** Pool probe tolerant of a broken board (drain chaining must never throw). */
  const poolHasMore = (db: DatabaseSync): boolean => {
    try {
      return hasPickable(db)
    } catch {
      return false
    }
  }

  /**
   * One incubation pass. Serialization is the scheduler's job — this body just
   * claims, drives, reconciles, and reports whether the pool still has work.
   */
  const runPass = async (trigger: PassTrigger): Promise<PassOutcome> => {
    const started = Date.now()
    const requested = trigger === 'requested' || trigger === 'deferred' ? requestedTodoId : undefined
    requestedTodoId = undefined
    /** The todo THIS pass claimed, for exception-path reconciliation. */
    let claimedId: string | undefined
    const db = openBoard(dbPath)
    try {
      const recovered = resetStaleClaims(db, staleMs)
      if (recovered > 0) ctx.logger.info(`idea-incubator: recovered ${recovered} stale claim(s)`)
      const idea = claimIdea(db, requested)
      if (idea === undefined) {
        // A requested pass on an un-pickable id does NOT fall back to the pool.
        ctx.logger.info(`idea-incubator: no pickable todo, ${trigger} pass skipped`)
        return { hasMore: false }
      }
      claimedId = idea.todoId
      ctx.logger.info(`idea-incubator: [${trigger}] incubating todo ${idea.todoId} (${idea.thoughts.length} thought(s))`)
      const route = resolveRoute()
      const agents = ctx.get('agents')
      if (route === undefined || agents === undefined) {
        ctx.logger.warn('idea-incubator: no model route or agent registry on this host; releasing the claim')
        releaseClaim(db, idea.todoId)
        return { hasMore: poolHasMore(db) }
      }
      // Loader siblings mount concurrently; await the full application before
      // creating the session (same discipline as the headless runner).
      await ctx.get('loader')?.await()
      const setup = (agentCtx: Context): void => {
        const selected: ModelSelectionRef = { current: route, assembled: undefined }
        installModelSelection(agentCtx, selected)
      }
      const agentOptions = { provider: route.provider, model: route.model }
      const existing = agents.get(sessionId)
      const agent = existing !== undefined
        ? existing
        : await agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
          .then(handle => handle.agent)
          // Never persisted yet (or persistence rejected the resume): create.
          .catch(() => agents.create({ sessionId, meta: { cwd }, agentOptions, setup }).then(handle => handle.agent))
      agent.followup(createUserMessage({
        content: [{ type: 'text', text: buildPrompt(idea) }],
        source: { kind: 'user' },
      }))
      await agent.whenIdle()
      await ctx.get('sessions')?.flush(agent.session)
      if (isClaimed(db, idea.todoId)) {
        // The turn ended without a successful submit; hand the idea back so a
        // later pass retries instead of waiting out the stale-claim window.
        releaseClaim(db, idea.todoId)
        ctx.logger.warn(`idea-incubator: pass ended without a proposal for todo ${idea.todoId}; claim released`)
      } else {
        ctx.logger.info(`idea-incubator: proposal drafted for todo ${idea.todoId} in ${Math.round((Date.now() - started) / 1000)}s`)
      }
      claimedId = undefined
      return { hasMore: poolHasMore(db) }
    } catch (error) {
      ctx.logger.warn(`idea-incubator: pass failed after ${Math.round((Date.now() - started) / 1000)}s: ${String(error)}`)
      if (claimedId !== undefined) {
        try {
          if (isClaimed(db, claimedId)) releaseClaim(db, claimedId)
        } catch {
          /* the board itself may be the failure; the stale-claim window covers it */
        }
      }
      return { hasMore: poolHasMore(db) }
    } finally {
      db.close()
    }
  }

  // Production timers are unref'd: the harness process must be allowed to
  // exit even with a pass pending.
  const productionTimers: SchedulerTimers = {
    set: (fn, ms) => {
      const handle = setTimeout(fn, ms)
      handle.unref()
      return handle
    },
    clear: (handle) => { clearTimeout(handle as NodeJS.Timeout) },
    setEvery: (fn, ms) => {
      const handle = setInterval(fn, ms)
      handle.unref()
      return handle
    },
    clearEvery: (handle) => { clearInterval(handle as NodeJS.Timeout) },
  }

  const scheduler = new IncubatorScheduler({
    chainDelayMs: (config.chainDelayMinutes ?? 10) * 60_000,
    maxRunsPerDay: config.maxRunsPerDay ?? 24,
    startupDelayMs,
    intervalMs: intervalMinutes * 60_000,
    onPass: runPass,
    timers: productionTimers,
    log: (message) => { ctx.logger.info(message) },
  })

  ctx.on('idea-incubator/requested', (payload) => {
    requestedTodoId = payload.todoId
    scheduler.requestNow()
  })
  // 事件驱动:打回/通过/追加想法都趁热重跑。proposal(孵化器自己写回,排空链已
  // 接管)与 todo(新增待办不在拍板的触发源内)不触发,防止自激循环。
  ctx.on('todoBoard/changed', (payload) => {
    if (payload.kind === 'status' || payload.kind === 'thought') scheduler.notifyChange()
  })
  scheduler.start()
  ctx.effect(() => () => {
    scheduler.stop()
  }, 'idea-incubator scheduler')
}
