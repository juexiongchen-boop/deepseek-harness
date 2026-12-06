/**
 * Structured terminal conflict raised when a session writer's durable cursor
 * no longer matches the stored revision.
 * @module @deepseek-ai/dsh-session-persistence/stale-cursor
 */

import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionPersistenceRevision } from './revision.ts'

/** Stable cross-realm / duplicate-module brand for this exact write conflict. */
const sessionStaleCursorBrand = Symbol.for('@deepseek-ai/dsh-session-persistence/SessionStaleCursorError')

/** Fields needed to diagnose one refused append without inspecting event bodies. */
export interface SessionStaleCursorErrorOptions {
  readonly sessionId: SessionId
  readonly fromSeq: number
  readonly toSeq: number
  readonly eventCount: number
  readonly expectedRevision: SessionPersistenceRevision
  /** Absent when the previously materialized source has disappeared. */
  readonly observedRevision?: SessionPersistenceRevision
  readonly cause?: unknown
}

/**
 * A terminal write-ownership conflict, not a transient I/O failure and not the
 * session-query pagination error `SESSION_QUERY_STALE_CURSOR`.
 *
 * The global symbol brand keeps both the exported predicate and `instanceof`
 * useful across realms or duplicate installed copies of this package.
 */
export class SessionStaleCursorError extends Error {
  readonly code = 'SESSION_STALE_CURSOR' as const
  readonly sessionId: SessionId
  readonly fromSeq: number
  readonly toSeq: number
  readonly eventCount: number
  readonly expectedRevision: SessionPersistenceRevision
  readonly observedRevision?: SessionPersistenceRevision

  constructor(message: string, options: SessionStaleCursorErrorOptions) {
    super(message, { cause: options.cause })
    this.name = 'SessionStaleCursorError'
    this.sessionId = options.sessionId
    this.fromSeq = options.fromSeq
    this.toSeq = options.toSeq
    this.eventCount = options.eventCount
    this.expectedRevision = options.expectedRevision
    if (options.observedRevision !== undefined) this.observedRevision = options.observedRevision
    Object.defineProperty(this, sessionStaleCursorBrand, { value: true })
  }

  /** Whether a value carries the dedicated structured-conflict brand. */
  static is(value: unknown): value is SessionStaleCursorError {
    return isSessionStaleCursorError(value)
  }

  /** Delegate `instanceof` to the stable brand rather than constructor identity. */
  static override [Symbol.hasInstance](value: unknown): boolean {
    return isSessionStaleCursorError(value)
  }
}

/**
 * Recognize only the dedicated branded write conflict. Error codes alone are
 * deliberately insufficient, and nested causes are not traversed: corruption,
 * foreign-owner and query-pagination errors must retain their original semantics.
 */
export function isSessionStaleCursorError(value: unknown): value is SessionStaleCursorError {
  return typeof value === 'object' && value !== null
    && Reflect.get(value, sessionStaleCursorBrand) === true
    && Reflect.get(value, 'code') === 'SESSION_STALE_CURSOR'
}
