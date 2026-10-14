/**
 * Host-plane background review: the time-based review leg mounted on the host
 * (not per agent preset), so persisted sessions get distilled on a wall-clock
 * schedule even when no conversation is open.
 *
 * Two operating modes:
 *
 * - **Scheduled** (default): a startup catch-up pass (sessions produced while
 *   the harness was down) after `startupDelayMs`, then one pass every
 *   `intervalMinutes`. This is what gives a running dsh web 24/7 unattended
 *   review.
 * - **One-shot**: set `once: true` (or the environment variable
 *   `DSH_REVIEW_ONCE=1`) and the plugin runs exactly one catch-up pass, then
 *   requests process exit through `ctx.appExit`. This is the external-trigger
 *   mode: a system scheduled task boots a short-lived `dsh` process, the pass
 *   runs, the process exits.
 *
 * The preset-level reviewer in `@deepseek-ai/dsh-shared-context` and this
 * host-level instance share one bookmark file (`<dshHome>/review-state.json`)
 * and one in-process mutex, so they never double-distill the same events.
 *
 * @module @deepseek-ai/dsh-review-host
 */

import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { registerReviewer, SharedContextStore } from '@deepseek-ai/dsh-shared-context'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'review-host'

/** The llm service is the only always-required host service; sessionQuery is optional. */
export const inject = ['llm']

/** Host-plane reviewer configuration. */
export interface Config {
  /** Wall-clock minutes between scheduled review passes (default 360 = 6h). */
  intervalMinutes?: number
  /** Delay before the first startup catch-up pass, in milliseconds (default 5000). */
  startupDelayMs?: number
  /** Maximum sessions read and distilled per pass, oldest review frontier first (default 50). */
  maxSessions?: number
  /** Minimum new conversation text to attempt a distillation (default 400). */
  minChars?: number
  /** Maximum output tokens of one distillation call (default 2000). */
  maxTokens?: number
  /** Provider override; empty folds the session's own request header. */
  provider?: string
  /** Model override; empty folds the session's own request header. */
  model?: string
  /** USER profile character budget (default 1375). */
  userProfileChars?: number
  /** MEMORY note character budget (default 2200). */
  memoryNoteChars?: number
  /** Directory name under the workspace root holding memory data (default `.dsh`). */
  dirName?: string
  /** Harness home override; defaults to `$DSH_HOME` or `~/.dsh`. */
  dshHome?: string
  /** One-shot external-trigger mode: one pass, then app exit (default: env DSH_REVIEW_ONCE). */
  once?: boolean
  /** Scan the error whiteboard for draft lessons after each pass (default true). */
  errorsDistill?: boolean
  /** Error whiteboard path (default `$DSH_ERRORS_DB` or `<dshHome>/errors.db`). */
  errorsDbPath?: string
  /** Provider override for error distillation; empty folds the pass's last route. */
  errorsDistillProvider?: string
  /** Model override for error distillation; empty folds the pass's last route. */
  errorsDistillModel?: string
  /** Maximum output tokens of one error-distillation call (default 3000). */
  errorsDistillMaxTokens?: number
  /** Maximum error candidates sent to the model per pass (default 10). */
  errorsDistillMaxCandidates?: number
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  intervalMinutes: z.number().step(1).min(5).default(360),
  startupDelayMs: z.number().step(1).min(100).default(5000),
  maxSessions: z.number().step(1).min(1).default(50),
  minChars: z.number().step(1).min(40).default(400),
  maxTokens: z.number().step(1).min(200).default(2000),
  provider: z.string().default(''),
  model: z.string().default(''),
  userProfileChars: z.number().step(1).min(200).default(1375),
  memoryNoteChars: z.number().step(1).min(200).default(2200),
  dirName: z.string().default('.dsh'),
  dshHome: z.string().default(''),
  once: z.boolean().default(false),
  errorsDistill: z.boolean().default(true),
  errorsDbPath: z.string().default(''),
  errorsDistillProvider: z.string().default(''),
  errorsDistillModel: z.string().default(''),
  errorsDistillMaxTokens: z.number().step(1).min(500).default(3000),
  errorsDistillMaxCandidates: z.number().step(1).min(1).default(10),
})

function positiveInt(name: string, value: number, minimum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new TypeError(`review-host: ${name} must be a safe integer >= ${minimum}`)
  }
  return value
}

/** Register the host-plane scheduled reviewer. */
export function apply(ctx: Context, config: Config = {}): void {
  const store = new SharedContextStore()
  const dshHome = config.dshHome !== undefined && config.dshHome.trim() !== ''
    ? config.dshHome.trim()
    : resolveDshHome()
  const once = config.once === true || process.env.DSH_REVIEW_ONCE === '1'
  const exit = once ? ctx.get('appExit') as ((code: number) => void) | undefined : undefined
  registerReviewer(ctx, store, {
    enabled: true,
    intervalMinutes: positiveInt('intervalMinutes', config.intervalMinutes ?? 360, 5),
    startupDelayMs: positiveInt('startupDelayMs', config.startupDelayMs ?? 5000, 100),
    maxSessions: positiveInt('maxSessions', config.maxSessions ?? 50, 1),
    minChars: positiveInt('minChars', config.minChars ?? 400, 40),
    maxTokens: positiveInt('maxTokens', config.maxTokens ?? 2000, 200),
    provider: (config.provider ?? '').trim(),
    model: (config.model ?? '').trim(),
    userProfileChars: positiveInt('userProfileChars', config.userProfileChars ?? 1375, 200),
    memoryNoteChars: positiveInt('memoryNoteChars', config.memoryNoteChars ?? 2200, 200),
    dirName: config.dirName ?? '.dsh',
    statePath: join(dshHome, 'review-state.json'),
    errorsDistill: config.errorsDistill ?? true,
    errorsDbPath: (config.errorsDbPath ?? '').trim() !== ''
      ? (config.errorsDbPath ?? '').trim()
      : (process.env.DSH_ERRORS_DB ?? join(dshHome, 'errors.db')),
    errorsDistillProvider: (config.errorsDistillProvider ?? '').trim(),
    errorsDistillModel: (config.errorsDistillModel ?? '').trim(),
    errorsDistillMaxTokens: positiveInt('errorsDistillMaxTokens', config.errorsDistillMaxTokens ?? 3000, 500),
    errorsDistillMaxCandidates: positiveInt('errorsDistillMaxCandidates', config.errorsDistillMaxCandidates ?? 10, 1),
    once,
    ...(!once ? {} : {
      onPassComplete: () => {
        if (exit === undefined) {
          ctx.logger.warn('review-host: one-shot pass finished but no appExit host is available')
          return
        }
        exit(0)
      },
    }),
  })
}
