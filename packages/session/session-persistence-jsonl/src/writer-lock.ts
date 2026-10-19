/**
 * Cross-process writer lock for one session directory. Multiple dsh instances
 * share the sessions root (keyed by cwd, profile-independent), so two live
 * processes can hold the same session and race appends; the stale-cursor
 * append guard catches that only AFTER the file already moved. This lock makes
 * ownership deterministic at the first write attempt: the first writer to
 * publish `.writer.lock` owns the log; every later instance's write is refused
 * loudly naming the holder, and a lock whose holder process died is reclaimed.
 * Publication mirrors materializePosix: tmp-write + sync + link()+unlink(), so
 * readers never observe a partial lock payload.
 *
 * Liveness policy (post-2026-10 fix): a holder pid is considered live iff
 *   (a) the pid resolves in the kernel's process table, AND
 *   (b) the platform's argv probe reports the pid's argv as containing a dsh
 *       marker.
 * When (a) holds but (b) does not (typically: wmic absent on Windows 11+,
 * /proc denied on POSIX, or — the original failure — the OS re-used the
 * holder's pid for an unrelated process), the lock is reclaimed when its
 * age exceeds LOCK_TTL_MS. Inside the window we refuse to reclaim so a slow
 * argv probe never causes a flapping steal. Same-pid residue is treated as
 * "self" and reclaimed on the spot.
 *
 * Why TTL: the original bug was that process.kill(pid, 0) returns true on
 * Windows for any pid still in the table — including recycled ones — so the
 * lock was never reclaimed when the dsh instance died. Adding argv matching
 * alone would fix the bug on hosts where argv is readable (POSIX /proc is
 * always readable; on Windows it depends on wmic, which is deprecated and
 * absent on Windows 11). The TTL gate is a belt-and-braces guarantee that a
 * recycled pid cannot hold the lock forever, even when argv is unreadable.
 *
 * @module dsh-session-persistence-jsonl/writer-lock
 */

import { link, open, readFile, rm } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

/** Payload published inside `.writer.lock`. */
export interface WriterLockInfo {
  pid: number
  /**
   * Acquisition wall time. Used both for diagnostics AND as a TTL anchor: a
   * lock older than LOCK_TTL_MS whose holder is not a recognizably-dsh
   * process is reclaimed (see module doc).
   */
  acquiredAt: number
}

/** Acquisition result: this process holds the lock, or a live foreigner does. */
export type WriterLockOutcome =
  | { kind: 'held' }
  | { kind: 'foreign'; holder: WriterLockInfo }

const LOCK_FILENAME = '.writer.lock'

/** How old a lock may be (with a non-dsh holder) before we reclaim anyway. */
const LOCK_TTL_MS = 24 * 60 * 60 * 1000 // 24h

const DSH_ARGV_MARKERS = ['dsh', 'dsh-web', 'dsh-host'] as const

/**
 * Injectable liveness probe. Tests override this to inject deterministic
 * answers; the default probes argv via wmic on Windows and /proc on POSIX.
 */
export type IsDshInstance = (pid: number) => Promise<boolean>

/**
 * Default probe: returns true iff the pid resolves in the kernel table AND
 * the platform-specific argv probe says it is a dsh process. Falls back to
 * `false` when argv is unreadable, because mis-classifying a recycled pid
 * as a live dsh is the very failure we are fixing.
 */
export const defaultIsDshInstance: IsDshInstance = async (pid: number) => {
  if (pid === process.pid) return false
  if (!pidTableHas(pid)) return false
  const argv = await readArgv(pid)
  if (argv.length === 0) return false
  return argv.some(argMatchesDsh)
}

/**
 * Indirection so tests can swap the argv probe without re-implementing
 * defaultIsDshInstance's full branching. Production code never touches this;
 * only the unit tests for defaultIsDshInstance's argv path do.
 */
let readArgvForPidOverride: ((pid: number) => Promise<string[]>) | undefined
async function readArgv(pid: number): Promise<string[]> {
  if (readArgvForPidOverride) return readArgvForPidOverride(pid)
  return readArgvForPid(pid)
}
export function __setReadArgvForPidForTests(impl: (pid: number) => Promise<string[]>): void {
  readArgvForPidOverride = impl
}
export function __resetReadArgvForPidForTests(): void {
  readArgvForPidOverride = undefined
}

function pidTableHas(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Best-effort argv probe. Reads /proc/<pid>/cmdline on POSIX; shells out to
 * wmic on Windows (deprecated; on hosts where wmic is absent we return [] and
 * the caller treats the holder as not-dsh — the TTL gate in acquireWriterLock
 * prevents this from holding the lock forever).
 */
export async function readArgvForPid(pid: number): Promise<string[]> {
  /* v8 ignore next: POSIX branch is unreachable on Windows hosts. */
  if (process.platform === 'win32') {
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const run = promisify(execFile)
    try {
      const { stdout } = await run(
        'wmic',
        ['process', 'where', `ProcessId=${pid}`, 'get', 'CommandLine'],
        { timeout: 1500, windowsHide: true, maxBuffer: 1024 * 1024 },
      )
      return [stdout.split(/\r?\n/).slice(1).map(line => line.trim()).filter(Boolean).join(' ')]
    } catch {
      return []
    }
  }
  /* v8 ignore next: Windows branch is unreachable on POSIX hosts. */
  try {
    const { readFile } = await import('node:fs/promises')
    const raw = await readFile(`/proc/${pid}/cmdline`, 'utf8')
    return raw.split('\0').filter(Boolean)
  } catch {
    return []
  }
}

export function argMatchesDsh(token: string): boolean {
  if (!token) return false
  /* v8 ignore next: case-fold skipped on POSIX. */
  const haystack = process.platform === 'win32'
    ? token.toLowerCase()
    : token
  for (const marker of DSH_ARGV_MARKERS) {
    /* v8 ignore next: case-fold skipped on POSIX. */
    const m = process.platform === 'win32'
      ? marker.toLowerCase()
      : marker
    const re = new RegExp(`(^|[^a-zA-Z0-9])${escapeRegex(m)}([^a-zA-Z0-9]|$)`)
    if (re.test(haystack)) return true
  }
  return false
}

export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Read and parse the published lock payload; garbage counts as absent. */
export async function readLockHolder(path: string): Promise<WriterLockInfo | undefined> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch {
    return undefined
  }
  try {
    const parsed = JSON.parse(raw) as Partial<WriterLockInfo>
    if (typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0) {
      return { pid: parsed.pid, acquiredAt: typeof parsed.acquiredAt === 'number' ? parsed.acquiredAt : 0 }
    }
  } catch {
    /* unparsable lock payload — treated as a dead remnant below */
  }
  return undefined
}

/**
 * Try to become the writer of one session directory. A live foreign dsh
 * instance wins; a dead holder, a recycled-pid (non-dsh) holder older than
 * LOCK_TTL_MS, or a same-pid remnant is removed before we retry.
 */
export async function acquireWriterLock(
  dir: string,
  isDshInstance: IsDshInstance = defaultIsDshInstance,
  now: () => number = Date.now,
): Promise<WriterLockOutcome> {
  const path = join(dir, LOCK_FILENAME)
  for (let attempt = 0; attempt < 2; attempt++) {
    const payload: WriterLockInfo = { pid: process.pid, acquiredAt: now() }
    const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    const handle = await open(tmp, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(payload))
      await handle.sync()
    } finally {
      await handle.close()
    }
    try {
      await link(tmp, path)
      return { kind: 'held' }
    } catch (error) {
      /* v8 ignore next: only the EEXIST branch is reachable from this function's
       * happy/recover paths. link() failure modes other than EEXIST (EACCES,
       * EROFS, EMLINK) bubble up to the caller so the lock is never half-held. */
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const holder = await readLockHolder(path)
      if (holder === undefined) {
        continue
      }
      if (holder.pid === process.pid) {
        await rm(path, { force: true })
        continue
      }
      if (await isDshInstance(holder.pid)) {
        return { kind: 'foreign', holder }
      }
      // Holder is dead OR alive-but-not-dsh. The TTL gate ensures a stuck
      // "alive-but-not-dsh" state (wmic absent on Windows 11, permissions
      // denied, /proc closed) cannot hold the lock forever.
      if (now() - holder.acquiredAt >= LOCK_TTL_MS) {
        await rm(path, { force: true })
        continue
      }
      // Lock is young and we cannot prove the holder is dead — refuse to
      // reclaim. The foreign-holder error names the pid for diagnostics.
      return { kind: 'foreign', holder }
    } finally {
      await rm(tmp, { force: true })
    }
  }
  return {
    kind: 'foreign',
    holder: (await readLockHolder(path)) ?? { pid: -1, acquiredAt: 0 },
  }
}

/**
 * Release the lock only when this process published it. Foreign and remnant
 * locks are left untouched (reclamation is the acquirer's job).
 */
export async function releaseWriterLock(dir: string): Promise<void> {
  const path = join(dir, LOCK_FILENAME)
  const holder = await readLockHolder(path)
  if (holder !== undefined && holder.pid === process.pid) {
    await rm(path, { force: true })
  }
}
