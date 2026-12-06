import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  acquireWriterLock,
  readLockSnapshot,
  reclaimDeadWriterLocksAcrossRoot,
  releaseWriterLock,
  sameWriterLockHolder,
  type OwnedWriterLockInfo,
  type WriterLockInfo,
} from '../src/writer-lock.ts'
import type {
  ProbeProcessIdentity,
  ProcessIdentityObservation,
} from '../src/process-identity.ts'

const SELF_START = 'test-self-start'
const roots: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-writer-lock-'))
  roots.push(dir)
  return dir
}

function alive(pid: number, processStart: string): ProcessIdentityObservation {
  return { kind: 'alive', pid, processStart }
}

function dead(pid: number): ProcessIdentityObservation {
  return { kind: 'dead', pid, diagnostic: 'test: conclusively absent' }
}

function unknown(pid: number, diagnostic = 'test: inaccessible'): ProcessIdentityObservation {
  return { kind: 'unknown', pid, diagnostic }
}

function probeFor(
  observations: Record<number, ProcessIdentityObservation>,
  onProbe?: (pid: number) => void | Promise<void>,
): ProbeProcessIdentity {
  return async (pid) => {
    await onProbe?.(pid)
    if (pid === process.pid) return alive(pid, SELF_START)
    return observations[pid] ?? unknown(pid)
  }
}

function modern(pid: number, processStart: string, ownerId: string, acquiredAt = Date.now()): WriterLockInfo {
  return { pid, processStart, ownerId, acquiredAt }
}

async function plant(dir: string, holder: WriterLockInfo | string): Promise<string> {
  const raw = typeof holder === 'string' ? holder : JSON.stringify(holder)
  await writeFile(join(dir, '.writer.lock'), raw)
  return raw
}

async function lockBytes(dir: string): Promise<string> {
  return readFile(join(dir, '.writer.lock'), 'utf8')
}

async function expectNoLock(dir: string): Promise<void> {
  await expect(stat(join(dir, '.writer.lock'))).rejects.toMatchObject({ code: 'ENOENT' })
}

async function releaseHeld(dir: string, outcome: { holder: OwnedWriterLockInfo }): Promise<void> {
  await releaseWriterLock(dir, {
    ownerId: outcome.holder.ownerId,
    processStart: outcome.holder.processStart,
  })
}

async function projectWithSession(suffix: string): Promise<{ root: string; dir: string }> {
  const root = await tempDir()
  const dir = join(root, 'project', `session-${suffix}`)
  await mkdir(dir, { recursive: true })
  return { root, dir }
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('writer lock identity protocol', () => {
  it('publishes pid, exact processStart, ownerId and acquiredAt', async () => {
    const dir = await tempDir()
    const outcome = await acquireWriterLock(dir, {
      ownerId: 'backend-a',
      now: () => 1_234_567,
      probeIdentity: probeFor({}),
    })
    expect(outcome.kind).toBe('held')
    if (outcome.kind !== 'held') return
    expect(outcome.holder).toEqual({
      pid: process.pid,
      processStart: SELF_START,
      ownerId: 'backend-a',
      acquiredAt: 1_234_567,
    })
    expect(JSON.parse(await lockBytes(dir))).toEqual(outcome.holder)
    await releaseHeld(dir, outcome)
    await expectNoLock(dir)
  })

  it('never steals a live matching token after more than one hour', async () => {
    const dir = await tempDir()
    const holder = modern(41001, 'same-token', 'owner-a', Date.now() - 25 * 60 * 60 * 1000)
    const before = await plant(dir, holder)
    const outcome = await acquireWriterLock(dir, {
      ownerId: 'owner-b',
      now: () => Date.now(),
      probeIdentity: probeFor({ 41001: alive(41001, 'same-token') }),
    })
    expect(outcome).toMatchObject({ kind: 'foreign', reason: 'live', holder })
    expect(await lockBytes(dir)).toBe(before)
  })

  it('never reclaims unknown, legacy, missing-time or malformed locks by age', async () => {
    const cases = [
      {
        name: 'unknown',
        payload: modern(41002, 'token', 'owner', 1),
        probe: probeFor({ 41002: unknown(41002) }),
        reason: 'unknown',
      },
      {
        name: 'legacy-live',
        payload: { pid: 41003, acquiredAt: 1 },
        probe: probeFor({ 41003: alive(41003, 'unusable-for-legacy') }),
        reason: 'legacy',
      },
      {
        name: 'legacy-unknown',
        payload: { pid: 41004 },
        probe: probeFor({ 41004: unknown(41004) }),
        reason: 'legacy',
      },
      {
        name: 'modern-missing-time',
        payload: { pid: 41005, processStart: 'token', ownerId: 'owner' },
        probe: probeFor({}),
        reason: 'invalid',
      },
      {
        name: 'bad-json',
        payload: 'not-json{',
        probe: probeFor({}),
        reason: 'invalid',
      },
      {
        name: 'bad-pid',
        payload: JSON.stringify({ pid: -1, acquiredAt: 1 }),
        probe: probeFor({}),
        reason: 'invalid',
      },
      {
        name: 'partial-identity',
        payload: JSON.stringify({ pid: 41006, processStart: 'token', acquiredAt: 1 }),
        probe: probeFor({}),
        reason: 'invalid',
      },
      {
        name: 'bad-acquired-at',
        payload: JSON.stringify({ pid: 41007, acquiredAt: 'old' }),
        probe: probeFor({}),
        reason: 'invalid',
      },
      {
        name: 'scalar-json',
        payload: '42',
        probe: probeFor({}),
        reason: 'invalid',
      },
    ] as const

    for (const testCase of cases) {
      const dir = await tempDir()
      const before = await plant(dir, testCase.payload)
      const outcome = await acquireWriterLock(dir, {
        ownerId: `new-${testCase.name}`,
        now: () => Number.MAX_SAFE_INTEGER,
        probeIdentity: testCase.probe,
      })
      expect(outcome, testCase.name).toMatchObject({ kind: 'foreign', reason: testCase.reason })
      expect(await lockBytes(dir), testCase.name).toBe(before)
    }
  })

  it('reclaims conclusively dead and exact-token-mismatch holders, including dead legacy', async () => {
    const cases = [
      {
        payload: modern(42001, 'old-token', 'old-owner'),
        probe: probeFor({ 42001: dead(42001) }),
      },
      {
        payload: modern(42002, 'old-token', 'old-owner'),
        probe: probeFor({ 42002: alive(42002, 'new-process-token') }),
      },
      {
        payload: { pid: 42003, acquiredAt: Date.now() },
        probe: probeFor({ 42003: dead(42003) }),
      },
    ]
    for (const [index, testCase] of cases.entries()) {
      const dir = await tempDir()
      await plant(dir, testCase.payload)
      const outcome = await acquireWriterLock(dir, {
        ownerId: `replacement-${index}`,
        probeIdentity: testCase.probe,
      })
      expect(outcome.kind).toBe('held')
      if (outcome.kind === 'held') {
        expect(outcome.holder.ownerId).toBe(`replacement-${index}`)
        expect(outcome.holder.pid).toBe(process.pid)
        await releaseHeld(dir, outcome)
      }
    }
  })

  it('recognizes only the same ownerId as self and fences same-pid release', async () => {
    const dir = await tempDir()
    const probe = probeFor({})
    const first = await acquireWriterLock(dir, { ownerId: 'generation-a', probeIdentity: probe })
    expect(first.kind).toBe('held')
    if (first.kind !== 'held') return
    const before = await lockBytes(dir)

    const same = await acquireWriterLock(dir, { ownerId: 'generation-a', probeIdentity: probe })
    expect(same).toMatchObject({ kind: 'held', holder: first.holder })
    expect(await lockBytes(dir)).toBe(before)

    const second = await acquireWriterLock(dir, { ownerId: 'generation-b', probeIdentity: probe })
    expect(second).toMatchObject({ kind: 'foreign', reason: 'live' })
    await releaseWriterLock(dir, { ownerId: 'generation-b', processStart: SELF_START })
    expect(await lockBytes(dir)).toBe(before)
    await releaseWriterLock(dir, { ownerId: 'generation-a', processStart: 'wrong-process-start' })
    expect(await lockBytes(dir)).toBe(before)

    await releaseHeld(dir, first)
    await expectNoLock(dir)
    // Legacy same-pid residue is not proof of this acquisition and cannot be
    // released or stolen merely because the numeric pid happens to match.
    await plant(dir, { pid: process.pid, acquiredAt: Date.now() })
    await releaseWriterLock(dir, { ownerId: 'generation-a', processStart: SELF_START })
    expect((await acquireWriterLock(dir, { ownerId: 'generation-a', probeIdentity: probe }))
      .kind).toBe('foreign')
  })

  it('reclassifies a new holder instead of deleting it after a dead probe', async () => {
    const dir = await tempDir()
    const path = join(dir, '.writer.lock')
    const oldHolder = modern(43001, 'old-token', 'old-owner')
    const newHolder = modern(43002, 'new-token', 'new-owner')
    await plant(dir, oldHolder)
    const probed: number[] = []
    const probe = probeFor({
      43001: dead(43001),
      43002: alive(43002, 'new-token'),
    }, async (pid) => {
      probed.push(pid)
      if (pid === 43001) await writeFile(path, JSON.stringify(newHolder))
    })

    const outcome = await acquireWriterLock(dir, { ownerId: 'contender', probeIdentity: probe })
    expect(outcome).toMatchObject({ kind: 'foreign', reason: 'live', holder: newHolder })
    expect(await lockBytes(dir)).toBe(JSON.stringify(newHolder))
    expect(probed).toContain(43002)
  })

  it('fails before publishing when the current process identity is unavailable', async () => {
    const dir = await tempDir()
    await expect(acquireWriterLock(dir, {
      probeIdentity: async pid => unknown(pid, 'native API unavailable'),
    })).rejects.toThrow(/no verifiable start identity/)
    await expectNoLock(dir)
  })

  it('compares every holder field, not just pid and ownerId', () => {
    const holder = modern(46000, 'token', 'owner', 100)
    expect(sameWriterLockHolder(holder, { ...holder })).toBe(true)
    for (const changed of [
      { ...holder, pid: 46001 },
      { ...holder, processStart: 'other-token' },
      { ...holder, ownerId: 'other-owner' },
      { ...holder, acquiredAt: 101 },
      { pid: holder.pid },
    ]) {
      expect(sameWriterLockHolder(holder, changed)).toBe(false)
    }
  })

  it('fails closed when a holder probe throws, answers the wrong pid, or returns an empty token', async () => {
    const probes: Array<{ name: string; probe: ProbeProcessIdentity }> = [
      {
        name: 'throw',
        probe: async (pid) => {
          if (pid === process.pid) return alive(pid, SELF_START)
          throw new Error('injected native probe failure')
        },
      },
      {
        name: 'wrong-pid',
        probe: async pid => pid === process.pid
          ? alive(pid, SELF_START)
          : alive(pid + 1, 'token'),
      },
      {
        name: 'empty-token',
        probe: async pid => alive(pid, pid === process.pid ? SELF_START : ''),
      },
    ]
    for (const { name, probe } of probes) {
      const dir = await tempDir()
      const before = await plant(dir, modern(46001, 'token', 'owner', 1))
      const outcome = await acquireWriterLock(dir, { ownerId: 'contender', probeIdentity: probe })
      expect(outcome, name).toMatchObject({ kind: 'foreign', reason: 'unknown' })
      expect(await lockBytes(dir), name).toBe(before)
    }
  })

  it('treats an acquiredAt-only rewrite as a holder change after the probe', async () => {
    const dir = await tempDir()
    const path = join(dir, '.writer.lock')
    const oldHolder = modern(46002, 'shared-token', 'shared-owner', 100)
    const replacement = { ...oldHolder, acquiredAt: 200 }
    await plant(dir, oldHolder)
    let holderProbes = 0
    const probe: ProbeProcessIdentity = async (pid) => {
      if (pid === process.pid) return alive(pid, SELF_START)
      if (holderProbes++ === 0) {
        await writeFile(path, JSON.stringify(replacement))
        return dead(pid)
      }
      return alive(pid, 'shared-token')
    }

    const outcome = await acquireWriterLock(dir, { ownerId: 'contender', probeIdentity: probe })
    expect(outcome).toMatchObject({ kind: 'foreign', reason: 'live', holder: replacement })
    expect(await lockBytes(dir)).toBe(JSON.stringify(replacement))
    expect(holderProbes).toBe(2)
  })

  it('acquires normally when a confirmed dead lock disappears before the re-read', async () => {
    const dir = await tempDir()
    const path = join(dir, '.writer.lock')
    await plant(dir, modern(46003, 'old-token', 'old-owner'))
    const outcome = await acquireWriterLock(dir, {
      ownerId: 'new-owner',
      probeIdentity: probeFor({ 46003: dead(46003) }, async (pid) => {
        if (pid === 46003) await rm(path, { force: true })
      }),
    })
    expect(outcome).toMatchObject({ kind: 'held', holder: { ownerId: 'new-owner' } })
    if (outcome.kind === 'held') await releaseHeld(dir, outcome)
  })

  it('rejects an empty ownerId or invalid acquisition time before publishing', async () => {
    const dir = await tempDir()
    const probeIdentity = probeFor({})
    await expect(acquireWriterLock(dir, { ownerId: '', probeIdentity }))
      .rejects.toThrow(/empty ownerId/)
    await expect(acquireWriterLock(dir, {
      ownerId: 'valid-owner',
      now: () => Number.NaN,
      probeIdentity,
    })).rejects.toThrow(/invalid acquiredAt/)
    await expectNoLock(dir)
  })

  it('allows exactly one winner when two acquisitions race to publish the first lock', async () => {
    const dir = await tempDir()
    const probeIdentity = probeFor({})
    const outcomes = await Promise.all([
      acquireWriterLock(dir, { ownerId: 'race-a', probeIdentity }),
      acquireWriterLock(dir, { ownerId: 'race-b', probeIdentity }),
    ])
    expect(outcomes.map(outcome => outcome.kind).sort()).toEqual(['foreign', 'held'])
    const foreign = outcomes.find(outcome => outcome.kind === 'foreign')
    expect(foreign).toMatchObject({ kind: 'foreign', reason: 'live' })
    const held = outcomes.filter(outcome => outcome.kind === 'held')
    expect(held).toHaveLength(1)
    await releaseHeld(dir, held[0]!)
    await expectNoLock(dir)
  })

  it('treats same-second macOS lstart matches as unknown for foreign holders', async () => {
    const dir = await tempDir()
    const token = 'darwin-ps-lstart:Mon Jan 02 03:04:05 2024'
    await plant(dir, modern(44001, token, 'owner-a'))
    const outcome = await acquireWriterLock(dir, {
      probeIdentity: probeFor({ 44001: alive(44001, token) }),
    })
    expect(outcome).toMatchObject({ kind: 'foreign', reason: 'unknown' })
  })
})

describe('boot writer-lock sweep', () => {
  it('removes a confirmed dead lock without acquiring a replacement', async () => {
    const { root, dir } = await projectWithSession('dead')
    await plant(dir, modern(45001, 'old-token', 'old-owner'))
    const outcomes = await reclaimDeadWriterLocksAcrossRoot(root, probeFor({ 45001: dead(45001) }))
    expect(outcomes).toEqual([{ kind: 'reclaimed', dir, holderPid: 45001 }])
    await expectNoLock(dir)
    // A second sweep sees absence, not a self-held lock left by the first.
    expect(await reclaimDeadWriterLocksAcrossRoot(root, probeFor({}))).toEqual([
      { kind: 'skipped', dir, reason: 'absent' },
    ])
  })

  it('reclaims a recycled token without self-acquisition and tolerates an absent root', async () => {
    const { root, dir } = await projectWithSession('recycled')
    await plant(dir, modern(45010, 'old-token', 'old-owner'))
    const outcomes = await reclaimDeadWriterLocksAcrossRoot(root, probeFor({
      45010: alive(45010, 'replacement-token'),
    }))
    expect(outcomes).toEqual([{ kind: 'reclaimed', dir, holderPid: 45010 }])
    await expectNoLock(dir)

    const absentRoot = join(await tempDir(), 'never-created')
    await expect(reclaimDeadWriterLocksAcrossRoot(absentRoot, probeFor({}))).resolves.toEqual([])
  })

  it('preserves old live, unknown, legacy and malformed locks byte-for-byte', async () => {
    const root = await tempDir()
    const cases = [
      ['live', modern(45002, 'same', 'owner', 1), alive(45002, 'same'), 'live-holder'],
      ['unknown', modern(45003, 'token', 'owner', 1), unknown(45003), 'owner-unknown'],
      ['legacy', { pid: 45004, acquiredAt: 1 }, alive(45004, 'anything'), 'legacy-holder'],
    ] as const
    const expected = new Map<string, string>()
    for (const [name, holder, _observation, _reason] of cases) {
      const dir = join(root, 'project', name)
      await mkdir(dir, { recursive: true })
      expected.set(dir, await plant(dir, holder))
    }
    const malformed = join(root, 'project', 'malformed')
    await mkdir(malformed, { recursive: true })
    expected.set(malformed, await plant(malformed, '{bad'))
    const absent = join(root, 'project', 'absent')
    await mkdir(absent, { recursive: true })

    const observations = Object.fromEntries(cases.map(([, , observation]) => [observation.pid, observation]))
    const outcomes = await reclaimDeadWriterLocksAcrossRoot(root, probeFor(observations))
    for (const [name, , , reason] of cases) {
      expect(outcomes).toContainEqual(expect.objectContaining({
        dir: join(root, 'project', name),
        kind: 'skipped',
        reason,
      }))
    }
    expect(outcomes).toContainEqual(expect.objectContaining({ dir: malformed, reason: 'invalid-holder' }))
    expect(outcomes).toContainEqual({ kind: 'skipped', dir: absent, reason: 'absent' })
    for (const [dir, raw] of expected) expect(await lockBytes(dir)).toBe(raw)
  })

  it('reclassifies a replacement holder during sweep and never deletes it', async () => {
    const { root, dir } = await projectWithSession('changed')
    const path = join(dir, '.writer.lock')
    await plant(dir, modern(45005, 'old', 'old'))
    const replacement = modern(45006, 'new', 'new')
    const outcomes = await reclaimDeadWriterLocksAcrossRoot(root, probeFor({
      45005: dead(45005),
      45006: alive(45006, 'new'),
    }, async (pid) => {
      if (pid === 45005) await writeFile(path, JSON.stringify(replacement))
    }))
    expect(outcomes).toEqual([expect.objectContaining({ kind: 'skipped', reason: 'live-holder', holderPid: 45006 })])
    expect(await lockBytes(dir)).toBe(JSON.stringify(replacement))
  })

  it('does not reinterpret an unreadable lock as absent', async () => {
    const { root, dir } = await projectWithSession('unreadable')
    await mkdir(join(dir, '.writer.lock'))
    const outcomes = await reclaimDeadWriterLocksAcrossRoot(root, probeFor({}))
    expect(outcomes).toEqual([expect.objectContaining({ kind: 'skipped', reason: 'invalid-holder' })])
    expect((await readLockSnapshot(join(dir, '.writer.lock'))).kind).toBe('invalid')
  })
})
