/**
 * Exact-enough process birth identity for writer-lock ownership.
 *
 * A pid alone is reusable and therefore cannot prove that a lock holder is the
 * process which acquired it. The tokens produced here are opaque, platform-
 * qualified strings: callers compare them verbatim and never coerce them to a
 * JavaScript number. Every ambiguous read is `unknown`, never `dead`.
 *
 * @module dsh-session-persistence-jsonl/process-identity
 */

import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { readWin32ProcessStart, Win32ProcessStartError } from './win32.ts'

/** Opaque process-start token. Its representation is platform-private. */
export type ProcessStart = string

/** Fail-closed result of inspecting one pid. */
export type ProcessIdentityObservation =
  | { readonly kind: 'alive'; readonly pid: number; readonly processStart: ProcessStart }
  | { readonly kind: 'dead'; readonly pid: number; readonly diagnostic: string }
  | { readonly kind: 'unknown'; readonly pid: number; readonly diagnostic: string }

/** Injectable process probe used by lock acquisition and boot sweeping. */
export type ProbeProcessIdentity = (pid: number) => Promise<ProcessIdentityObservation>

type ReadTextFile = (path: string) => Promise<string>
type ReadWindowsProcessStart = (pid: number) => Promise<string>
type RunMacPs = (pid: number) => Promise<{ stdout: string; stderr: string }>

/** Platform seams kept explicit so parser and failure tests need no host spoofing. */
export interface ProcessIdentityDependencies {
  readonly readTextFile?: ReadTextFile
  readonly readWindowsProcessStart?: ReadWindowsProcessStart
  readonly runMacPs?: RunMacPs
}

const runExecFile = promisify(execFile)
const ERROR_INVALID_PARAMETER = 87

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code
}

function diagnostic(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function alive(pid: number, processStart: string): ProcessIdentityObservation {
  if (processStart.length === 0) {
    return { kind: 'unknown', pid, diagnostic: 'the platform returned an empty process-start token' }
  }
  return { kind: 'alive', pid, processStart }
}

/**
 * Parse `/proc/<pid>/stat` without being confused by spaces or `)` in comm.
 * The closing parenthesis is the LAST one; starttime is field 22, while the
 * first item after comm is field 3 (state).
 */
export function parseLinuxProcStat(raw: string): { state: string; startTicks: string } | undefined {
  const close = raw.lastIndexOf(')')
  if (close < 0 || !/^\d+\s+\(/.test(raw)) return undefined
  const fields = raw.slice(close + 1).trim().split(/\s+/)
  const state = fields[0]
  const startTicks = fields[19]
  if (state === undefined || startTicks === undefined || !/^\d+$/.test(startTicks)) return undefined
  return { state, startTicks }
}

/** Extract the system boot time without converting it to a lossy number. */
export function parseLinuxBootTime(raw: string): string | undefined {
  const match = /^btime\s+(\d+)\s*$/m.exec(raw)
  return match?.[1]
}

/** Normalize the fixed-width ps lstart rendering into a stable opaque value. */
export function normalizeMacProcessStart(raw: string): string | undefined {
  const value = raw.trim().replace(/\s+/g, ' ')
  return value.length === 0 ? undefined : `darwin-ps-lstart:${value}`
}

async function probeWindows(
  pid: number,
  readStart: ReadWindowsProcessStart,
): Promise<ProcessIdentityObservation> {
  try {
    return alive(pid, await readStart(pid))
  } catch (error) {
    // OpenProcess(ERROR_INVALID_PARAMETER) is Windows' definitive no-such-pid
    // answer. Access denied, native loading faults and GetProcessTimes failures
    // are all unknown; none of them authorize lock reclamation.
    if (error instanceof Win32ProcessStartError
      && error.syscall === 'OpenProcess'
      && error.win32Code === ERROR_INVALID_PARAMETER) {
      return { kind: 'dead', pid, diagnostic: error.message }
    }
    return { kind: 'unknown', pid, diagnostic: diagnostic(error) }
  }
}

async function probeLinux(
  pid: number,
  readTextFile: ReadTextFile,
): Promise<ProcessIdentityObservation> {
  let stat: string
  try {
    stat = await readTextFile(`/proc/${pid}/stat`)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return { kind: 'dead', pid, diagnostic: `/proc/${pid}/stat does not exist` }
    }
    return { kind: 'unknown', pid, diagnostic: diagnostic(error) }
  }

  const parsed = parseLinuxProcStat(stat)
  if (parsed === undefined) {
    return { kind: 'unknown', pid, diagnostic: `/proc/${pid}/stat has an unparseable layout` }
  }
  // Zombie/dead process states have no executing writer left. This is the
  // documented Linux equivalent of an exited process, not an argv heuristic.
  if (parsed.state === 'Z' || parsed.state === 'X' || parsed.state === 'x') {
    return { kind: 'dead', pid, diagnostic: `process state ${parsed.state} is dead` }
  }

  let procStat: string
  try {
    procStat = await readTextFile('/proc/stat')
  } catch (error) {
    return { kind: 'unknown', pid, diagnostic: diagnostic(error) }
  }
  const bootTime = parseLinuxBootTime(procStat)
  if (bootTime === undefined) {
    return { kind: 'unknown', pid, diagnostic: '/proc/stat has no valid btime record' }
  }
  return alive(pid, `linux-proc-btime:${bootTime}:start-ticks:${parsed.startTicks}`)
}

async function probeMac(pid: number, runPs: RunMacPs): Promise<ProcessIdentityObservation> {
  try {
    const { stdout } = await runPs(pid)
    const processStart = normalizeMacProcessStart(stdout)
    if (processStart === undefined) {
      return { kind: 'dead', pid, diagnostic: '/bin/ps returned no process for the requested pid' }
    }
    // lstart has second-level precision. A matching token therefore cannot
    // rule out a same-second pid reuse; the lock layer classifies that case as
    // unknown for a foreign holder and never as permission to steal.
    return alive(pid, processStart)
  } catch (error) {
    const candidate = error as {
      readonly code?: unknown
      readonly stdout?: string
      readonly stderr?: string
    }
    // macOS ps exits 1 with no selected row for an absent pid. A spawn failure,
    // usage error, timeout, or diagnostic output is not conclusive death.
    if (candidate.code === 1
      && (candidate.stdout ?? '').trim().length === 0
      && (candidate.stderr ?? '').trim().length === 0) {
      return { kind: 'dead', pid, diagnostic: '/bin/ps reported no matching process' }
    }
    return { kind: 'unknown', pid, diagnostic: diagnostic(error) }
  }
}

/**
 * Inspect a process using the host platform's native identity source.
 * Unsupported platforms and every non-conclusive failure return `unknown`.
 */
export async function probeProcessIdentity(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  dependencies: ProcessIdentityDependencies = {},
): Promise<ProcessIdentityObservation> {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return { kind: 'unknown', pid, diagnostic: `invalid pid ${String(pid)}` }
  }
  if (platform === 'win32') {
    return probeWindows(pid, dependencies.readWindowsProcessStart ?? readWin32ProcessStart)
  }
  if (platform === 'linux') {
    return probeLinux(pid, dependencies.readTextFile ?? (path => readFile(path, 'utf8')))
  }
  if (platform === 'darwin') {
    return probeMac(pid, dependencies.runMacPs ?? (async (pidToRead) => {
      const result = await runExecFile(
        '/bin/ps',
        ['-o', 'lstart=', '-p', String(pidToRead)],
        { encoding: 'utf8', timeout: 1500, windowsHide: true },
      )
      return { stdout: result.stdout, stderr: result.stderr }
    }))
  }
  return { kind: 'unknown', pid, diagnostic: `process identity is unsupported on ${platform}` }
}
