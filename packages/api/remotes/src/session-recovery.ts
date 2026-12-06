/**
 * Exact AgentHandle ownership and fail-closed stale-cursor recovery for Host sessions.
 * The durable log always wins: recovery cold-loads history and never replays the old outbox.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle, AgentOptions, AgentSetup } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type {
  SessionPersistenceRevision,
  SessionRecoveryMetadata,
} from '@deepseek-ai/dsh-session-persistence'

/** Transient recovery states carried by the Host mux, never by the durable session log. */
export type ApiRemoteRecoveryState = 'detected' | 'comparing' | 'reloading' | 'review' | 'ready' | 'manual'

/** Body-free recovery status. Event bodies are available only through the epoch-checked pull API. */
export interface ApiRemoteRecoveryFrame {
  readonly type: 'session/recovery'
  readonly sessionId: SessionId
  readonly epoch: number
  readonly state: ApiRemoteRecoveryState
  readonly attempt: number
  readonly pendingCount: number
  readonly currentStep: string
  readonly revision?: SessionPersistenceRevision
  readonly diagnosticCode?: string
}

/** Same-id lifecycle replacement notification emitted after a successful cold resume. */
export interface ApiRemoteRecoveredFrame {
  readonly type: 'session/recovered'
  readonly sessionId: SessionId
  readonly epoch: number
}

/** Cold-resume policy captured from the ordinary resolver, including its preset/setup derivation. */
export interface ApiRemoteRecoveryPlan {
  readonly agentOptions?: () => AgentOptions
  readonly setup?: (
    session: { meta: SessionHeader; events: readonly SessionEvent[] },
  ) => AgentSetup | Promise<AgentSetup>
  readonly inspect: (
    sessionId: SessionId,
  ) => Promise<{ meta: SessionHeader; events: SessionEvent[] }>
  /** Subagent/foreign routing fence evaluated again at the stale boundary. */
  readonly hasForeignOwner?: (session: Session, agent: Agent) => boolean
}

/** Transport callbacks supplied by the Host composition. */
export interface ApiRemoteSessionLifecycleOptions {
  readonly onRecovery?: (frame: ApiRemoteRecoveryFrame) => void
  readonly onRecovered?: (frame: ApiRemoteRecoveredFrame) => void
}

/** A write attempted while this identity's recovery gate is closed. */
export class ApiRemoteSessionRecovering extends Error {
  constructor(readonly sessionId: SessionId) {
    super(`session "${sessionId}" is recovering`)
    this.name = 'ApiRemoteSessionRecovering'
  }
}

/** Epoch/state CAS failure for recovery detail and acknowledgement pulls. */
export class ApiRemoteRecoveryConflict extends Error {
  constructor(readonly sessionId: SessionId, readonly epoch: number, message: string) {
    super(message)
    this.name = 'ApiRemoteRecoveryConflict'
  }
}

interface RecoveryRecord {
  readonly epoch: number
  readonly oldSession: Session
  readonly metadata: SessionRecoveryMetadata
  state: ApiRemoteRecoveryState
  pendingCount: number
  currentStep: string
  diagnosticCode: string | undefined
  flight: Promise<void> | undefined
}

/** One exact owned lifecycle. A same-id successor never aliases the old recovery Session. */
interface OwnedSessionEntry {
  epoch: number
  handle: AgentHandle | undefined
  agent: Agent | undefined
  session: Session | undefined
  recovery: RecoveryRecord | undefined
}

function sameRevision(
  left: SessionPersistenceRevision | undefined,
  right: SessionPersistenceRevision | undefined,
): boolean {
  return left === right
}

function metadataMatches(
  actual: SessionRecoveryMetadata | undefined,
  expected: SessionRecoveryMetadata,
): boolean {
  return actual !== undefined
    && actual.sessionId === expected.sessionId
    && actual.fromSeq === expected.fromSeq
    && actual.toSeq === expected.toSeq
    && actual.pendingCount === expected.pendingCount
    && actual.expectedRevision === expected.expectedRevision
    && sameRevision(actual.observedRevision, expected.observedRevision)
}

/**
 * Owns every handle created through the generic Host paths and performs at most one automatic
 * recovery per published entry. A repeated stale notification while the same flight is active
 * joins that flight; a later stale (including one on the successor) closes the gate as manual.
 */
export class ApiRemoteSessionLifecycle {
  private readonly entries = new Map<SessionId, OwnedSessionEntry>()

  constructor(
    private readonly ctx: Context,
    private readonly options: ApiRemoteSessionLifecycleOptions = {},
  ) {
    // Exact-object cleanup is deliberately independent of same-id lookups. During recovery the
    // old disposal is retained for fencing; after replacement the old disposal cannot delete the
    // successor's handle.
    ctx.on('session/disposed', (session: Session) => {
      const entry = this.entries.get(session.id)
      if (entry === undefined || entry.session !== session) return
      if (entry.recovery?.oldSession === session) return
      this.entries.delete(session.id)
    })
  }

  /** Retain one handle returned by create/resume without changing any active recovery epoch. */
  adopt(handle: AgentHandle): Agent {
    const agent = handle.agent
    const session = agent.session
    const existing = this.entries.get(session.id)
    if (existing === undefined) {
      this.entries.set(session.id, { epoch: 0, handle, agent, session, recovery: undefined })
      return agent
    }
    existing.handle = handle
    existing.agent = agent
    existing.session = session
    return agent
  }

  /** Whether prompt/steer/queue/resumeTurn admission is currently closed. */
  isRecovering(sessionId: SessionId): boolean {
    const recovery = this.entries.get(sessionId)?.recovery
    return recovery !== undefined && recovery.state !== 'ready'
  }

  /** Monotonic per-identity recovery generation used to fence requests started before a stale. */
  epoch(sessionId: SessionId): number {
    return this.entries.get(sessionId)?.epoch ?? 0
  }

  /** Fail before a caller resolves an Agent or commits an inbox/model-loop side effect. */
  assertAdmission(sessionId: SessionId, expectedEpoch = this.epoch(sessionId)): void {
    if (this.isRecovering(sessionId) || this.epoch(sessionId) !== expectedEpoch) {
      throw new ApiRemoteSessionRecovering(sessionId)
    }
  }

  /** Suppress removed-as-deleted only for the exact old Session marked for recovery. */
  shouldSuppressRemoved(session: Session): boolean {
    return this.entries.get(session.id)?.recovery?.oldSession === session
  }

  /** Identify the same-id successor at its session/created boundary. */
  isRecoverySuccessor(session: Session): boolean {
    const recovery = this.entries.get(session.id)?.recovery
    return recovery !== undefined
      && recovery.oldSession !== session
      && (recovery.state === 'comparing' || recovery.state === 'reloading')
  }

  /** Current transient frames used to seed a reconnecting mux consumer. */
  snapshots(): ApiRemoteRecoveryFrame[] {
    const frames: ApiRemoteRecoveryFrame[] = []
    for (const [sessionId, entry] of this.entries) {
      if (entry.recovery !== undefined) frames.push(this.frame(sessionId, entry.recovery))
    }
    return frames
  }

  /**
   * Start or join one recovery flight. All fencing and admission state is installed synchronously,
   * before the first await in the transaction, so a stale callback cannot race a prompt into the
   * old inbox.
   */
  start(
    session: Session,
    metadata: SessionRecoveryMetadata,
    plan: ApiRemoteRecoveryPlan,
  ): Promise<void> {
    const sessionId = session.id
    const existing = this.entries.get(sessionId)
    const entry: OwnedSessionEntry = existing ?? {
      epoch: 0,
      handle: undefined,
      agent: this.ctx.agents.get(sessionId),
      session,
      recovery: undefined,
    }
    if (existing === undefined) this.entries.set(sessionId, entry)

    const previous = entry.recovery
    if (previous?.flight !== undefined && previous.oldSession === session) return previous.flight

    entry.epoch += 1
    const recovery: RecoveryRecord = {
      epoch: entry.epoch,
      oldSession: session,
      metadata,
      state: 'detected',
      pendingCount: metadata.pendingCount,
      currentStep: 'stale cursor detected; closing old-session admission',
      diagnosticCode: undefined,
      flight: undefined,
    }
    entry.recovery = recovery
    this.emitRecovery(sessionId, recovery)

    // No automatic second attempt. In particular, a successor that goes stale immediately is
    // left untouched rather than entering a dispose/resume loop.
    if (previous !== undefined) {
      this.enterManual(
        sessionId,
        recovery,
        'SESSION_RECOVERY_REPEATED_STALE',
        'a second stale cursor was detected; automatic recovery is stopped',
      )
      return Promise.resolve()
    }

    const flight = this.run(entry, recovery, plan)
    recovery.flight = flight
    return flight
  }

  /** Pull event bodies only for the exact old Session bound to this epoch. */
  readRecoveryOutbox(sessionId: SessionId, epoch: number): SessionEvent[] {
    const found = this.recoveryFor(sessionId, epoch)
    const reader = this.ctx.get('sessionPersistence')
    if (reader === undefined) {
      throw new ApiRemoteRecoveryConflict(sessionId, epoch, 'session recovery reader is unavailable')
    }
    const current = reader.getRecoveryMetadata(found.oldSession)
    const events = metadataMatches(current, found.metadata)
      ? reader.readRecoveryOutbox(found.oldSession)
      : undefined
    if (events === undefined) {
      this.enterManual(
        sessionId,
        found,
        'SESSION_RECOVERY_OUTBOX_INVALID',
        'the exact old-session outbox is unavailable; admission remains closed',
      )
      throw new ApiRemoteRecoveryConflict(sessionId, epoch, 'session recovery outbox is unavailable')
    }
    return [...events]
  }

  /** Explicit review acknowledgement CAS. This is the only non-empty-outbox release path. */
  acknowledge(sessionId: SessionId, epoch: number): true {
    const recovery = this.recoveryFor(sessionId, epoch)
    if (recovery.state !== 'review') {
      throw new ApiRemoteRecoveryConflict(sessionId, epoch, 'session recovery is not awaiting acknowledgement')
    }
    const reader = this.ctx.get('sessionPersistence')
    const current = reader?.getRecoveryMetadata(recovery.oldSession)
    const events = reader !== undefined && metadataMatches(current, recovery.metadata)
      ? reader.readRecoveryOutbox(recovery.oldSession)
      : undefined
    if (reader === undefined || events === undefined || events.length === 0) {
      recovery.pendingCount = current?.pendingCount ?? recovery.pendingCount
      this.enterManual(
        sessionId,
        recovery,
        'SESSION_RECOVERY_ACK_INVALID',
        'the reviewed outbox changed or disappeared; acknowledgement was refused',
      )
      throw new ApiRemoteRecoveryConflict(sessionId, epoch, 'session recovery acknowledgement CAS failed')
    }
    if (!reader.releaseRecovery(recovery.oldSession)) {
      this.enterManual(
        sessionId,
        recovery,
        'SESSION_RECOVERY_RELEASE_FAILED',
        'the exact old-session outbox could not be released; admission remains closed',
      )
      throw new ApiRemoteRecoveryConflict(sessionId, epoch, 'session recovery outbox release failed')
    }
    recovery.state = 'ready'
    recovery.pendingCount = events.length
    recovery.currentStep = 'old tail acknowledged; new requests may continue without automatic replay'
    recovery.diagnosticCode = undefined
    this.emitRecovery(sessionId, recovery)
    return true
  }

  private recoveryFor(sessionId: SessionId, epoch: number): RecoveryRecord {
    const recovery = this.entries.get(sessionId)?.recovery
    if (recovery === undefined || recovery.epoch !== epoch) {
      throw new ApiRemoteRecoveryConflict(sessionId, epoch, 'session recovery epoch does not match')
    }
    return recovery
  }

  private current(entry: OwnedSessionEntry, recovery: RecoveryRecord): boolean {
    return this.entries.get(recovery.oldSession.id) === entry
      && entry.epoch === recovery.epoch
      && entry.recovery === recovery
  }

  /** Manual is terminal for an in-flight transaction, not merely another display state. */
  private active(entry: OwnedSessionEntry, recovery: RecoveryRecord): boolean {
    return recovery.state !== 'manual' && this.current(entry, recovery)
  }

  private frame(sessionId: SessionId, recovery: RecoveryRecord): ApiRemoteRecoveryFrame {
    return {
      type: 'session/recovery',
      sessionId,
      epoch: recovery.epoch,
      state: recovery.state,
      attempt: 1,
      pendingCount: recovery.pendingCount,
      currentStep: recovery.currentStep,
      revision: recovery.metadata.observedRevision ?? recovery.metadata.expectedRevision,
      ...recovery.diagnosticCode === undefined ? {} : { diagnosticCode: recovery.diagnosticCode },
    }
  }

  private emitRecovery(sessionId: SessionId, recovery: RecoveryRecord): void {
    this.options.onRecovery?.(this.frame(sessionId, recovery))
  }

  private update(
    entry: OwnedSessionEntry,
    recovery: RecoveryRecord,
    state: ApiRemoteRecoveryState,
    currentStep: string,
    pendingCount = recovery.pendingCount,
  ): boolean {
    if (!this.active(entry, recovery)) return false
    recovery.state = state
    recovery.currentStep = currentStep
    recovery.pendingCount = pendingCount
    this.emitRecovery(recovery.oldSession.id, recovery)
    return true
  }

  private enterManual(
    sessionId: SessionId,
    recovery: RecoveryRecord,
    diagnosticCode: string,
    currentStep: string,
  ): void {
    recovery.state = 'manual'
    recovery.diagnosticCode = diagnosticCode
    recovery.currentStep = currentStep
    this.emitRecovery(sessionId, recovery)
  }

  private fail(
    entry: OwnedSessionEntry,
    recovery: RecoveryRecord,
    diagnosticCode: string,
    currentStep: string,
    error?: unknown,
  ): void {
    if (!this.current(entry, recovery)) return
    if (error !== undefined) {
      const detail = error instanceof Error ? error.message : JSON.stringify(error)
      this.ctx.logger.warn(`session recovery for "${recovery.oldSession.id}" stopped: ${detail}`)
    }
    this.enterManual(recovery.oldSession.id, recovery, diagnosticCode, currentStep)
  }

  private run(
    entry: OwnedSessionEntry,
    recovery: RecoveryRecord,
    plan: ApiRemoteRecoveryPlan,
  ): Promise<void> {
    const sessionId = recovery.oldSession.id
    return (async () => {
      const handle = entry.handle
      const ownedAgent = entry.agent
      const live = this.ctx.agents.get(sessionId)
      const reader = this.ctx.get('sessionPersistence')
      if (
        handle === undefined
        || ownedAgent === undefined
        || entry.session !== recovery.oldSession
        || handle.agent !== ownedAgent
        || ownedAgent.session !== recovery.oldSession
        || live !== ownedAgent
        || plan.hasForeignOwner?.(recovery.oldSession, ownedAgent) === true
      ) {
        this.fail(
          entry,
          recovery,
          'SESSION_RECOVERY_FOREIGN',
          'this Host does not own the exact AgentHandle; no lifecycle was destroyed',
        )
        return
      }
      if (reader === undefined || !metadataMatches(reader.getRecoveryMetadata(recovery.oldSession), recovery.metadata)) {
        this.fail(
          entry,
          recovery,
          'SESSION_RECOVERY_UNAVAILABLE',
          'exact recovery metadata is unavailable; no lifecycle was destroyed',
        )
        return
      }

      if (!this.update(entry, recovery, 'comparing', 'retiring the exact owned Agent and Session')) return
      await handle.dispose()
      if (!this.active(entry, recovery)) return
      entry.handle = undefined
      entry.agent = undefined

      if (!this.update(entry, recovery, 'reloading', 'cold-loading durable history and the recorded preset/setup')) return
      const inspected = await plan.inspect(sessionId)
      if (!this.active(entry, recovery)) return
      const setup = plan.setup === undefined ? undefined : await plan.setup(inspected)
      if (!this.active(entry, recovery)) return

      const resumed = await this.ctx.agents.resume({
        resumeSessionId: sessionId,
        ...plan.agentOptions === undefined ? {} : { agentOptions: plan.agentOptions() },
        ...setup === undefined ? {} : { setup },
      })
      if (!this.current(entry, recovery)) {
        // A second stale can invalidate this flight while resume is still resolving. Retain only
        // exact ownership bookkeeping for that already-published Session; never dispose it here
        // and never let the old flight publish ready/recovered over the newer manual state.
        const current = this.entries.get(sessionId)
        if (current?.recovery?.oldSession === resumed.agent.session) {
          current.handle = resumed
          current.agent = resumed.agent
          current.session = resumed.agent.session
        }
        return
      }
      entry.handle = resumed
      entry.agent = resumed.agent
      entry.session = resumed.agent.session
      if (!this.active(entry, recovery)) return
      if (
        this.ctx.agents.get(sessionId) !== resumed.agent
        || resumed.agent.session.id !== sessionId
        || resumed.agent.session === recovery.oldSession
      ) {
        this.fail(
          entry,
          recovery,
          'SESSION_RECOVERY_IDENTITY',
          'the cold-resumed Agent/Session identity did not match; admission remains closed',
        )
        return
      }

      const currentMetadata = reader.getRecoveryMetadata(recovery.oldSession)
      const outbox = metadataMatches(currentMetadata, recovery.metadata)
        ? reader.readRecoveryOutbox(recovery.oldSession)
        : undefined
      if (outbox === undefined) {
        this.fail(
          entry,
          recovery,
          'SESSION_RECOVERY_OUTBOX_INVALID',
          'the exact old-session outbox is unavailable after cold resume',
        )
        return
      }

      if (outbox.length === 0) {
        // Empty review is automatic: there is no old event body to acknowledge or replay.
        if (!reader.releaseRecovery(recovery.oldSession)) {
          this.fail(
            entry,
            recovery,
            'SESSION_RECOVERY_RELEASE_FAILED',
            'the verified empty outbox could not be released; admission remains closed',
          )
          return
        }
        if (!this.update(entry, recovery, 'ready', 'durable history restored; no outbox events require review', 0)) return
      } else {
        if (!this.update(
          entry,
          recovery,
          'review',
          'durable history restored; review and acknowledge the retained old tail',
          outbox.length,
        )) return
      }
      if (!this.active(entry, recovery)) return
      this.options.onRecovered?.({ type: 'session/recovered', sessionId, epoch: recovery.epoch })
    })()
      .catch((error: unknown) => {
        this.fail(
          entry,
          recovery,
          'SESSION_RECOVERY_RELOAD_FAILED',
          'automatic cold recovery failed; ordinary I/O and corruption require manual handling',
          error,
        )
      })
      .finally(() => {
        if (this.current(entry, recovery)) recovery.flight = undefined
      })
  }
}
