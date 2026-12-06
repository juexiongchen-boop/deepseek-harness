/** Exclusive mutation of an existing transcript without a lock file. */
import { open } from 'node:fs/promises'
import { toNamespacedPath } from 'node:path'

const LOCK_EXCLUSIVE_NONBLOCKING = 6
const GENERIC_WRITE = 0x40000000
const SHARE_READ_WRITE_DELETE = 7
const OPEN_EXISTING = 3
const LOCKFILE_EXCLUSIVE_FAIL_IMMEDIATELY = 3

// Reserve one byte beyond Node's safe integer file offsets so other handles
// can continue to read and write the actual transcript bytes.
const LOCK_OFFSET_HIGH = 0x7fff_ffff

type CreateFile = (
  path: string, access: number, share: number, security: null, disposition: number, flags: number, template: null,
) => number | bigint

async function windowsBindings() {
  const { default: koffi } = await import('koffi')
  const kernel32 = koffi.load('kernel32.dll')
  return {
    createFile: kernel32.func(
      '__stdcall', 'CreateFileW', 'intptr_t', ['str16', 'uint', 'uint', 'void *', 'uint', 'uint', 'void *'],
    ) as CreateFile,
    lockFile: kernel32.func('__stdcall', 'LockFileEx', 'int', ['intptr_t', 'uint', 'uint', 'uint', 'uint', 'void *']),
    closeHandle: kernel32.func('__stdcall', 'CloseHandle', 'int', ['intptr_t']),
    getLastError: kernel32.func('__stdcall', 'GetLastError', 'uint', []) as () => number,
  }
}

async function posixBindings() {
  const { default: koffi } = await import('koffi')
  return { flock: koffi.load(null).func('int flock(int, int)'), errno: koffi.errno }
}

let windows: ReturnType<typeof windowsBindings> | undefined
let posix: ReturnType<typeof posixBindings> | undefined

/**
 * Hold an OS lock during the mutation. The operating system releases it when
 * the handle closes or the process exits.
 * @param path - An existing transcript.
 * @param write - Mutation, including its revision check and failure cleanup.
 * @returns The result of the mutation.
 */
export async function withLogWrite<T>(path: string, write: () => Promise<T>): Promise<T> {
  /* v8 ignore start -- native Windows integration exercises this branch */
  if (process.platform === 'win32') {
    const api = await (windows ??= windowsBindings())
    const handle = api.createFile(toNamespacedPath(path), GENERIC_WRITE, SHARE_READ_WRITE_DELETE, null, OPEN_EXISTING, 0, null)
    if (handle === -1 || handle === -1n) {
      const errorCode = api.getLastError()
      const error = new Error('Cannot open session log for exclusive writing (Win32 ' + String(errorCode) + '): ' + path)
      if (errorCode === 2 || errorCode === 3) Object.assign(error, { code: 'ENOENT' })
      throw error
    }
    try {
      const overlapped = Buffer.alloc(process.arch === 'ia32' ? 20 : 32)
      const offset = process.arch === 'ia32' ? 8 : 16
      overlapped.writeUInt32LE(LOCK_OFFSET_HIGH, offset + 4)
      if (api.lockFile(handle, LOCKFILE_EXCLUSIVE_FAIL_IMMEDIATELY, 0, 1, 0, overlapped) === 0) {
        throw new Error('Cannot acquire exclusive session log write (Win32 ' + String(api.getLastError()) + '): ' + path)
      }
      return await write()
    } finally {
      api.closeHandle(handle)
    }
  }
  /* v8 ignore stop */

  const api = await (posix ??= posixBindings())
  const handle = await open(path, 'r+')
  try {
    if (api.flock(handle.fd, LOCK_EXCLUSIVE_NONBLOCKING) !== 0) {
      throw new Error('Cannot acquire exclusive session log write (errno ' + String(api.errno()) + '): ' + path)
    }
    return await write()
  } finally {
    await handle.close()
  }
}
