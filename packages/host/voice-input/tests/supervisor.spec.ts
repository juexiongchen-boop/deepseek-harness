/**
 * Supervisor contract tests for the voice-input host plugin: adopt-or-spawn,
 * backoff respawn (with stable-run reset and port-squatter adoption), and
 * the periodic health patrol. Everything is mocked: the health probe is a
 * stubbed global fetch, the child process is a fake SubprocessHandle whose
 * `done` the test resolves by hand, and all timers are fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apply, VOICE_SIDECAR_PORT } from '../src/index.ts'

interface FakeHandle {
  pid: number
  terminated: boolean
  done: Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>
  terminate: () => void
  finish: (outcome: { exitCode: number | null; signal: NodeJS.Signals | null }) => void
}

function makeHandle(pid: number): FakeHandle {
  let resolveDone!: (outcome: { exitCode: number | null; signal: NodeJS.Signals | null }) => void
  const done = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    resolveDone = resolve
  })
  return {
    pid,
    terminated: false,
    done,
    terminate() { this.terminated = true },
    finish(outcome) { resolveDone(outcome) },
  }
}

function makeCtx() {
  const effects: Array<() => void> = []
  const spawns: FakeHandle[] = []
  let nextPid = 1000
  const ctx = {
    logger: () => ({ info: () => {}, warn: () => {} }),
    subprocess: {
      resolveExecutable: async () => 'node',
      spawn: () => {
        const handle = makeHandle(nextPid++)
        spawns.push(handle)
        return handle
      },
    },
    effect: (fn: () => () => void) => { effects.push(fn()) },
  }
  return { ctx: ctx as never, effects, spawns }
}

/** Queue-driven health stub: each fetch consumes one queued outcome; the queue tail repeats. */
function stubHealth(outcomes: Array<boolean | 'forever'>) {
  let index = 0
  const calls: number[] = []
  vi.stubGlobal('fetch', vi.fn(async () => {
    calls.push(Date.now())
    const outcome = outcomes[Math.min(index++, outcomes.length - 1)]
    if (outcome === 'forever') return new Promise(() => {})
    return { ok: outcome } as Response
  }))
  return calls
}

/** Flush the ensureAlive/spawn promise chains. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('voice-input sidecar supervisor', () => {
  it('adopts an already-healthy instance instead of spawning, and never terminates it on dispose', async () => {
    stubHealth([true])
    const { ctx, effects, spawns } = makeCtx()
    apply(ctx)
    await flush()

    expect(spawns.length).toBe(0)

    for (const dispose of effects) dispose()
    expect(spawns.length).toBe(0)
    // No patrol or respawn may fire after dispose either.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(spawns.length).toBe(0)
  })

  it('spawns when nothing healthy answers, and respawns a dead child after the 2s first backoff', async () => {
    stubHealth([false, false, false, false])
    const { ctx, spawns } = makeCtx()
    apply(ctx)
    await flush()
    expect(spawns.length).toBe(1)

    spawns[0]!.finish({ exitCode: 1, signal: null })
    await flush()
    // Not immediately: the first backoff step is 2s.
    expect(spawns.length).toBe(1)
    await vi.advanceTimersByTimeAsync(2_000)
    await flush()
    expect(spawns.length).toBe(2)
  })

  it('grows the backoff for consecutive quick deaths (2s then 5s)', async () => {
    stubHealth([false])
    const { ctx, spawns } = makeCtx()
    apply(ctx)
    await flush()

    spawns[0]!.finish({ exitCode: 1, signal: null })
    await flush()
    await vi.advanceTimersByTimeAsync(2_000)
    await flush()
    expect(spawns.length).toBe(2)

    spawns[1]!.finish({ exitCode: 1, signal: null })
    await flush()
    await vi.advanceTimersByTimeAsync(2_000)
    await flush()
    expect(spawns.length).toBe(2) // second step is 5s, not 2s
    await vi.advanceTimersByTimeAsync(3_000)
    await flush()
    expect(spawns.length).toBe(3)
  })

  it('resets the backoff ladder when the dying child had a stable 60s+ run', async () => {
    stubHealth([false])
    const { ctx, spawns } = makeCtx()
    apply(ctx)
    await flush()

    // First quick death: backoff grows to step 2 (5s).
    spawns[0]!.finish({ exitCode: 1, signal: null })
    await flush()
    await vi.advanceTimersByTimeAsync(2_000)
    await flush()
    expect(spawns.length).toBe(2)

    // This child lives 61s before dying: the ladder resets to the 2s step.
    await vi.advanceTimersByTimeAsync(61_000)
    spawns[1]!.finish({ exitCode: 1, signal: null })
    await flush()
    await vi.advanceTimersByTimeAsync(2_000)
    await flush()
    expect(spawns.length).toBe(3)
  })

  it('adopts the squatter instead of respawning when the port turned healthy during backoff', async () => {
    const calls = stubHealth([false, true])
    const { ctx, spawns } = makeCtx()
    apply(ctx)
    await flush()
    expect(spawns.length).toBe(1)

    spawns[0]!.finish({ exitCode: 1, signal: null })
    await flush()
    // Backoff elapses; the respawn probe now finds a healthy squatter.
    await vi.advanceTimersByTimeAsync(2_000)
    await flush()
    expect(spawns.length).toBe(1) // adopted, no new child
    expect(calls.length).toBeGreaterThanOrEqual(2)
  })

  it('patrol terminates our own hung child (alive but unhealthy), which then respawns', async () => {
    const calls = stubHealth([false, true, false, false])
    const { ctx, spawns } = makeCtx()
    apply(ctx)
    await flush()
    expect(spawns.length).toBe(1)

    // Child answers health once (patrol ok), then hangs: next patrol must
    // terminate it, and the done handler schedules the respawn.
    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(spawns[0]!.terminated).toBe(false)
    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(calls.length).toBeGreaterThanOrEqual(3)
    spawns[0]!.finish({ exitCode: null, signal: 'SIGTERM' })
    await flush()
    await vi.advanceTimersByTimeAsync(2_000)
    await flush()
    expect(spawns.length).toBe(2)
  })

  it('patrol replaces a vanished adopted instance with our own child', async () => {
    stubHealth([true, true, false, false])
    const { ctx, spawns } = makeCtx()
    apply(ctx)
    await flush()
    expect(spawns.length).toBe(0) // adopted

    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(spawns.length).toBe(0) // adopted instance still healthy

    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(spawns.length).toBe(1) // it vanished; we now serve the port ourselves
  })

  it('dispose terminates only our own child and stops every timer', async () => {
    stubHealth([false])
    const { ctx, effects, spawns } = makeCtx()
    apply(ctx)
    await flush()
    expect(spawns.length).toBe(1)

    for (const dispose of effects) dispose()
    expect(spawns[0]!.terminated).toBe(true)

    spawns[0]!.finish({ exitCode: 0, signal: null })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(spawns.length).toBe(1)
  })

  it('uses the fixed port the browser client connects to', () => {
    expect(VOICE_SIDECAR_PORT).toBe(6035)
  })
})
