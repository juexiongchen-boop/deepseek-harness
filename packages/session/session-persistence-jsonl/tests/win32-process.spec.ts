import { afterEach, describe, expect, it, vi } from 'vitest'

type OpenProcess = (desiredAccess: number, inheritHandle: number, pid: number) => bigint | null
type GetProcessTimes = (
  process: bigint,
  creationTime: Buffer,
  exitTime: Buffer,
  kernelTime: Buffer,
  userTime: Buffer,
) => number
type CloseHandle = (handle: bigint) => number

interface Scenario {
  openProcess?: OpenProcess
  getProcessTimes?: GetProcessTimes
  closeHandle?: CloseHandle
  getLastError?: () => number
}

async function importWithNative(scenario: Scenario = {}) {
  const calls = {
    open: [] as Array<[number, number, number]>,
    times: [] as bigint[],
    close: [] as bigint[],
  }
  const signatures: Record<string, { result: unknown; args: unknown }> = {}
  vi.resetModules()
  vi.doMock('koffi', () => ({
    default: {
      load: (library: string) => {
        expect(library).toBe('kernel32.dll')
        return {
          func: (_convention: string, name: string, result: unknown, args: unknown) => {
            signatures[name] = { result, args }
            if (name === 'OpenProcess') {
              return ((desiredAccess, inheritHandle, pid) => {
                calls.open.push([desiredAccess, inheritHandle, pid])
                return scenario.openProcess === undefined
                  ? 0x123n
                  : scenario.openProcess(desiredAccess, inheritHandle, pid)
              }) satisfies OpenProcess
            }
            if (name === 'GetProcessTimes') {
              return ((process, creation, exit, kernel, user) => {
                calls.times.push(process)
                return scenario.getProcessTimes?.(process, creation, exit, kernel, user) ?? 1
              }) satisfies GetProcessTimes
            }
            if (name === 'CloseHandle') {
              return ((handle) => {
                calls.close.push(handle)
                return scenario.closeHandle?.(handle) ?? 1
              }) satisfies CloseHandle
            }
            if (name === 'GetLastError') return () => scenario.getLastError?.() ?? 0
            // The process tests do not invoke durable namespace publication.
            return () => 1
          },
        }
      },
    },
  }))
  const module = await import('../src/win32.ts')
  return { module, calls, signatures }
}

afterEach(() => {
  vi.doUnmock('koffi')
  vi.resetModules()
})

describe('Windows process-start ABI', () => {
  it('uses OpenProcess + GetProcessTimes and preserves all FILETIME bits', async () => {
    const filetime = 134181824440000000n // deliberately above Number.MAX_SAFE_INTEGER
    const low = Number(filetime & 0xffffffffn)
    const high = Number((filetime >> 32n) & 0xffffffffn)
    const { module, calls, signatures } = await importWithNative({
      getProcessTimes: (_process, creation, exit, kernel, user) => {
        expect([creation, exit, kernel, user].map(buffer => buffer.length)).toEqual([8, 8, 8, 8])
        creation.writeUInt32LE(low, 0)
        creation.writeUInt32LE(high, 4)
        return 1
      },
    })

    await expect(module.readWin32ProcessStart(29600)).resolves.toBe(`win32-filetime:${filetime}`)
    expect(calls.open).toEqual([[0x1000, 0, 29600]])
    expect(calls.times).toEqual([0x123n])
    expect(calls.close).toEqual([0x123n])
    expect(signatures.OpenProcess).toEqual({
      result: 'void *',
      args: ['uint32', 'int', 'uint32'],
    })
    expect(signatures.GetProcessTimes).toEqual({
      result: 'int',
      args: ['void *', 'void *', 'void *', 'void *', 'void *'],
    })
    expect(signatures.CloseHandle).toEqual({ result: 'int', args: ['void *'] })
  })

  it.each([null, 0n] as const)('does not call CloseHandle when OpenProcess returned %s', async (emptyHandle) => {
    const { module, calls } = await importWithNative({
      openProcess: () => emptyHandle,
      getLastError: () => 87,
    })
    await expect(module.readWin32ProcessStart(999)).rejects.toMatchObject({
      name: 'Win32ProcessStartError',
      syscall: 'OpenProcess',
      win32Code: 87,
      pid: 999,
    })
    expect(calls.times).toEqual([])
    expect(calls.close).toEqual([])
  })

  it('closes the handle when GetProcessTimes fails', async () => {
    const { module, calls } = await importWithNative({
      getProcessTimes: () => 0,
      getLastError: () => 5,
    })
    await expect(module.readWin32ProcessStart(1000)).rejects.toMatchObject({
      syscall: 'GetProcessTimes',
      win32Code: 5,
    })
    expect(calls.close).toEqual([0x123n])
  })

  it('closes the handle and rejects an invalid zero creation FILETIME', async () => {
    const { module, calls } = await importWithNative()
    await expect(module.readWin32ProcessStart(1001)).rejects.toMatchObject({
      syscall: 'GetProcessTimes',
      win32Code: 0,
    })
    expect(calls.close).toEqual([0x123n])
  })

  it('closes the handle and preserves a native exception thrown by GetProcessTimes', async () => {
    const nativeError = new Error('injected GetProcessTimes native exception')
    const { module, calls } = await importWithNative({
      getProcessTimes: () => { throw nativeError },
    })
    const failure: unknown = await module.readWin32ProcessStart(1004)
      .then(() => undefined, (error: unknown): unknown => error)
    expect(failure).toBe(nativeError)
    expect(calls.close).toEqual([0x123n])
  })

  it('surfaces CloseHandle failure after an otherwise successful read', async () => {
    const filetime = 9007199254740993n
    const { module, calls } = await importWithNative({
      getProcessTimes: (_process, creation) => {
        creation.writeUInt32LE(Number(filetime & 0xffffffffn), 0)
        creation.writeUInt32LE(Number(filetime >> 32n), 4)
        return 1
      },
      closeHandle: () => 0,
      getLastError: () => 6,
    })
    await expect(module.readWin32ProcessStart(1002)).rejects.toMatchObject({
      syscall: 'CloseHandle',
      win32Code: 6,
    })
    expect(calls.close).toEqual([0x123n])
  })

  it('retains both native failures while still attempting CloseHandle', async () => {
    const { module, calls } = await importWithNative({
      getProcessTimes: () => 0,
      closeHandle: () => 0,
      getLastError: () => 5,
    })
    const failure: unknown = await module.readWin32ProcessStart(1003)
      .then(() => undefined, (error: unknown): unknown => error)
    expect(failure).toBeInstanceOf(AggregateError)
    expect((failure as AggregateError).errors).toHaveLength(2)
    expect(calls.close).toEqual([0x123n])
  })
})
