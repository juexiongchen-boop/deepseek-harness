/**
 * Exact-lifecycle recovery reads shared by the coordinator and service facade.
 * @module @deepseek-ai/dsh-session-persistence/recovery
 */

import { symbols } from '@deepseek-ai/cordis'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionPersistenceRevision } from './revision.ts'
import type { SessionStaleCursorError } from './stale-cursor.ts'

/** Body-free recovery diagnostics suitable for transient status transport. */
export interface SessionRecoveryMetadata {
  readonly sessionId: SessionId
  readonly code: 'SESSION_STALE_CURSOR'
  readonly fromSeq: number
  readonly toSeq: number
  /** Event count in the durable append that was refused. */
  readonly eventCount: number
  readonly expectedRevision: SessionPersistenceRevision
  readonly observedRevision?: SessionPersistenceRevision
  /** Failed batch plus every later pending event currently retained. */
  readonly pendingCount: number
}

/** Internal immutable terminal state; outbox access is always explicit. */
export interface SessionRecoverySnapshot {
  readonly error: SessionStaleCursorError
  readonly outbox: readonly SessionEvent[]
}

/** Build body-free metadata from one exact lifecycle's current terminal state. */
export function sessionRecoveryMetadata(
  sessionId: SessionId,
  snapshot: SessionRecoverySnapshot,
): SessionRecoveryMetadata {
  const { error } = snapshot
  return Object.freeze({
    sessionId,
    code: error.code,
    fromSeq: error.fromSeq,
    toSeq: error.toSeq,
    eventCount: error.eventCount,
    expectedRevision: error.expectedRevision,
    ...(error.observedRevision === undefined ? {} : { observedRevision: error.observedRevision }),
    pendingCount: snapshot.outbox.length,
  })
}

/** Exact-Session recovery reads implemented by a persistence coordinator. */
export interface SessionRecoveryReader {
  getRecoveryMetadata(session: Session): SessionRecoveryMetadata | undefined
  readRecoveryOutbox(session: Session): readonly SessionEvent[] | undefined
  releaseRecovery(session: Session): boolean
}

type TraceableRecoveryBackend = object & { [symbols.original]?: object }

const recoveryReaders = new WeakMap<object, SessionRecoveryReader>()

/** Canonicalize a Cordis traceable service to the concrete registered backend. */
function recoveryBackend(backend: object): object {
  return (backend as TraceableRecoveryBackend)[symbols.original] ?? backend
}

/** Associate a composed backend with its coordinator without changing backends. */
export function registerSessionRecoveryReader(backend: object, reader: SessionRecoveryReader): void {
  recoveryReaders.set(recoveryBackend(backend), reader)
}

/** Resolve the same concrete backend through Cordis's traceable service proxy. */
export function sessionRecoveryReader(backend: object): SessionRecoveryReader | undefined {
  return recoveryReaders.get(recoveryBackend(backend))
}
