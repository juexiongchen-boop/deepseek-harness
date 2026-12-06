/**
 * Cross-process writer lock for one JSONL session directory.
 *
 * Publication is tmp-write + fsync + link(), so readers never observe a partial
 * payload and two first writers cannot both publish. Reclamation is deliberately
 * narrower than publication: a lock is removed only after its pid is
 * conclusively dead or its exact process-start token proves pid reuse. Lock age,
 * argv contents, WMIC and PowerShell are NEVER ownership evidence.
 *
 * Every removal re-reads and compares the complete holder tuple (pid,
 * processStart, ownerId, acquiredAt). This closes the ordinary probe-then-
 * takeover race, but hard-link + rm is not a strict OS compare-and-delete; the
 * remaining TOCTOU window is an explicit protocol limitation.
 *
 * @module dsh-session-persistence-jsonl/writer-lock
 */

import { randomBytes, randomUUID } from 'node:crypto'
import { link, open, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  probeProcessIdentity,
  type ProbeProcessIdentity,
  type ProcessIdentityObservation,
} from './process-identity.ts'

const LOCK_FILENAME = '.writer.lock'
const MAX_LOCK_TRANSITIONS = 8

/** Payload read from `.writer.lock`; optional identity fields denote legacy. */
export interface WriterLockInfo {
  readonly pid: number
  readonly processStart?: string
  readonly ownerId?: string
  /** Diagnostic wall time only. It is never a reclamation deadline. */
  readonly acquiredAt?: number
}

/** Complete payload published by this version of the backend. */
export interface OwnedWriterLockInfo extends WriterLockInfo {
  readonly processStart: string
  readonly ownerId: string
  readonly acquiredAt: number
}

/** Exact release credential retained by one backend generation. */
export interface WriterLockOwnership {
  readonly ownerId: string
  readonly processStart: string
}

export type WriterLockForeignReason = 'live' | 'unknown' | 'legacy' | 'invalid'

/** Acquisition result. `foreign` never implies that the holder is dsh. */
export type WriterLockOutcome =
  | { readonly kind: 'held'; readonly holder: OwnedWriterLockInfo }
  | {
    readonly kind: 'foreign'
    readonly path: string
    readonly holder?: WriterLockInfo
    readonly reason: WriterLockForeignReason
    readonly diagnostic?: string
  }

export interface AcquireWriterLockOptions {
  /** Stable for one backend generation; generated once per call by default. */
  readonly ownerId?: string
  readonly probeIdentity?: ProbeProcessIdentity
  /** Diagnostic clock only; no TTL or expiry decision consumes this value. */
  readonly now?: () => number
}

type LockSnapshot =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid'; readonly diagnostic: string }
  | { readonly kind: 'holder'; readonly holder: WriterLockInfo }

function isAcquiredAt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Parse conservative legacy/current shapes; everything else remains foreign. */
function parseHolder(raw: string): WriterLockInfo | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const candidate = parsed as Record<string, unknown>
  if (!Number.isSafeInteger(candidate.pid) || (candidate.pid as number) <= 0) return undefined

  const acquiredAt = candidate.acquiredAt
  if (acquiredAt !== undefined && !isAcquiredAt(acquiredAt)) return undefined
  const processStart = candidate.processStart
  const ownerId = candidate.ownerId
  if (processStart === undefined && ownerId === undefined) {
    return {
      pid: candidate.pid as number,
      ...acquiredAt === undefined ? {} : { acquiredAt },
    }
  }
  if (typeof processStart !== 'string' || processStart.length === 0
    || typeof ownerId !== 'string' || ownerId.length === 0
    || !isAcquiredAt(acquiredAt)) {
    return undefined
  }
  return { pid: candidate.pid as number, processStart, ownerId, acquiredAt }
}

/**
 * Read a lock without collapsing malformed/read-denied files into absence.
 * Only ENOENT is absent; every other condition blocks automatic reclamation.
 */
export async function readLockSnapshot(path: string): Promise<LockSnapshot> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return { kind: 'absent' }
    return {
      kind: 'invalid',
      diagnostic: `cannot read writer lock "${path}": ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  const holder = parseHolder(raw)
  return holder === undefined
    ? { kind: 'invalid', diagnostic: `writer lock "${path}" is malformed or has invalid identity fields` }
    : { kind: 'holder', holder }
}

/** Compatibility read helper; acquisition itself uses the richer snapshot. */
export async function readLockHolder(path: string): Promise<WriterLockInfo | undefined> {
  const snapshot = await readLockSnapshot(path)
  return snapshot.kind === 'holder' ? snapshot.holder : undefined
}

/** Complete acquisition identity used by the remove-if-unchanged guard. */
export function sameWriterLockHolder(a: WriterLockInfo, b: WriterLockInfo): boolean {
  return a.pid === b.pid
    && a.processStart === b.processStart
    && a.ownerId === b.ownerId
    && a.acquiredAt === b.acquiredAt
}

async function safeProbe(pid: number, probe: ProbeProcessIdentity): Promise<ProcessIdentityObservation> {
  try {
    const observed = await probe(pid)
    if (observed.pid !== pid) {
      return { kind: 'unknown', pid, diagnostic: `identity probe answered for pid ${observed.pid}, expected ${pid}` }
    }
    if (observed.kind === 'alive' && observed.processStart.length === 0) {
      return { kind: 'unknown', pid, diagnostic: 'identity probe returned an empty process-start token' }
    }
    return observed
  } catch (error) {
    return {
      kind: 'unknown',
      pid,
      diagnostic: `identity probe failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

type HolderClassification =
  | { readonly kind: 'self' }
  | { readonly kind: 'dead' | 'recycled'; readonly diagnostic: string }
  | { readonly kind: 'live' }
  | { readonly kind: 'unknown' | 'legacy'; readonly diagnostic: string }

async function classifyHolder(
  holder: WriterLockInfo,
  ownerId: string,
  probe: ProbeProcessIdentity,
): Promise<HolderClassification> {
  const observed = await safeProbe(holder.pid, probe)
  if (observed.kind === 'dead') return { kind: 'dead', diagnostic: observed.diagnostic }

  const legacy = holder.processStart === undefined || holder.ownerId === undefined
  if (observed.kind === 'unknown') {
    return legacy
      ? { kind: 'legacy', diagnostic: `legacy lock; ${observed.diagnostic}` }
      : { kind: 'unknown', diagnostic: observed.diagnostic }
  }
  // A live legacy pid is not enough to prove the original acquisition. Never
  // upgrade its payload with the CURRENT process start: that would legitimize a
  // recycled pid and defeat the entire identity protocol.
  if (legacy) {
    return { kind: 'legacy', diagnostic: 'legacy lock has no processStart/ownerId pair to compare' }
  }
  if (observed.processStart !== holder.processStart) {
    return {
      kind: 'recycled',
      diagnostic: 'the pid exists but its exact process-start token differs (pid reuse)',
    }
  }
  if (holder.processStart.startsWith('darwin-ps-lstart:')
    && (holder.pid !== process.pid || holder.ownerId !== ownerId)) {
    return {
      kind: 'unknown',
      diagnostic: 'macOS ps lstart has second precision; a same-second pid reuse cannot be excluded',
    }
  }
  if (holder.pid === process.pid && holder.ownerId === ownerId) return { kind: 'self' }
  return { kind: 'live' }
}

type RemovalResult = 'removed' | 'absent' | 'changed' | 'invalid'

/** Re-read every ownership field before removing the probed lock. */
async function removeIfUnchanged(path: string, expected: WriterLockInfo): Promise<RemovalResult> {
  const latest = await readLockSnapshot(path)
  if (latest.kind === 'absent') return 'absent'
  if (latest.kind === 'invalid') return 'invalid'
  if (!sameWriterLockHolder(latest.holder, expected)) return 'changed'
  await rm(path, { force: true })
  return 'removed'
}

function foreign(
  path: string,
  reason: WriterLockForeignReason,
  holder?: WriterLockInfo,
  diagnostic?: string,
): WriterLockOutcome {
  return {
    kind: 'foreign',
    path,
    reason,
    ...holder === undefined ? {} : { holder },
    ...diagnostic === undefined ? {} : { diagnostic },
  }
}

/**
 * Acquire one directory's writer lock. A matching live token blocks at ANY age;
 * a token mismatch is recyclable; legacy/unknown/malformed locks never expire.
 * Self acquisition additionally requires the same ownerId, not merely the pid.
 */
export async function acquireWriterLock(
  dir: string,
  options: AcquireWriterLockOptions = {},
): Promise<WriterLockOutcome> {
  const path = join(dir, LOCK_FILENAME)
  const probe = options.probeIdentity ?? probeProcessIdentity
  const ownerId = options.ownerId ?? randomUUID()
  if (ownerId.length === 0) throw new Error(`cannot acquire writer lock "${path}" with an empty ownerId`)

  // Even this process uses its real native identity. Koffi pseudo-handles are
  // deliberately avoided, and unsupported platforms fail before publishing.
  const self = await safeProbe(process.pid, probe)
  if (self.kind !== 'alive') {
    throw new Error(
      `cannot acquire writer lock "${path}": this process has no verifiable start identity `
      + `(${self.kind}: ${self.diagnostic}); refusing to publish an unverifiable lock`,
    )
  }
  const acquiredAt = (options.now ?? Date.now)()
  if (!isAcquiredAt(acquiredAt)) {
    throw new Error(`cannot acquire writer lock "${path}" with invalid acquiredAt ${String(acquiredAt)}`)
  }
  const payload: OwnedWriterLockInfo = {
    pid: process.pid,
    processStart: self.processStart,
    ownerId,
    acquiredAt,
  }

  for (let attempt = 0; attempt < MAX_LOCK_TRANSITIONS; attempt++) {
    const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    const handle = await open(tmp, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(payload))
      await handle.sync()
    } finally {
      await handle.close()
    }
    try {
      try {
        await link(tmp, path)
        return { kind: 'held', holder: payload }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }

      const snapshot = await readLockSnapshot(path)
      if (snapshot.kind === 'absent') continue
      if (snapshot.kind === 'invalid') return foreign(path, 'invalid', undefined, snapshot.diagnostic)
      const holder = snapshot.holder
      const classification = await classifyHolder(holder, ownerId, probe)
      if (classification.kind === 'self') {
        return { kind: 'held', holder: holder as OwnedWriterLockInfo }
      }
      if (classification.kind === 'live') return foreign(path, 'live', holder)
      if (classification.kind === 'unknown' || classification.kind === 'legacy') {
        return foreign(path, classification.kind, holder, classification.diagnostic)
      }
      // Only conclusive dead pid or exact token mismatch reaches removal. A
      // changed/absent winner is reclassified on the next atomic-link pass.
      await removeIfUnchanged(path, holder)
    } finally {
      await rm(tmp, { force: true })
    }
  }

  const latest = await readLockSnapshot(path)
  if (latest.kind === 'invalid') return foreign(path, 'invalid', undefined, latest.diagnostic)
  return foreign(
    path,
    'unknown',
    latest.kind === 'holder' ? latest.holder : undefined,
    'writer lock changed repeatedly during acquisition; no unverified holder was removed',
  )
}

/**
 * Release only the exact backend generation named by `ownership`. Bare pid,
 * legacy locks, malformed locks and a same-pid/different-owner acquisition are
 * all left untouched. The complete holder is re-read immediately before rm.
 */
export async function releaseWriterLock(dir: string, ownership: WriterLockOwnership): Promise<void> {
  const path = join(dir, LOCK_FILENAME)
  const snapshot = await readLockSnapshot(path)
  if (snapshot.kind !== 'holder') return
  const holder = snapshot.holder
  if (holder.pid !== process.pid
    || holder.ownerId !== ownership.ownerId
    || holder.processStart !== ownership.processStart) {
    return
  }
  await removeIfUnchanged(path, holder)
}

export type ReclaimSkipReason =
  | 'absent'
  | 'live-holder'
  | 'owner-unknown'
  | 'legacy-holder'
  | 'invalid-holder'

/** One boot-sweep result; reclaimed means removed, NEVER acquired by sweep. */
export type ReclaimOutcome =
  | { readonly kind: 'reclaimed'; readonly dir: string; readonly holderPid: number }
  | {
    readonly kind: 'skipped'
    readonly dir: string
    readonly reason: ReclaimSkipReason
    readonly holderPid?: number
    readonly diagnostic?: string
  }

function skipped(
  dir: string,
  reason: ReclaimSkipReason,
  holder?: WriterLockInfo,
  diagnostic?: string,
): ReclaimOutcome {
  return {
    kind: 'skipped',
    dir,
    reason,
    ...holder === undefined ? {} : { holderPid: holder.pid },
    ...diagnostic === undefined ? {} : { diagnostic },
  }
}

/**
 * Remove confirmed-dead/recycled locks under root without acquiring any lock.
 * Live, legacy, unknown and malformed holders retain their exact bytes. When a
 * probed holder changes, the new holder is classified instead of deleted.
 */
export async function reclaimDeadWriterLocksAcrossRoot(
  root: string,
  probeIdentity: ProbeProcessIdentity = probeProcessIdentity,
): Promise<ReclaimOutcome[]> {
  const out: ReclaimOutcome[] = []
  let projectDirs: string[]
  try {
    const entries = await readdir(root, { withFileTypes: true })
    projectDirs = entries.filter(entry => entry.isDirectory()).map(entry => join(root, entry.name))
  } catch {
    return out
  }

  for (const project of projectDirs) {
    let sessionDirs: string[]
    try {
      const entries = await readdir(project, { withFileTypes: true })
      sessionDirs = entries.filter(entry => entry.isDirectory()).map(entry => join(project, entry.name))
    } catch {
      continue
    }
    for (const dir of sessionDirs) {
      const path = join(dir, LOCK_FILENAME)
      let outcome: ReclaimOutcome | undefined
      for (let attempt = 0; attempt < MAX_LOCK_TRANSITIONS && outcome === undefined; attempt++) {
        const snapshot = await readLockSnapshot(path)
        if (snapshot.kind === 'absent') {
          outcome = skipped(dir, 'absent')
          break
        }
        if (snapshot.kind === 'invalid') {
          outcome = skipped(dir, 'invalid-holder', undefined, snapshot.diagnostic)
          break
        }
        const holder = snapshot.holder
        // No acquisition owner participates in sweeping: self is just a live
        // holder here. Supplying a fresh id cannot turn a matching pid into self.
        const classification = await classifyHolder(holder, randomUUID(), probeIdentity)
        if (classification.kind === 'live' || classification.kind === 'self') {
          outcome = skipped(dir, 'live-holder', holder)
        } else if (classification.kind === 'unknown') {
          outcome = skipped(dir, 'owner-unknown', holder, classification.diagnostic)
        } else if (classification.kind === 'legacy') {
          outcome = skipped(dir, 'legacy-holder', holder, classification.diagnostic)
        } else {
          const removal = await removeIfUnchanged(path, holder)
          if (removal === 'removed') outcome = { kind: 'reclaimed', dir, holderPid: holder.pid }
          // absent means another actor cleaned it; changed/invalid are read and
          // classified afresh rather than reported as this sweep's reclamation.
          if (removal === 'absent') outcome = skipped(dir, 'absent')
        }
      }
      out.push(outcome ?? skipped(
        dir,
        'owner-unknown',
        undefined,
        'writer lock changed repeatedly during boot sweep; no new holder was removed',
      ))
    }
  }
  return out
}
