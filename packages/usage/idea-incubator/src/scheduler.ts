/**
 * Pass scheduler for the idea incubator: four trigger sources (startup
 * catch-up, drain chaining after a productive pass, `todoBoard/changed`
 * events, and the long fallback interval) converge on ONE idempotent booking
 * function, so co-arriving triggers never double-book a pass.
 *
 * Booking rules (the whole state machine):
 *
 * - quota: non-fallback passes consume `maxRunsPerDay` (counted at ignition,
 *   reset when the UTC date rolls over; in-memory only). The fallback
 *   `interval` pass is always allowed — it exists to survive event loss.
 * - running: a booking request arriving mid-pass defers — one chain-delay
 *   rebooking after the pass ends.
 * - booked: a pending one-shot reservation absorbs later bookings unchanged
 *   (first reservation wins; never two timers).
 * - drain: after a pass that left pickable ideas in the pool, one chain-delay
 *   booking continues the sweep until the pool is empty.
 *
 * Timers and the clock are injectable so the state machine is testable
 * without real waiting; production wires node timers (unref'd) and Date.now.
 * @module @deepseek-ai/dsh-idea-incubator/scheduler
 */

/** Why a pass is about to run. `interval` is the quota-exempt fallback. */
export type PassTrigger = 'startup' | 'interval' | 'event' | 'requested' | 'drain' | 'deferred'

/** What the pass body reports back: whether the pool still has pickable ideas. */
export interface PassOutcome {
  hasMore: boolean
}

/** Injectable timer face: production wraps node timers, tests use a fake queue. */
export interface SchedulerTimers {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
  setEvery(fn: () => void, ms: number): unknown
  clearEvery(handle: unknown): void
}

export interface IncubatorSchedulerOptions {
  /** Cooldown between chained/event-driven passes, ms. */
  chainDelayMs: number
  /** Non-fallback passes allowed per UTC day. */
  maxRunsPerDay: number
  /** Delay of the startup catch-up pass, ms. */
  startupDelayMs: number
  /** Fallback interval, ms. */
  intervalMs: number
  /** The pass body; reports whether the pool still has pickable ideas. */
  onPass: (trigger: PassTrigger) => Promise<PassOutcome>
  timers?: SchedulerTimers
  now?: () => number
  log?: (message: string) => void
}

const defaultTimers: SchedulerTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => { clearTimeout(handle as NodeJS.Timeout) },
  setEvery: (fn, ms) => setInterval(fn, ms),
  clearEvery: (handle) => { clearInterval(handle as NodeJS.Timeout) },
}

export class IncubatorScheduler {
  private readonly chainDelayMs: number
  private readonly maxRunsPerDay: number
  private readonly startupDelayMs: number
  private readonly intervalMs: number
  private readonly onPass: (trigger: PassTrigger) => Promise<PassOutcome>
  private readonly timers: SchedulerTimers
  private readonly now: () => number
  private readonly log: (message: string) => void

  private running = false
  private booked: unknown
  private deferred = false
  private intervalHandle: unknown
  private dayKey = ''
  private runsToday = 0

  constructor(options: IncubatorSchedulerOptions) {
    this.chainDelayMs = options.chainDelayMs
    this.maxRunsPerDay = options.maxRunsPerDay
    this.startupDelayMs = options.startupDelayMs
    this.intervalMs = options.intervalMs
    this.onPass = options.onPass
    this.timers = options.timers ?? defaultTimers
    this.now = options.now ?? Date.now
    this.log = options.log ?? (() => {})
  }

  /** UTC date key; the daily counter resets on rollover (restart also resets — accepted). */
  private touchDay(): void {
    const day = new Date(this.now()).toISOString().slice(0, 10)
    if (day !== this.dayKey) {
      this.dayKey = day
      this.runsToday = 0
    }
  }

  private quotaLeft(): boolean {
    this.touchDay()
    return this.runsToday < this.maxRunsPerDay
  }

  /**
   * 预约下一拍 — the single funnel every trigger uses. Idempotent: a pending
   * reservation absorbs repeats; mid-pass requests defer to one rebooking
   * after the pass; quota gates every non-fallback booking.
   */
  private book(delayMs: number, trigger: PassTrigger): void {
    if (!this.quotaLeft()) {
      this.log(`idea-incubator: daily quota (${this.maxRunsPerDay}) exhausted; ${trigger} pass not booked`)
      return
    }
    if (this.running) {
      this.deferred = true
      return
    }
    if (this.booked !== undefined) return
    this.booked = this.timers.set(() => {
      this.booked = undefined
      void this.ignite(trigger)
    }, delayMs)
  }

  /** Run one pass now (the booking closure already cleared `booked`). */
  private async ignite(trigger: PassTrigger): Promise<void> {
    if (this.running) {
      // A fallback tick colliding with an in-flight pass defers instead of stacking.
      this.deferred = true
      return
    }
    if (trigger !== 'interval') {
      // Re-check at ignition: the quota may have run out since the booking.
      if (!this.quotaLeft()) {
        this.log(`idea-incubator: daily quota (${this.maxRunsPerDay}) exhausted; ${trigger} pass skipped`)
        return
      }
      this.runsToday++
    }
    this.running = true
    let outcome: PassOutcome = { hasMore: false }
    try {
      outcome = await this.onPass(trigger)
    } catch (error) {
      this.log(`idea-incubator: ${trigger} pass failed: ${String(error)}`)
    } finally {
      this.running = false
    }
    if (this.deferred) {
      this.deferred = false
      this.book(this.chainDelayMs, 'deferred')
      return
    }
    if (outcome.hasMore) this.book(this.chainDelayMs, 'drain')
  }

  /** Start the startup catch-up booking and the quota-exempt fallback interval. */
  start(): void {
    this.book(this.startupDelayMs, 'startup')
    this.intervalHandle = this.timers.setEvery(() => {
      void this.ignite('interval')
    }, this.intervalMs)
  }

  /** Clear every pending timer; an in-flight pass finishes on its own. */
  stop(): void {
    if (this.booked !== undefined) this.timers.clear(this.booked)
    this.booked = undefined
    if (this.intervalHandle !== undefined) this.timers.clearEvery(this.intervalHandle)
    this.intervalHandle = undefined
  }

  /** `todoBoard/changed` trigger: a chain-cooldown pass while the change is fresh. */
  notifyChange(): void {
    this.book(this.chainDelayMs, 'event')
  }

  /** `idea-incubator/requested` trigger: an explicit poke runs as soon as possible. */
  requestNow(): void {
    this.book(0, 'requested')
  }
}
