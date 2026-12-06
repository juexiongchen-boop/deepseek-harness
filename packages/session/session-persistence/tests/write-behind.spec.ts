import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  SessionPersistenceCorruptionError,
  SessionPersistenceRevision,
  SessionStaleCursorError,
} from '../src/index.ts'
import { SessionWriteBehind } from '../src/write-behind.ts'

/** Minimal ordered event fixture; batching does not interpret event vocabulary. */
function event(seq: number): SessionEvent<'turn/start'> {
  return {
    type: 'turn/start',
    seq,
    time: seq,
    data: { turn: seq + 1 },
  }
}

function stale(fromSeq = 0, eventCount = 1): SessionStaleCursorError {
  return new SessionStaleCursorError('durable revision advanced', {
    sessionId: SessionId('write-behind'),
    fromSeq,
    toSeq: fromSeq + eventCount - 1,
    eventCount,
    expectedRevision: SessionPersistenceRevision('memory:old'),
    observedRevision: SessionPersistenceRevision('memory:new'),
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('SessionWriteBehind', () => {
  it('uses one fixed window from the first queued event and owns its copy', async () => {
    vi.useFakeTimers()
    const batches: SessionEvent[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => { batches.push(structuredClone(events) as SessionEvent[]) },
      reportBackgroundFailure: vi.fn(),
    })
    const first = event(0)

    controller.enqueue(first)
    first.data.turn = 99
    await vi.advanceTimersByTimeAsync(150)
    controller.enqueue(event(1))
    await vi.advanceTimersByTimeAsync(49)
    expect(batches).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    expect(batches).toEqual([[
      expect.objectContaining({ seq: 0, data: { turn: 1 } }),
      expect.objectContaining({ seq: 1 }),
    ]])
    expect(controller.hasWork).toBe(false)
  })

  it('coalesces twenty events admitted ten milliseconds apart into one 200 ms batch', async () => {
    vi.useFakeTimers()
    const batches: number[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => { batches.push(events.map(item => item.seq)) },
      reportBackgroundFailure: vi.fn(),
    })

    controller.enqueue(event(0))
    for (let seq = 1; seq < 20; seq += 1) {
      await vi.advanceTimersByTimeAsync(10)
      controller.enqueue(event(seq))
    }
    expect(batches).toEqual([])

    await vi.advanceTimersByTimeAsync(10)
    expect(batches).toEqual([Array.from({ length: 20 }, (_, seq) => seq)])
    await controller.flush()
  })

  it('makes concurrent flushes one immediate barrier that drains admitted tails', async () => {
    vi.useFakeTimers()
    const gate = Promise.withResolvers<boolean>()
    const batches: number[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        batches.push(events.map(item => item.seq))
        if (batches.length === 1) await gate.promise
      },
      reportBackgroundFailure: vi.fn(),
    })

    controller.enqueue(event(0))
    const first = controller.flush()
    const second = controller.flush()
    expect(second).toBe(first)
    await Promise.resolve()
    expect(batches).toEqual([[0]])

    controller.enqueue(event(1))
    gate.resolve(true)
    await first
    expect(batches).toEqual([[0], [1]])
    expect(controller.hasWork).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('starts a new window for work admitted after an already-quiescent barrier', async () => {
    vi.useFakeTimers()
    const batches: number[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => { batches.push(events.map(item => item.seq)) },
      reportBackgroundFailure: vi.fn(),
    })

    const barrier = controller.flush()
    controller.enqueue(event(0))
    await barrier
    expect(batches).toEqual([])
    expect(vi.getTimerCount()).toBe(1)

    await vi.advanceTimersByTimeAsync(200)
    expect(batches).toEqual([[0]])
    expect(controller.hasWork).toBe(false)
  })

  it('starts an over-budget tail immediately after the active write', async () => {
    vi.useFakeTimers()
    const gate = Promise.withResolvers<boolean>()
    const batches: number[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        batches.push(events.map(item => item.seq))
        if (batches.length === 1) await gate.promise
      },
      reportBackgroundFailure: vi.fn(),
    })

    controller.enqueue(event(0))
    await vi.advanceTimersByTimeAsync(200)
    expect(batches).toEqual([[0]])
    controller.enqueue(event(1))
    await vi.advanceTimersByTimeAsync(200)
    expect(batches).toEqual([[0]])

    gate.resolve(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(batches).toEqual([[0], [1]])
    await controller.flush()
  })

  it('keeps a tail deadline that has not expired when the active write finishes', async () => {
    vi.useFakeTimers()
    const gate = Promise.withResolvers<boolean>()
    const batches: number[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        batches.push(events.map(item => item.seq))
        if (batches.length === 1) await gate.promise
      },
      reportBackgroundFailure: vi.fn(),
    })

    controller.enqueue(event(0))
    await vi.advanceTimersByTimeAsync(200)
    controller.enqueue(event(1))
    await vi.advanceTimersByTimeAsync(50)
    gate.resolve(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(batches).toEqual([[0]])

    await vi.advanceTimersByTimeAsync(149)
    expect(batches).toEqual([[0]])
    await vi.advanceTimersByTimeAsync(1)
    expect(batches).toEqual([[0], [1]])
    await controller.flush()
  })

  it('pauses automatic retries after failure and preserves order for new work', async () => {
    vi.useFakeTimers()
    const failure = new Error('storage unavailable')
    const report = vi.fn()
    const batches: number[][] = []
    let attempt = 0
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        batches.push(events.map(item => item.seq))
        if (++attempt === 1) throw failure
      },
      reportBackgroundFailure: report,
    })

    controller.enqueue(event(0))
    await vi.advanceTimersByTimeAsync(200)
    expect(report).toHaveBeenCalledWith(failure)
    expect(controller.hasWork).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(batches).toEqual([[0]])

    controller.enqueue(event(1))
    await vi.advanceTimersByTimeAsync(199)
    expect(batches).toEqual([[0]])
    await vi.advanceTimersByTimeAsync(1)
    expect(batches).toEqual([[0], [0, 1]])
    await controller.flush()
  })

  it('observes an overlapping background failure and retries it inside flush', async () => {
    vi.useFakeTimers()
    const gate = Promise.withResolvers<boolean>()
    const report = vi.fn()
    const batches: number[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        batches.push(events.map(item => item.seq))
        if (batches.length === 1) {
          await gate.promise
          throw new Error('transient')
        }
      },
      reportBackgroundFailure: report,
    })

    controller.enqueue(event(0))
    await vi.advanceTimersByTimeAsync(200)
    const first = controller.flush()
    const second = controller.flush()
    gate.resolve(true)

    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined])
    expect(batches).toEqual([[0], [0]])
    expect(report).toHaveBeenCalledOnce()
    expect(controller.hasWork).toBe(false)
  })

  it('surfaces a barrier failure without detached logging and retains its batch', async () => {
    vi.useFakeTimers()
    const failure = new Error('durability failed')
    const report = vi.fn()
    const batches: number[][] = []
    let attempt = 0
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        batches.push(events.map(item => item.seq))
        if (++attempt === 1) throw failure
      },
      reportBackgroundFailure: report,
    })

    controller.enqueue(event(0))
    await expect(controller.flush()).rejects.toBe(failure)
    expect(report).not.toHaveBeenCalled()
    expect(controller.hasWork).toBe(true)

    controller.enqueue(event(1))
    await vi.advanceTimersByTimeAsync(200)
    expect(batches).toEqual([[0], [0, 1]])
    await controller.flush()
  })

  it('retains a failed batch larger than the engine call-argument limit', async () => {
    const failure = new Error('durability failed')
    const batchSize = 150_000
    const sizes: number[] = []
    let attempt = 0
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        sizes.push(events.length)
        if (++attempt === 1) throw failure
      },
      reportBackgroundFailure: vi.fn(),
    })

    for (let seq = 0; seq < batchSize; seq += 1) controller.enqueue(event(seq))
    await expect(controller.flush()).rejects.toBe(failure)
    expect(controller.hasWork).toBe(true)

    await controller.flush()
    expect(sizes).toEqual([batchSize, batchSize])
    expect(controller.hasWork).toBe(false)
  })

  it('freezes an automatic stale-cursor failure, retains later events, and notifies once', async () => {
    vi.useFakeTimers()
    const failure = stale()
    const reportTerminal = vi.fn()
    const reportBackground = vi.fn()
    const batches: number[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        batches.push(events.map(item => item.seq))
        throw failure
      },
      reportBackgroundFailure: reportBackground,
      reportTerminalConflict: reportTerminal,
    })

    controller.enqueue(event(0))
    await vi.advanceTimersByTimeAsync(200)
    expect(controller.terminalError).toBe(failure)
    expect(reportTerminal).toHaveBeenCalledOnce()
    expect(reportTerminal.mock.calls[0]?.[1].outbox.map((event: SessionEvent) => event.seq)).toEqual([0])
    expect(reportBackground).toHaveBeenCalledWith(failure)

    controller.enqueue(event(1))
    controller.enqueue(event(2))
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(batches).toEqual([[0]])

    await expect(controller.flush()).rejects.toBe(failure)
    await expect(controller.flush()).rejects.toBe(failure)
    expect(reportTerminal).toHaveBeenCalledOnce()
    expect(batches).toEqual([[0]])
    const snapshot = controller.recoverySnapshot
    expect(snapshot?.outbox.map(event => event.seq)).toEqual([0, 1, 2])
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot?.outbox)).toBe(true)
    expect(Object.isFrozen(snapshot?.outbox[0])).toBe(true)
    expect(Object.isFrozen(snapshot?.outbox[0]?.data)).toBe(true)
  })

  it('terminates an explicit flush with the original error even if notification fails', async () => {
    vi.useFakeTimers()
    const failure = stale(0, 2)
    const reportBackground = vi.fn()
    const reportTerminal = vi.fn(() => { throw new Error('listener failed') })
    const batches: number[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        batches.push(events.map(item => item.seq))
        throw failure
      },
      reportBackgroundFailure: reportBackground,
      reportTerminalConflict: reportTerminal,
    })

    controller.enqueue(event(0))
    controller.enqueue(event(1))
    await expect(controller.flush()).rejects.toBe(failure)
    expect(reportTerminal).toHaveBeenCalledOnce()
    expect(reportBackground).not.toHaveBeenCalled()
    expect(controller.recoverySnapshot?.outbox.map(event => event.seq)).toEqual([0, 1])

    controller.enqueue(event(2))
    await expect(controller.flush()).rejects.toBe(failure)
    expect(reportTerminal).toHaveBeenCalledOnce()
    expect(batches).toEqual([[0, 1]])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not retry an overlapping stale background write inside flush', async () => {
    vi.useFakeTimers()
    const gate = Promise.withResolvers<boolean>()
    const failure = stale()
    const batches: number[][] = []
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async (events) => {
        batches.push(events.map(item => item.seq))
        await gate.promise
        throw failure
      },
      reportBackgroundFailure: vi.fn(),
      reportTerminalConflict: vi.fn(),
    })

    controller.enqueue(event(0))
    await vi.advanceTimersByTimeAsync(200)
    controller.enqueue(event(1))
    const flushing = controller.flush()
    gate.resolve(true)

    await expect(flushing).rejects.toBe(failure)
    expect(batches).toEqual([[0]])
    expect(controller.recoverySnapshot?.outbox.map(event => event.seq)).toEqual([0, 1])
    await controller.settleActive()
    expect(controller.hasWork).toBe(true)
  })

  it('keeps I/O, foreign-owner, and corruption failures outside the terminal path', async () => {
    const failures = [
      new Error('ordinary I/O'),
      Object.assign(new Error('foreign writer'), { code: 'SESSION_WRITER_FOREIGN' }),
      new SessionPersistenceCorruptionError('corrupt stored log', { cause: new Error('invalid event') }),
    ]

    for (const failure of failures) {
      let attempts = 0
      const reportTerminal = vi.fn()
      const controller = new SessionWriteBehind({
        maxDelayMs: 200,
        write: async () => {
          attempts += 1
          if (attempts === 1) throw failure
        },
        reportBackgroundFailure: vi.fn(),
        reportTerminalConflict: reportTerminal,
      })
      controller.enqueue(event(0))

      await expect(controller.flush()).rejects.toBe(failure)
      expect(controller.terminalError).toBeUndefined()
      expect(controller.recoverySnapshot).toBeUndefined()
      expect(reportTerminal).not.toHaveBeenCalled()
      await expect(controller.flush()).resolves.toBeUndefined()
      expect(attempts).toBe(2)
    }
  })

  it('keeps query-pagination stale errors transient and retryable', async () => {
    const queryError = Object.assign(new Error('query cursor advanced'), {
      code: 'SESSION_QUERY_STALE_CURSOR',
    })
    let attempts = 0
    const controller = new SessionWriteBehind({
      maxDelayMs: 200,
      write: async () => {
        attempts += 1
        if (attempts === 1) throw queryError
      },
      reportBackgroundFailure: vi.fn(),
      reportTerminalConflict: vi.fn(),
    })

    controller.enqueue(event(0))
    await expect(controller.flush()).rejects.toBe(queryError)
    expect(controller.terminalError).toBeUndefined()
    await expect(controller.flush()).resolves.toBeUndefined()
    expect(attempts).toBe(2)
  })
})
