import { describe, expect, it } from 'vitest'
import {
  normalizeMacProcessStart,
  parseLinuxBootTime,
  parseLinuxProcStat,
  probeProcessIdentity,
} from '../src/process-identity.ts'
import { Win32ProcessStartError } from '../src/win32.ts'

describe('process identity parsers', () => {
  it('parses Linux comm with spaces and closing parentheses, retaining exact ticks', () => {
    const startTicks = '18446744073709551615'
    const raw = `123 (node ) weird) S 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${startTicks} 20 1\n`
    expect(parseLinuxProcStat(raw)).toEqual({ state: 'S', startTicks })
    expect(parseLinuxProcStat('123 (broken S 1')).toBeUndefined()
    expect(parseLinuxProcStat('not-proc-stat')).toBeUndefined()
    expect(parseLinuxBootTime('cpu 1 2\nbtime 1796485711\ncpu0 3')).toBe('1796485711')
    expect(parseLinuxBootTime('cpu 1 2')).toBeUndefined()
  })

  it('normalizes macOS lstart whitespace into an opaque platform token', () => {
    expect(normalizeMacProcessStart('  Mon Jan  02 03:04:05 2024 \n'))
      .toBe('darwin-ps-lstart:Mon Jan 02 03:04:05 2024')
    expect(normalizeMacProcessStart(' \n')).toBeUndefined()
  })
})

describe('process identity failure classification', () => {
  it('uses only OpenProcess ERROR_INVALID_PARAMETER as Windows death evidence', async () => {
    const dead = await probeProcessIdentity(101, 'win32', {
      readWindowsProcessStart: async (pid) => {
        throw new Win32ProcessStartError('OpenProcess', 87, pid)
      },
    })
    expect(dead).toMatchObject({ kind: 'dead', pid: 101 })

    for (const error of [
      new Win32ProcessStartError('OpenProcess', 5, 102),
      new Win32ProcessStartError('GetProcessTimes', 87, 102),
      new Error('koffi failed to load'),
    ]) {
      const result = await probeProcessIdentity(102, 'win32', {
        readWindowsProcessStart: async () => { throw error },
      })
      expect(result).toMatchObject({ kind: 'unknown', pid: 102 })
    }
  })

  it('returns an exact Windows token without numeric coercion', async () => {
    const token = 'win32-filetime:134181824440000000'
    await expect(probeProcessIdentity(103, 'win32', {
      readWindowsProcessStart: async () => token,
    })).resolves.toEqual({ kind: 'alive', pid: 103, processStart: token })
    await expect(probeProcessIdentity(103, 'win32', {
      readWindowsProcessStart: async () => '',
    })).resolves.toMatchObject({ kind: 'unknown' })
  })

  it('distinguishes Linux dead, zombie and unknown reads', async () => {
    const running = '200 (node) S 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 987654321 20 1'
    await expect(probeProcessIdentity(200, 'linux', {
      readTextFile: async (path) => {
        if (path === '/proc/200/stat') return running
        if (path === '/proc/stat') return 'btime 1700000000\n'
        throw new Error(`unexpected ${path}`)
      },
    })).resolves.toEqual({
      kind: 'alive',
      pid: 200,
      processStart: 'linux-proc-btime:1700000000:start-ticks:987654321',
    })

    await expect(probeProcessIdentity(201, 'linux', {
      readTextFile: async () => { throw Object.assign(new Error('absent'), { code: 'ENOENT' }) },
    })).resolves.toMatchObject({ kind: 'dead' })
    await expect(probeProcessIdentity(202, 'linux', {
      readTextFile: async () => running.replace(' S ', ' Z '),
    })).resolves.toMatchObject({ kind: 'dead' })
    await expect(probeProcessIdentity(203, 'linux', {
      readTextFile: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) },
    })).resolves.toMatchObject({ kind: 'unknown' })
    await expect(probeProcessIdentity(204, 'linux', {
      readTextFile: async path => path === '/proc/stat' ? 'cpu 1' : running,
    })).resolves.toMatchObject({ kind: 'unknown' })
    await expect(probeProcessIdentity(205, 'linux', {
      readTextFile: async () => 'malformed',
    })).resolves.toMatchObject({ kind: 'unknown' })
  })

  it('uses macOS ps absence narrowly and fails closed on command faults', async () => {
    await expect(probeProcessIdentity(300, 'darwin', {
      runMacPs: async () => ({ stdout: 'Wed Oct  21 14:00:00 2026\n', stderr: '' }),
    })).resolves.toEqual({
      kind: 'alive',
      pid: 300,
      processStart: 'darwin-ps-lstart:Wed Oct 21 14:00:00 2026',
    })
    await expect(probeProcessIdentity(301, 'darwin', {
      runMacPs: async () => { throw Object.assign(new Error('exit 1'), { code: 1, stdout: '', stderr: '' }) },
    })).resolves.toMatchObject({ kind: 'dead' })
    await expect(probeProcessIdentity(302, 'darwin', {
      runMacPs: async () => { throw Object.assign(new Error('exit 1'), { code: 1, stdout: '', stderr: 'usage: ps' }) },
    })).resolves.toMatchObject({ kind: 'unknown' })
    await expect(probeProcessIdentity(303, 'darwin', {
      runMacPs: async () => ({ stdout: '', stderr: '' }),
    })).resolves.toMatchObject({ kind: 'dead' })
  })

  it('fails closed for invalid pids and unsupported platforms', async () => {
    await expect(probeProcessIdentity(-1, 'linux')).resolves.toMatchObject({ kind: 'unknown' })
    await expect(probeProcessIdentity(400, 'freebsd')).resolves.toMatchObject({ kind: 'unknown' })
  })
})

describe('native current-process identity', () => {
  it.runIf(['win32', 'linux', 'darwin'].includes(process.platform))(
    'reads this process through the real platform API',
    async () => {
      const identity = await probeProcessIdentity(process.pid)
      expect(identity).toMatchObject({ kind: 'alive', pid: process.pid })
      if (identity.kind !== 'alive') return
      expect(identity.processStart.length).toBeGreaterThan(0)
      if (process.platform === 'win32') expect(identity.processStart).toMatch(/^win32-filetime:\d+$/)
      if (process.platform === 'linux') expect(identity.processStart).toMatch(/^linux-proc-btime:\d+:start-ticks:\d+$/)
      if (process.platform === 'darwin') expect(identity.processStart).toMatch(/^darwin-ps-lstart:/)
    },
  )
})
