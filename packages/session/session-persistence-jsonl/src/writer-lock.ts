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
 * @module dsh-session-persistence-jsonl/writer-lock
 */

import { link, open, readFile, rm } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

/** Payload published inside `.writer.lock`. */
export interface WriterLockInfo {
  /** Owning process id; liveness is probed with `process.kill(pid, 0)`. */
  pid: number
  /** Acquisition wall time (diagnostics only). */
  acquiredAt: number
}

/** Acquisition result: this process holds the lock, or a live foreigner does. */
export type WriterLockOutcome =
  | { kind: 'held' }
  | { kind: 'foreign'; holder: WriterLockInfo }

const LOCK_FILENAME = '.writer.lock'

/** Best-effort liveness probe: ESRCH means dead, EPERM means alive-but-foreign. */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Read and parse the published lock payload; garbage counts as absent. */
async function readLockHolder(path: string): Promise<WriterLockInfo | undefined> {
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
 * Try to become the writer of one session directory. A live foreign holder
 * wins; a dead or unparsable remnant is removed and acquisition retried once.
 * @param dir - the session directory that owns the log file.
 */
export async function acquireWriterLock(dir: string): Promise<WriterLockOutcome> {
  const path = join(dir, LOCK_FILENAME)
  for (let attempt = 0; attempt < 2; attempt++) {
    const payload: WriterLockInfo = { pid: process.pid, acquiredAt: Date.now() }
    const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    const handle = await open(tmp, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(payload))
      await handle.sync()
    } finally {
      await handle.close()
    }
    try {
      // link() fails with EEXIST when the lock already exists: complete-payload
      // publish without ever overwriting a live holder's file.
      await link(tmp, path)
      return { kind: 'held' }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const holder = await readLockHolder(path)
      if (holder !== undefined && holder.pid !== process.pid && isProcessAlive(holder.pid)) {
        return { kind: 'foreign', holder }
      }
      // Dead holder, same-pid remnant (crashed generation), or corrupt payload:
      // reclaim and retry the publish once.
      await rm(path, { force: true })
    } finally {
      await rm(tmp, { force: true })
    }
  }
  // Two reclamation attempts in a row collided with another acquirer: report
  // whoever currently holds it (or a placeholder when it vanished again).
  return { kind: 'foreign', holder: (await readLockHolder(path)) ?? { pid: -1, acquiredAt: 0 } }
}

/**
 * Release the lock only when this process published it. Foreign and remnant
 * locks are left untouched (reclamation is the acquirer's job).
 * @param dir - the session directory that owns the log file.
 */
export async function releaseWriterLock(dir: string): Promise<void> {
  const path = join(dir, LOCK_FILENAME)
  const holder = await readLockHolder(path)
  if (holder !== undefined && holder.pid === process.pid) {
    await rm(path, { force: true })
  }
}
