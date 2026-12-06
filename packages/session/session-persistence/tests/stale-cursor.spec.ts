import { describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  isSessionStaleCursorError,
  SessionPersistenceRevision,
  SessionStaleCursorError,
} from '../src/index.ts'

const details = {
  sessionId: SessionId('stale-error'),
  fromSeq: 7,
  toSeq: 9,
  eventCount: 3,
  expectedRevision: SessionPersistenceRevision('source:7'),
  observedRevision: SessionPersistenceRevision('source:10'),
}

describe('SessionStaleCursorError', () => {
  it('retains the complete structured conflict and original cause', () => {
    const cause = new Error('revision changed')
    const error = new SessionStaleCursorError('stale append', { ...details, cause })

    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(SessionStaleCursorError)
    expect(error.name).toBe('SessionStaleCursorError')
    expect(error).toMatchObject({ ...details, code: 'SESSION_STALE_CURSOR', cause })
    expect(SessionStaleCursorError.is(error)).toBe(true)
    expect(isSessionStaleCursorError(error)).toBe(true)
  })

  it('supports source-missing conflicts without an observed revision', () => {
    const { observedRevision: _observedRevision, ...missingSource } = details
    const error = new SessionStaleCursorError('source disappeared', missingSource)

    expect(error.observedRevision).toBeUndefined()
    expect(error.cause).toBeUndefined()
  })

  it('uses a stable brand across constructor copies without accepting code lookalikes', () => {
    const brandedCopy = Object.assign(new Error('other module copy'), details, {
      code: 'SESSION_STALE_CURSOR',
    })
    Object.defineProperty(
      brandedCopy,
      Symbol.for('@deepseek-ai/dsh-session-persistence/SessionStaleCursorError'),
      { value: true },
    )

    expect(brandedCopy instanceof SessionStaleCursorError).toBe(true)
    expect(isSessionStaleCursorError(brandedCopy)).toBe(true)
    expect(isSessionStaleCursorError(Object.assign(new Error('query'), {
      code: 'SESSION_QUERY_STALE_CURSOR',
    }))).toBe(false)
    expect(isSessionStaleCursorError(Object.assign(new Error('spoof'), {
      code: 'SESSION_STALE_CURSOR',
    }))).toBe(false)
    expect(isSessionStaleCursorError(new SessionPersistenceCorruptionLike('corruption'))).toBe(false)
    expect(isSessionStaleCursorError(null)).toBe(false)
  })
})

/** A non-stale named error keeps the negative test independent of query modules. */
class SessionPersistenceCorruptionLike extends Error {}
