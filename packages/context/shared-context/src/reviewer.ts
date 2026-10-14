/**
 * Time-based background reviewer: the self-improvement loop's scheduled leg.
 *
 * The turn-based distiller only runs while a conversation is live. This
 * reviewer runs on a wall-clock schedule instead, so conversations that
 * happened while the harness was down are still distilled — on the next
 * startup (catch-up pass) and then every configured interval.
 *
 * Selection is cheap-then-narrow, never load-everything-then-filter:
 *
 * 1. `listSnapshots()` lists the complete logical corpus from headers alone
 *    (plus each stored artifact's revision) and reads no event log at all.
 * 2. A session whose stored revision equals its bookmark's is proof-skipped:
 *    an artifact nobody appended to cannot hold unreviewed events. A live
 *    session has no such proof and is always a candidate.
 * 3. Only selected candidates are read, one at a time, and the log reference
 *    is dropped before the next one — peak memory is one session, never the
 *    corpus. `maxSessions` therefore bounds reads, memory, and distill calls.
 * 4. Bookmarks advance only after a completed review, so a crash or a failed
 *    distillation never loses the increment.
 *
 * Subagent sessions are skipped, and a session whose routed model cannot be
 * resolved is left for a later pass rather than guessed at.
 *
 * @module @deepseek-ai/dsh-shared-context/reviewer
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls in the `agentDefaultModel` service augmentation used by the
// errors-distillation leg's default-model route fallback (soft, optional).
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { foldRequestHeader } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionLogSnapshot } from '@deepseek-ai/dsh-session-query'
import { distillEvents } from './distiller.ts'
import { runErrorsDistill } from './errors-distill.ts'
import type { SharedContextStore } from './store.ts'

/** Reviewer runtime policy resolved from plugin config. */
export interface ReviewerOptions {
  /** Whether scheduled background review is enabled. */
  readonly enabled: boolean
  /** Wall-clock minutes between review passes. */
  readonly intervalMinutes: number
  /** Delay before the first (startup catch-up) pass, in milliseconds. */
  readonly startupDelayMs: number
  /** Maximum sessions read and distilled per pass, oldest review frontier first. */
  readonly maxSessions: number
  /** Minimum new conversation text to attempt a distillation. */
  readonly minChars: number
  /** Maximum tokens for one distillation call. */
  readonly maxTokens: number
  /** Provider/model override; empty uses the session's own folded route. */
  readonly provider: string
  readonly model: string
  /** USER profile character budget passed to the distiller. */
  readonly userProfileChars: number
  /** MEMORY note character budget passed to the distiller. */
  readonly memoryNoteChars: number
  /** Directory name under the workspace root holding memory data. */
  readonly dirName: string
  /** Path of the durable bookmark file (default `<dshHome>/review-state.json`). */
  readonly statePath: string
  /** Scan the error whiteboard for draft lessons after each pass (default true). */
  readonly errorsDistill?: boolean
  /** Error whiteboard path (default `<dshHome>/errors.db`). Missing file = soft skip. */
  readonly errorsDbPath?: string
  /** Provider/model override for error distillation; empty folds the pass's last route. */
  readonly errorsDistillProvider?: string
  readonly errorsDistillModel?: string
  /** Maximum output tokens of one error-distillation call (default 3000). */
  readonly errorsDistillMaxTokens?: number
  /** Maximum error candidates sent to the model per pass (default 10). */
  readonly errorsDistillMaxCandidates?: number
  /** One-shot mode: run exactly one pass (external trigger), then call {@link onPassComplete}. */
  readonly once?: boolean
  /** Invoked after the first pass completes in one-shot mode (e.g., request app exit). */
  readonly onPassComplete?: () => void
}

/** One session's durable review bookmark. */
interface ReviewStateEntry {
  /** Events already distilled for this session. */
  events: number
  /** When this session was last reviewed. */
  reviewedAt: number
  /**
   * Stored-artifact revision observed *before* the last completed review. It is
   * deliberately the pre-read revision: if the artifact changed while the review
   * ran, the stored revision is older than the file's, so the next pass reads
   * (and never silently skips) that session. Absent for live sessions and for
   * bookmarks written before this field existed.
   */
  revision?: string
}

/** Bookmark-file publication attempts before a transient Windows rename failure is fatal. */
const SAVE_ATTEMPTS = 3

/** Size at which the reviewer's own log is rolled once, so a 24/7 host cannot fill the disk. */
const REVIEW_LOG_MAX_BYTES = 512 * 1024

/**
 * Append one line to the reviewer's own log next to its bookmark file.
 *
 * A background leg needs durable evidence that outlives the console it happened
 * to be started from: the console buffer is gone after a restart and cannot be
 * read by anyone else. Logging is strictly best-effort — a failed log write must
 * never fail a pass.
 * @param logPath - the log file (sibling of the bookmark file).
 * @param line - the message to record.
 */
function appendReviewLog(logPath: string, line: string): void {
  try {
    mkdirSync(dirname(logPath), { recursive: true })
    try {
      if (statSync(logPath).size > REVIEW_LOG_MAX_BYTES) renameSync(logPath, `${logPath}.1`)
    } catch {
      // No log file yet, or rolling failed: appending to the current file is still correct.
    }
    appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch {
    // Best-effort only.
  }
}

/** On-disk review state: one bookmark per reviewed session. */
interface ReviewStateFile {
  version: 1
  sessions: Record<string, ReviewStateEntry>
}

/** Durable per-session bookmarks, so a restart never re-distills old events. */
export class ReviewState {
  constructor(private readonly path: string) {}

  private load(): ReviewStateFile {
    try {
      if (!existsSync(this.path)) return { version: 1, sessions: {} }
      const parsed: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      if (typeof parsed !== 'object' || parsed === null) return { version: 1, sessions: {} }
      const raw = parsed as { sessions?: unknown }
      if (typeof raw.sessions !== 'object' || raw.sessions === null) return { version: 1, sessions: {} }
      const sessions: ReviewStateFile['sessions'] = {}
      for (const [key, value] of Object.entries(raw.sessions)) {
        const entry = value as { events?: unknown; reviewedAt?: unknown; revision?: unknown } | undefined
        if (entry === undefined || typeof entry !== 'object') continue
        if (typeof entry.events === 'number' && typeof entry.reviewedAt === 'number') {
          sessions[key] = {
            events: entry.events,
            reviewedAt: entry.reviewedAt,
            ...typeof entry.revision === 'string' && entry.revision !== ''
              ? { revision: entry.revision }
              : {},
          }
        }
      }
      return { version: 1, sessions }
    } catch {
      return { version: 1, sessions: {} }
    }
  }

  private save(file: ReviewStateFile): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.tmp`
    writeFileSync(temporary, JSON.stringify(file), 'utf8')
    // A Windows rename over a file another process momentarily holds open
    // (indexer, antivirus, a reader) fails transiently; retry before giving up,
    // because a lost bookmark means a session is reviewed twice.
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(temporary, this.path)
        return
      } catch (error) {
        if (attempt >= SAVE_ATTEMPTS) throw error
      }
    }
  }

  /** Events already distilled for one session (0 when unknown). */
  bookmark(sessionId: string): number {
    return this.load().sessions[sessionId]?.events ?? 0
  }

  /** The complete bookmark for one session; an absent entry reads as never reviewed. */
  entry(sessionId: string): ReviewStateEntry {
    return this.load().sessions[sessionId] ?? { events: 0, reviewedAt: 0 }
  }

  /**
   * Record the reviewed frontier for one session.
   * @param sessionId - the reviewed session.
   * @param events - its event count at review time.
   * @param revision - stored-artifact revision observed before the review;
   * omit it to force the next pass to read this session again.
   * @param now - review timestamp.
   */
  markReviewed(sessionId: string, events: number, revision?: string, now = Date.now()): void {
    const file = this.load()
    file.sessions[sessionId] = {
      events,
      reviewedAt: now,
      ...revision === undefined || revision === '' ? {} : { revision },
    }
    this.save(file)
  }
}

/** One corpus member described without reading its event log. */
export interface ReviewSessionSnapshot {
  readonly header: SessionHeader
  /**
   * Stored-artifact revision, or `undefined` when this member cannot be
   * proof-skipped — a live session whose newest events may not be durable yet,
   * or a deployment without the persistence service — and must be read.
   */
  readonly revision?: string
}

/** One detached session log ready for distillation. */
export interface ReviewSession {
  readonly header: SessionHeader
  readonly events: readonly SessionEvent[]
}

/**
 * The session source abstraction. Production satisfies it with the persistence
 * service (cheap snapshots) plus `ctx.sessionQuery` (one exact read per
 * selected candidate); tests satisfy it with in-memory doubles.
 */
export interface ReviewSessionSource {
  /** List the corpus cheaply: headers plus stored revisions, never event logs. */
  listSnapshots(): Promise<readonly ReviewSessionSnapshot[]>
  /** Read one session's complete log. Called only for selected candidates. */
  read(sessionId: SessionId): Promise<ReviewSession | undefined>
}

/** Distillation step, injected so tests can observe calls without an LLM. */
export type ReviewDistill = (
  header: SessionHeader,
  increment: readonly SessionEvent[],
  full: readonly SessionEvent[],
) => Promise<number>

/**
 * Run one review pass. Catch-up-first semantics: the corpus is listed from
 * headers only, unchanged revisions are proof-skipped without reading, and the
 * remaining candidates are read one at a time oldest-review-frontier-first, so
 * a backlog caused by missed scheduled runs drains completely instead of
 * starving old sessions. The per-pass cap bounds how many sessions are read and
 * distilled this round; bookmarks advance only after a completed review.
 * @returns the pass tally: corpus size, proof-skipped count, sessions handled, distilled count, and pending backlog.
 */
export async function runReviewPass(
  state: ReviewState,
  source: ReviewSessionSource,
  options: Pick<ReviewerOptions, 'maxSessions' | 'minChars' | 'provider' | 'model'>,
  distill: ReviewDistill,
  logger: { warn(message: string): void },
): Promise<{ inspected: number; reviewed: number; pending: number; proofSkipped: number; handled: number }> {
  const snapshots = await source.listSnapshots()
  const inspected = snapshots.length
  const candidates: Array<{ header: SessionHeader; revision: string | undefined; since: number }> = []
  let proofSkipped = 0
  for (const { header, revision } of snapshots) {
    // Recursion immunity: subagent children are never distilled.
    if (header.origin === 'subagent' || (header.delegationDepth ?? 0) > 0) continue
    const mark = state.entry(String(header.id))
    // Proof-skip: an artifact whose stored revision is unchanged cannot hold
    // unreviewed events, so it is never read. This is what keeps a steady-state
    // pass from loading the whole corpus.
    if (revision !== undefined && mark.revision === revision) {
      proofSkipped += 1
      continue
    }
    candidates.push({ header, revision, since: mark.reviewedAt })
  }
  // Oldest review frontier first, then oldest session: guarantees progress even
  // under a standing backlog, and keeps the cap a bound on reads as well.
  candidates.sort((left, right) =>
    left.since - right.since
    || left.header.createdAt - right.header.createdAt
    || String(left.header.id).localeCompare(String(right.header.id)))
  const cap = Math.max(1, Math.floor(options.maxSessions))
  const chosen = candidates.slice(0, cap)
  let reviewed = 0
  let handled = 0
  /**
   * Bookmark writes are the pass's only durable side effect and the only step a
   * filesystem race can fail (a Windows rename over a file another process has
   * open). A failure here must cost one session, never the rest of the pass:
   * the session simply stays pending for the next one.
   */
  const mark = (key: string, events: number, revision: string | undefined): boolean => {
    try {
      state.markReviewed(key, events, revision)
      return true
    } catch (error) {
      logger.warn(`shared-context: review could not bookmark session "${key}": ${String(error)}`)
      return false
    }
  }
  for (const { header, revision } of chosen) {
    const key = String(header.id)
    // One session log is alive inside this iteration and no longer referenced
    // once it ends: peak review memory is one session, never the corpus.
    let record: ReviewSession | undefined
    try {
      record = await source.read(header.id)
    } catch (error) {
      logger.warn(`shared-context: review read failed for session "${key}": ${String(error)}`)
      handled += 1
      continue
    }
    if (record === undefined) {
      // This instance could not read the candidate: leave it pending for an
      // instance whose scope can, rather than reporting it as handled.
      continue
    }
    const events = record.events
    const from = Math.min(state.bookmark(key), events.length)
    if (events.length <= from) {
      // The revision moved without new events (a repair or an unrelated
      // rewrite): advance the proof so this session is not re-read every pass.
      if (mark(key, events.length, revision)) handled += 1
      continue
    }
    try {
      // The full log travels with the increment because the model route is
      // folded from `request/header` events: an increment that starts past the
      // session's own header carries none, so folding the increment alone would
      // silently strand every session after its first review.
      const wrote = await distill(record.header, events.slice(from), events)
      if (mark(key, events.length, revision)) {
        handled += 1
        if (wrote > 0) reviewed += 1
      }
    } catch (error) {
      logger.warn(`shared-context: review distillation failed for session "${key}": ${String(error)}`)
      handled += 1
    }
  }
  return { inspected, reviewed, handled, pending: candidates.length - chosen.length, proofSkipped }
}

/** In-process single-flight mutex per bookmark file: two reviewer instances in
 * one process (preset-level and host-level) funnel into one pass at a time. */
const passMutexes = new Map<string, Promise<unknown>>()

/** Whether a process id is still alive (EPERM means it exists but is not signalable). */
function processAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === 'EPERM'
  }
}

/** The owner recorded in a lock file, or `undefined` when it cannot be read. */
function lockOwner(lockPath: string): number | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(lockPath, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const pid = (parsed as { pid?: unknown }).pid
    return typeof pid === 'number' ? pid : undefined
  } catch {
    return undefined
  }
}

/**
 * Cross-process pass lock: `wx`-create the lock file. A lock whose owning
 * process is still alive (or whose ownership cannot be read and which is
 * younger than `staleMs`) means another process is reviewing and this pass is
 * skipped; a lock left behind by a crashed or force-killed process is reclaimed
 * immediately, so the next boot can still catch up instead of waiting out the
 * staleness window.
 */
function acquirePassLock(lockPath: string, staleMs: number): (() => void) | undefined {
  try {
    let stale = false
    try {
      const existing = statSync(lockPath)
      const age = Date.now() - existing.mtimeMs
      const owner = lockOwner(lockPath)
      stale = owner === undefined ? age > staleMs : !processAlive(owner)
    } catch {
      // Missing lock file → proceed to create it.
      stale = true
    }
    if (!stale) return undefined
    rmSync(lockPath, { force: true })
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' })
    return () => { rmSync(lockPath, { force: true }) }
  } catch {
    return undefined
  }
}

/** Minimal structural view of the optional persistence service's snapshot listing. */
interface SnapshotSource {
  listSnapshots(signal?: AbortSignal): Promise<readonly { readonly header: SessionHeader; readonly revision: unknown }[]>
}

/** Minimal structural view of the session-query service this plugin already depends on. */
interface QuerySource {
  listSessions(signal?: AbortSignal): Promise<readonly { readonly header: SessionHeader; readonly live: boolean }[]>
  readSession(sessionId: SessionId): Promise<SessionLogSnapshot>
}

/** The persistence service without a dependency edge: it is optional for this plugin. */
function persistenceService(ctx: Context): SnapshotSource | undefined {
  const lookup = ctx.get as unknown as (name: string) => unknown
  return lookup.call(ctx, 'sessionPersistence') as SnapshotSource | undefined
}

/** Counters one pass exposes for its summary log. */
export interface ReviewPassCounters {
  /** Event-log reads attempted this pass (a failed read still counts). */
  reads: number
  /** Candidates whose model route could not be resolved, so nothing was distilled. */
  unrouted: number
  /** Candidates this instance could not read at all (no session-query in its scope). */
  unreadable: number
}

/**
 * Build the production session source: the persistence service supplies cheap
 * stored revisions, `ctx.sessionQuery` supplies one exact read per selected
 * candidate.
 *
 * Both services are resolved through `ctx.get` on every use, so an instance
 * registered before a service is published in its scope starts working later
 * instead of being permanently inert. The persistence lookup is deliberately
 * tolerant: a scoped (agent-preset) context may not see the host's services, and
 * silently shrinking this leg's scope would hide that — every session the
 * logical corpus reports is a candidate whenever its stored revision is unknown,
 * a candidate this instance cannot read is counted instead of being reported as
 * handled, and the pass summary records the whole split.
 *
 * @param ctx - the reviewer's context (host plane or an agent-preset scope).
 * @param counters - mutable counters the caller reads after each pass.
 * @returns the session source for {@link runReviewPass}.
 */
export function createReviewSessionSource(ctx: Context, counters: ReviewPassCounters): ReviewSessionSource {
  const queryService = (): QuerySource | undefined =>
    ctx.get('sessionQuery') as unknown as QuerySource | undefined
  return {
    async listSnapshots() {
      const sessionQuery = queryService()
      const byId = new Map<string, ReviewSessionSnapshot>()
      const persistence = persistenceService(ctx)
      if (persistence !== undefined) {
        try {
          // Headers plus a stat-derived revision per artifact: listing cost
          // scales with the session count, never with log size.
          for (const snapshot of await persistence.listSnapshots()) {
            byId.set(String(snapshot.header.id), {
              header: snapshot.header,
              revision: String(snapshot.revision),
            })
          }
        } catch (error) {
          // Without revision proof every candidate is read; correctness holds,
          // only the steady-state cost rises.
          ctx.logger.warn(`shared-context: review could not list stored session revisions: ${String(error)}`)
        }
      }
      if (sessionQuery !== undefined) {
        try {
          for (const record of await sessionQuery.listSessions()) {
            const key = String(record.header.id)
            // A live session's newest events may not be durable yet, and a
            // session the stored listing omitted has no revision proof either:
            // both always replace their stored snapshot and are always read.
            if (!record.live && byId.has(key)) continue
            byId.set(key, { header: record.header })
          }
        } catch (error) {
          ctx.logger.warn(`shared-context: review could not list the logical session corpus: ${String(error)}`)
        }
      }
      return [...byId.values()]
    },
    async read(sessionId) {
      const sessionQuery = queryService()
      if (sessionQuery === undefined) {
        counters.unreadable += 1
        if (counters.unreadable === 1) {
          // Once per pass: an instance that cannot read is inert, and the empty
          // read count must not read as "nothing to do".
          ctx.logger.warn(
            'shared-context: background review has no sessionQuery in this scope; '
            + 'its candidates cannot be read and stay pending for another instance',
          )
        }
        return undefined
      }
      counters.reads += 1
      const snapshot: SessionLogSnapshot = await sessionQuery.readSession(sessionId)
      return { header: snapshot.session, events: snapshot.events }
    },
  }
}

/**
 * Register the scheduled reviewer: a startup catch-up pass after
 * `startupDelayMs` (covers conversations from while the harness was down),
 * then a pass every `intervalMinutes`. In one-shot mode a single pass runs and
 * `onPassComplete` fires afterwards (used by external triggers such as a
 * system scheduled task). The timer is owned by a Cordis effect and dies with
 * the plugin.
 */
export function registerReviewer(
  ctx: Context,
  store: SharedContextStore,
  options: ReviewerOptions,
): void {
  if (!options.enabled) return
  const state = new ReviewState(options.statePath)
  const lockPath = `${options.statePath}.lock`
  const logPath = join(dirname(options.statePath), 'review.log')
  // A pass takes seconds to a few minutes; 30 minutes of staleness is the
  // fallback for a lock whose owner cannot be identified (a foreign platform, a
  // recycled pid, or a truncated file).
  const lockStaleMs = 30 * 60_000
  let running = false
  const counters: ReviewPassCounters = { reads: 0, unrouted: 0, unreadable: 0 }
  const source = createReviewSessionSource(ctx, counters)

  const runOnePass = async (): Promise<{ inspected: number; reviewed: number }> => {
    counters.reads = 0
    counters.unrouted = 0
    counters.unreadable = 0
    // The error-distillation leg has no session of its own: it reuses the last
    // route this pass successfully folded (and that session's id for llm-side
    // accounting), so an idle-but-enabled host can still distill errors.
    let lastRoute: { provider: string; model: string } | undefined
    let lastSessionId: SessionId | undefined
    let result: Awaited<ReturnType<typeof runReviewPass>>
    try {
      result = await runReviewPass(state, source, options, async (header, increment, full) => {
        const cwd = header.cwd
        if (cwd === undefined || cwd.trim() === '') return 0
        // The session's own latest route wins; the increment is the fallback for
        // a caller that passes no full log.
        const folded = foldRequestHeader(full) ?? foldRequestHeader(increment)
        const routed = folded?.config
        const provider = options.provider !== '' ? options.provider : routed?.provider
        const model = options.model !== '' ? options.model : routed?.model
        if (provider === undefined || provider === '' || model === undefined || model === '') {
          counters.unrouted += 1
          return 0
        }
        lastRoute = { provider, model }
        lastSessionId = header.id
        return await distillEvents(ctx, store, cwd, header.id, { provider, model }, increment, options)
      }, { warn: (message) => { ctx.logger.warn(message) } })
    } catch (error) {
      // An abort must name itself: without this line a truncated pass is
      // indistinguishable from an idle one in the console.
      ctx.logger.warn(`shared-context: review pass aborted: ${String(error)}`)
      appendReviewLog(logPath, `review pass aborted: ${String(error)}`)
      return { inspected: 0, reviewed: 0 }
    }
    // One summary line per pass, so a background leg that is idle, degraded, or
    // starved by its cap is visible without instrumenting the store.
    const summary = `review pass inspected ${result.inspected}, proof-skipped ${result.proofSkipped}, `
      + `read ${counters.reads}, handled ${result.handled}, distilled ${result.reviewed}, `
      + `no-route ${counters.unrouted}, unreadable ${counters.unreadable}, pending ${result.pending}`
    ctx.logger.info(`shared-context: ${summary}`)
    appendReviewLog(logPath, summary)
    if (options.errorsDistill !== false) {
      try {
        // Route resolution, strongest first: explicit errors-distill override,
        // then the review route, then the last route folded this pass, and
        // finally the deployment's default model — a pass whose handled
        // sessions are all route-less (subagent/utility sessions) must not
        // starve the leg when a default selection exists.
        const fallback = ctx.get('agentDefaultModel')?.currentSelection()
        const provider = (options.errorsDistillProvider ?? '') !== ''
          ? options.errorsDistillProvider
          : (options.provider !== '' ? options.provider : (lastRoute?.provider ?? fallback?.provider))
        const model = (options.errorsDistillModel ?? '') !== ''
          ? options.errorsDistillModel
          : (options.model !== '' ? options.model : (lastRoute?.model ?? fallback?.model))
        if (provider === undefined || provider === '' || model === undefined || model === '') {
          appendReviewLog(logPath, 'errors distill skipped: no model route resolved this pass')
        } else {
          const distilled = await runErrorsDistill(ctx, lastSessionId, { provider, model }, {
            errorsDbPath: options.errorsDbPath ?? join(dirname(options.statePath), 'errors.db'),
            runtimeThreshold: 4,
            correctionThreshold: 2,
            maxCandidates: options.errorsDistillMaxCandidates ?? 10,
            maxTokens: options.errorsDistillMaxTokens ?? 3000,
          })
          if (distilled.drafted > 0) {
            ctx.logger.info(`shared-context: errors distill drafted ${distilled.drafted} lesson(s) from ${distilled.candidates} candidate(s)`)
          }
          appendReviewLog(logPath, `errors distill scanned ${distilled.candidates}, drafted ${distilled.drafted}`)
        }
      } catch (error) {
        ctx.logger.warn(`shared-context: errors distill failed: ${String(error)}`)
        appendReviewLog(logPath, `errors distill failed: ${String(error)}`)
      }
    }
    return { inspected: result.inspected, reviewed: result.reviewed }
  }

  const pass = (): void => {
    if (running) return
    running = true
    const started = Date.now()
    const serialized = (passMutexes.get(options.statePath) ?? Promise.resolve()).then(async () => {
      const release = acquirePassLock(lockPath, lockStaleMs)
      if (release === undefined) {
        // A skipped pass is evidence too: without this line a daily review that
        // never runs looks identical to one that runs and finds nothing.
        appendReviewLog(logPath, 'review pass skipped: another pass holds the lock')
        return { inspected: 0, reviewed: 0 }
      }
      appendReviewLog(logPath, `review pass started (pid ${process.pid})`)
      try {
        return await runOnePass()
      } finally {
        release()
      }
    })
    passMutexes.set(options.statePath, serialized)
    void serialized
      .catch((error: unknown) => {
        ctx.logger.warn(`shared-context: background review pass failed: ${String(error)}`)
        appendReviewLog(logPath, `review pass failed after ${Math.round((Date.now() - started) / 1000)}s: ${String(error)}`)
      })
      .finally(() => {
        running = false
        if (options.once === true) options.onPassComplete?.()
      })
  }

  if (options.once === true) {
    const startup = setTimeout(pass, options.startupDelayMs)
    ctx.effect(() => () => {
      clearTimeout(startup)
    }, 'shared-context reviewer once timer')
    return
  }

  const startup = setTimeout(pass, options.startupDelayMs)
  const timer = setInterval(pass, options.intervalMinutes * 60_000)
  timer.unref()
  ctx.effect(() => () => {
    clearTimeout(startup)
    clearInterval(timer)
  }, 'shared-context reviewer timer')
}
