/**
 * Windows durable namespace helpers for the JSONL backend.
 *
 * POSIX publishes a newly-created log by creating a directory entry and then
 * fsyncing the parent directory. Windows does not expose that parent-directory
 * fsync contract through Node, so the Windows path uses the native durable
 * namespace primitive instead: create a staging object in the target directory
 * and publish it with `MoveFileExW(..., MOVEFILE_WRITE_THROUGH)` without
 * replacement or cross-volume copy fallback.
 *
 * @module dsh-session-persistence-jsonl/win32
 */

import { mkdtemp, rm, stat } from 'node:fs/promises'
import { join, parse, resolve, toNamespacedPath } from 'node:path'

type MoveFileExW = (existing: string, replacement: string, flags: number) => number
type GetLastError = () => number
type NativeProcessHandle = bigint
type OpenProcess = (desiredAccess: number, inheritHandle: number, pid: number) => NativeProcessHandle | null
type GetProcessTimes = (
  process: NativeProcessHandle,
  creationTime: Buffer,
  exitTime: Buffer,
  kernelTime: Buffer,
  userTime: Buffer,
) => number
type CloseHandle = (handle: NativeProcessHandle) => number

interface Win32Bindings {
  moveFileExW: MoveFileExW
  getLastError: GetLastError
  openProcess: OpenProcess
  getProcessTimes: GetProcessTimes
  closeHandle: CloseHandle
}

/** Native OpenProcess/GetProcessTimes failure with its exact Win32 evidence. */
export class Win32ProcessStartError extends Error {
  constructor(
    readonly syscall: 'OpenProcess' | 'GetProcessTimes' | 'CloseHandle',
    readonly win32Code: number,
    readonly pid: number,
  ) {
    super(`${syscall} failed for pid ${pid} (Win32 ${win32Code})`)
    this.name = 'Win32ProcessStartError'
  }
}

interface Win32ErrnoException extends NodeJS.ErrnoException {
  win32Code: number
  dest: string
}

const MOVEFILE_WRITE_THROUGH = 0x00000008
const PROCESS_QUERY_LIMITED_INFORMATION = 0x00001000
const ERROR_FILE_NOT_FOUND = 2
const ERROR_PATH_NOT_FOUND = 3
const ERROR_ACCESS_DENIED = 5
const ERROR_NOT_SAME_DEVICE = 17
const ERROR_FILE_EXISTS = 80
const ERROR_INVALID_NAME = 123
const ERROR_ALREADY_EXISTS = 183

let bindings: Win32Bindings | undefined

/** Load the small Win32 API lazily so non-Windows processes never load Koffi. */
async function win32(): Promise<Win32Bindings> {
  if (bindings !== undefined) return bindings
  const koffi = (await import('koffi')).default
  const kernel32 = koffi.load('kernel32.dll')
  bindings = {
    moveFileExW: kernel32.func('__stdcall', 'MoveFileExW', 'int', ['str16', 'str16', 'uint']) as MoveFileExW,
    getLastError: kernel32.func('__stdcall', 'GetLastError', 'uint', []) as GetLastError,
    openProcess: kernel32.func(
      '__stdcall', 'OpenProcess', 'void *', ['uint32', 'int', 'uint32'],
    ) as OpenProcess,
    getProcessTimes: kernel32.func(
      '__stdcall', 'GetProcessTimes', 'int', ['void *', 'void *', 'void *', 'void *', 'void *'],
    ) as GetProcessTimes,
    closeHandle: kernel32.func('__stdcall', 'CloseHandle', 'int', ['void *']) as CloseHandle,
  }
  return bindings
}

function errnoCode(win32Code: number): string {
  switch (win32Code) {
    case ERROR_FILE_NOT_FOUND:
    case ERROR_PATH_NOT_FOUND:
      return 'ENOENT'
    case ERROR_ACCESS_DENIED:
      return 'EACCES'
    case ERROR_NOT_SAME_DEVICE:
      return 'EXDEV'
    case ERROR_FILE_EXISTS:
    case ERROR_ALREADY_EXISTS:
      return 'EEXIST'
    case ERROR_INVALID_NAME:
      return 'EINVAL'
    default:
      return 'EIO'
  }
}

function win32Error(syscall: string, win32Code: number, path: string, dest: string): Win32ErrnoException {
  const code = errnoCode(win32Code)
  const error = new Error(`${syscall} ${code} (Win32 ${win32Code}): ${path} -> ${dest}`) as Win32ErrnoException
  error.code = code
  error.errno = win32Code
  error.syscall = syscall
  error.path = path
  error.dest = dest
  error.win32Code = win32Code
  return error
}

/**
 * Read a process creation FILETIME through a real OpenProcess handle.
 * Four eight-byte buffers match the four LPFILETIME ABI arguments; creation
 * uses two uint32 reads and bigint assembly, so no 64-bit bit passes through a
 * JavaScript number. The handle is closed on success and every failure path.
 */
export async function readWin32ProcessStart(pid: number): Promise<string> {
  const api = await win32()
  const processHandle = api.openProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
  if (processHandle === null || processHandle === 0n) {
    throw new Win32ProcessStartError('OpenProcess', api.getLastError(), pid)
  }

  let failure: unknown
  try {
    const creationTime = Buffer.alloc(8)
    const exitTime = Buffer.alloc(8)
    const kernelTime = Buffer.alloc(8)
    const userTime = Buffer.alloc(8)
    if (api.getProcessTimes(processHandle, creationTime, exitTime, kernelTime, userTime) === 0) {
      throw new Win32ProcessStartError('GetProcessTimes', api.getLastError(), pid)
    }
    const filetime = (BigInt(creationTime.readUInt32LE(4)) << 32n)
      | BigInt(creationTime.readUInt32LE(0))
    if (filetime === 0n) throw new Win32ProcessStartError('GetProcessTimes', 0, pid)
    return `win32-filetime:${filetime.toString()}`
  } catch (error) {
    failure = error
    throw error
  } finally {
    if (api.closeHandle(processHandle) === 0) {
      const closeError = new Win32ProcessStartError('CloseHandle', api.getLastError(), pid)
      if (failure !== undefined) {
        throw new AggregateError([failure, closeError], `failed to read and close process identity for pid ${pid}`)
      }
      throw closeError
    }
  }
}

function isENOENT(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

function isEEXIST(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'EEXIST'
}

async function assertDirectory(path: string): Promise<boolean> {
  try {
    // A bare drive root is already short, and Node rejects its extended-length
    // spelling as EISDIR. Descendants retain the namespace for long-path probes.
    const probe = path === parse(path).root ? path : toNamespacedPath(path)
    const info = await stat(probe)
    if (info.isDirectory()) return true
    const error = new Error(`path exists but is not a directory: ${path}`) as NodeJS.ErrnoException
    error.code = 'ENOTDIR'
    error.path = path
    throw error
  } catch (error) {
    if (isENOENT(error)) return false
    throw error
  }
}

/**
 * Publish `existing` at `replacement` with Windows write-through rename
 * semantics. The destination must not already exist; the move must stay within
 * the volume (no copy fallback flag is set).
 * @param existing - the synced staging path to move.
 * @param replacement - the final path, which must not already exist.
 */
export async function publishNewFileWin32(existing: string, replacement: string): Promise<void> {
  const api = await win32()
  const ok = api.moveFileExW(toNamespacedPath(existing), toNamespacedPath(replacement), MOVEFILE_WRITE_THROUGH)
  if (ok === 0) throw win32Error('MoveFileExW', api.getLastError(), existing, replacement)
}

/**
 * Create `target` and its missing ancestors with durable Windows namespace
 * publication. Each missing directory is first created as a random staging
 * sibling, then moved to its final name with `MOVEFILE_WRITE_THROUGH`; races
 * with another creator are accepted only after verifying the winner is a
 * directory.
 * @param target - the absolute directory path to create durably when absent.
 */
export async function ensureDurableDirectoryWin32(target: string): Promise<void> {
  const absolute = resolve(target)
  const root = parse(absolute).root
  await assertDirectory(root)

  const segments = absolute.slice(root.length).split(/[\\/]+/).filter(part => part.length > 0)
  let current = root
  for (const segment of segments) {
    const next = join(current, segment)
    if (!await assertDirectory(next)) await createLeafDirectoryWin32(current, next)
    current = next
  }
}

async function createLeafDirectoryWin32(parent: string, target: string): Promise<void> {
  // Keep the staging component independent of the target basename so a legal
  // 255-byte target component does not make mkdtemp's sibling name too long.
  const staging = await mkdtemp(toNamespacedPath(join(parent, '.dsh-mkdir-')))
  try {
    await publishNewFileWin32(staging, target)
  } catch (error) {
    await rm(staging, { recursive: true, force: true })
    if (isEEXIST(error) && await assertDirectory(target)) return
    throw error
  }
}
