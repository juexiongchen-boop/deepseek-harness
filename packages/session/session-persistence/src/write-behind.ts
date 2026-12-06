/**
 * Bounded per-session write batching for the shared persistence coordinator.
 * @module @deepseek-ai/dsh-session-persistence/write-behind
 */

import { snapshotSessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionRecoverySnapshot } from './recovery.ts'
import { isSessionStaleCursorError } from './stale-cursor.ts'
import type { SessionStaleCursorError } from './stale-cursor.ts'

/** Detach and deeply freeze one acyclic JSON event without recursive stack use. */
function snapshotRecoveryEvent(event: SessionEvent): SessionEvent {
  const snapshot = snapshotSessionEvent(event)
  const pending: object[] = [snapshot]
  while (pending.length > 0) {
    const current = pending.pop()
    if (current === undefined) break
    Object.freeze(current)
    for (const child of Object.values(current)) {
      if (typeof child === 'object' && child !== null && !Object.isFrozen(child)) pending.push(child)
    }
  }
  return snapshot
}

/** Dependencies and scheduling policy for one live session's write controller. */
export interface SessionWriteBehindOptions {
  /** Maximum intentional batching wait after an idle queue receives work. */
  readonly maxDelayMs: number
  /** Persist one stable ordered prefix; resolves only after backend durability. */
  readonly write: (events: readonly SessionEvent[]) => Promise<void>
  /** Observe a detached background write failure without rejecting the producer. */
  readonly reportBackgroundFailure: (error: unknown) => void
  /** Restrict terminal detection to the exact Session conflict at this boundary. */
  readonly isTerminalConflict?: (error: SessionStaleCursorError) => boolean
  /** Request recovery once for either an automatic write or an explicit flush. */
  readonly reportTerminalConflict?: (
    error: SessionStaleCursorError,
    snapshot: SessionRecoverySnapshot,
  ) => void
}

/**
 * Owns one live session's pending events, fixed batching deadline, active write,
 * failure retention, terminal stale-cursor state, and explicit quiescence barrier.
 */
export class SessionWriteBehind {
  private pending: SessionEvent[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private active: Promise<void> | undefined
  private barrier: Promise<void> | undefined
  private deadlineExpired = false
  private automaticPaused = false
  private terminalFailure: SessionStaleCursorError | undefined

  /**
   * @param options - fixed scheduling policy and durable batch sink.
   */
  constructor(private readonly options: SessionWriteBehindOptions) {}

  /** Whether this controller owns queued events or an active durable write. */
  get hasWork(): boolean {
    return this.pending.length > 0 || this.active !== undefined
  }

  /** The exact terminal conflict retained by this lifecycle, if one occurred. */
  get terminalError(): SessionStaleCursorError | undefined {
    return this.terminalFailure
  }

  /**
   * A detached, read-only view of the failed batch plus every later pending
   * event in original order. Each read owns its event snapshots; the durable
   * log remains authoritative and no suffix adoption or replay is attempted.
   */
  get recoverySnapshot(): SessionRecoverySnapshot | undefined {
    const error = this.terminalFailure
    return error === undefined ? undefined : this.createRecoverySnapshot(error)
  }

  private createRecoverySnapshot(error: SessionStaleCursorError): SessionRecoverySnapshot {
    return Object.freeze({
      error,
      outbox: Object.freeze(this.pending.map(snapshotRecoveryEvent)),
    })
  }

  /**
   * Copy one event into the persistence-owned queue and start a fixed deadline
   * when the automatic path is idle. Terminal lifecycles retain the event but
   * never arm another timer or start another durable write.
   * @param event - frozen live event to retain independently of its producer.
   */
  enqueue(event: SessionEvent): void {
    const wasEmpty = this.pending.length === 0
    this.pending.push(structuredClone(event))
    if (this.terminalFailure !== undefined || this.barrier !== undefined) return
    if (this.automaticPaused) {
      this.automaticPaused = false
      this.deadlineExpired = false
      this.armTimer()
    } else if (wasEmpty) {
      this.armTimer()
    }
  }

  /**
   * Cancel the batching wait and durably drain through a quiescent point.
   * Concurrent callers join the same barrier. A terminal lifecycle rejects with
   * the exact original conflict without touching storage again.
   * @returns a promise that rejects if the barrier's durable retry fails.
   */
  flush(): Promise<void> {
    if (this.terminalFailure !== undefined) return Promise.reject(this.terminalFailure)
    if (this.barrier !== undefined) return this.barrier
    this.cancelTimer()
    this.deadlineExpired = false
    this.automaticPaused = false
    const barrier = Promise.withResolvers<void>()
    this.barrier = barrier.promise
    void this.drainBarrier(barrier.resolve, barrier.reject)
    return barrier.promise
  }

  /** Wait only for an already-active terminal write to settle; never start work. */
  async settleActive(): Promise<void> {
    if (this.active !== undefined) await Promise.allSettled([this.active])
  }

  /** Cancel the current automatic deadline without draining retained work. */
  cancelAutomaticWait(): void {
    this.cancelTimer()
    this.deadlineExpired = false
  }

  /** Start the one fixed window for the current pending prefix. */
  private armTimer(): void {
    this.timer = setTimeout(() => { this.onDeadline() }, this.options.maxDelayMs)
  }

  /** Cancel any pending automatic deadline. */
  private cancelTimer(): void {
    if (this.timer === undefined) return
    clearTimeout(this.timer)
    this.timer = undefined
  }

  /** Start a background write now, or remember that an active write used the budget. */
  private onDeadline(): void {
    this.timer = undefined
    if (this.terminalFailure !== undefined) return
    if (this.active !== undefined) {
      this.deadlineExpired = true
      return
    }
    this.startBackground()
  }

  /** Start one detached write whose failure is reported and retained. */
  private startBackground(): void {
    const active = this.startWrite(true)
    void active.then(() => { this.continueAutomatic() }, () => {})
  }

  /** Continue immediately after an over-budget active write, otherwise keep its timer. */
  private continueAutomatic(): void {
    if (this.terminalFailure !== undefined || this.barrier !== undefined || this.pending.length === 0) return
    if (this.deadlineExpired) {
      this.deadlineExpired = false
      this.startBackground()
    }
  }

  /** Await overlapping work, drain to quiescence, and settle the shared barrier. */
  private async drainBarrier(resolve: () => void, reject: (reason?: unknown) => void): Promise<void> {
    try {
      const overlapping = this.active
      if (overlapping !== undefined) {
        await Promise.allSettled([overlapping])
        this.automaticPaused = false
        if (this.terminalFailure !== undefined) throw this.terminalFailure
      }
      while (this.pending.length > 0) await this.startWrite(false)
    } catch (error: unknown) {
      this.barrier = undefined
      reject(error)
      return
    }
    // Close admission to this barrier in the same job that observes the empty
    // queue, before resolving callers. A later enqueue therefore starts its own
    // automatic window instead of being stranded behind a settled barrier.
    this.barrier = undefined
    resolve()
  }

  /** Start one stable pending prefix, retaining it in order if durability fails. */
  private startWrite(background: boolean): Promise<void> {
    if (this.terminalFailure !== undefined) return Promise.reject(this.terminalFailure)
    const batch = this.pending.splice(0)
    this.cancelTimer()
    this.deadlineExpired = false
    const operation = Promise.resolve().then(() => this.options.write(batch))
    const active = operation
      .catch((error: unknown) => {
        this.pending = batch.concat(this.pending)
        this.cancelTimer()
        this.deadlineExpired = false
        this.automaticPaused = true
        if (this.terminalFailure === undefined && isSessionStaleCursorError(error)
          && (this.options.isTerminalConflict?.(error) ?? true)) {
          this.terminalFailure = error
          try {
            this.options.reportTerminalConflict?.(error, this.createRecoverySnapshot(error))
          } catch {
            // Recovery notification is best-effort; the durable conflict and
            // its retained outbox remain authoritative and must not be masked.
          }
        }
        if (background) this.options.reportBackgroundFailure(error)
        throw error
      })
      .finally(() => {
        this.active = undefined
      })
    this.active = active
    return active
  }
}
