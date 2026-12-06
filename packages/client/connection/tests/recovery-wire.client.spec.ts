/** B2 recovery wire frames and unary payload/value schemas. */

import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { muxFrameSchema } from '@deepseek-ai/dsh-host-apiproxy/api/events.schema'
import { FixtureApiClient } from '../src/client/fixture.ts'
import { WebApiClient } from '../src/client/web-api-client.ts'
import {
  sessionRecoveryAcknowledgeRequestSchema,
  sessionRecoveryAcknowledgeValueSchema,
  sessionRecoveryDetailsRequestSchema,
  sessionRecoveryDetailsValueSchema,
} from '@deepseek-ai/dsh-host-apiproxy/api/sessions.schema'

const SID = 'recovery-session' as SessionId

function recoveryFrame(over: Record<string, unknown> = {}) {
  return {
    type: 'session/recovery',
    sessionId: SID,
    epoch: 4,
    state: 'review',
    attempt: 1,
    pendingCount: 2,
    currentStep: '核对旧尾部',
    revision: 'rev-9',
    diagnosticCode: 'SESSION_STALE_CURSOR',
    ...over,
  }
}

describe('recovery mux frames', () => {
  it('accepts the complete recovery snapshot and the recovered lifecycle frame', () => {
    expect(muxFrameSchema.parse(recoveryFrame())).toMatchObject({
      type: 'session/recovery', sessionId: SID, epoch: 4, state: 'review', pendingCount: 2,
    })
    expect(muxFrameSchema.parse(recoveryFrame({ revision: undefined, diagnosticCode: undefined }))).toMatchObject({
      type: 'session/recovery', epoch: 4,
    })
    expect(muxFrameSchema.parse({ type: 'session/recovered', sessionId: SID, epoch: 4 })).toEqual({
      type: 'session/recovered', sessionId: SID, epoch: 4,
    })
  })

  it.each([
    ['unknown state', { state: 'retrying' }],
    ['fractional epoch', { epoch: 1.5 }],
    ['negative pending count', { pendingCount: -1 }],
    ['missing current step', { currentStep: undefined }],
  ])('rejects %s instead of passing a partial frame to runtime', (_name, over) => {
    expect(muxFrameSchema.safeParse(recoveryFrame(over)).success).toBe(false)
  })
})

describe('recovery unary schemas', () => {
  it('validates matching sessionId + epoch requests and on-demand event bodies', () => {
    const request = { sessionId: SID, epoch: 4 }
    expect(sessionRecoveryDetailsRequestSchema.parse(request)).toEqual(request)
    expect(sessionRecoveryAcknowledgeRequestSchema.parse(request)).toEqual(request)
    const event = { type: 'user/message', seq: 8, time: 100, data: { message: { content: [{ type: 'text', text: '保留正文' }] } } }
    expect(sessionRecoveryDetailsValueSchema.parse({ events: [event] })).toEqual({ events: [event] })
    expect(sessionRecoveryAcknowledgeValueSchema.parse({ acknowledged: true })).toEqual({ acknowledged: true })
  })

  it('rejects stale/invalid epochs and a false acknowledgement value', () => {
    expect(sessionRecoveryDetailsRequestSchema.safeParse({ sessionId: SID, epoch: -1 }).success).toBe(false)
    expect(sessionRecoveryAcknowledgeRequestSchema.safeParse({ sessionId: SID, epoch: '4' }).success).toBe(false)
    expect(sessionRecoveryAcknowledgeValueSchema.safeParse({ acknowledged: false }).success).toBe(false)
  })
})

describe('browser recovery unary face', () => {
  it('preserves every existing session method and routes both recovery calls through the fixture', async () => {
    const client = new FixtureApiClient()
    expect(typeof client.sessions.list).toBe('function')
    expect(typeof client.sessions.resume).toBe('function')
    await expect(client.sessions.recoveryDetails({ sessionId: SID, epoch: 4 })).resolves.toMatchObject({
      result: { ok: true, value: { events: [] } },
    })
    await expect(client.sessions.recoveryAcknowledge({ sessionId: SID, epoch: 4 })).resolves.toMatchObject({
      result: { ok: true, value: { acknowledged: true } },
    })
  })

  it('adds recovery methods without shadowing the Web carrier base methods', () => {
    const client = new WebApiClient()
    expect(typeof client.sessions.list).toBe('function')
    expect(typeof client.sessions.resume).toBe('function')
    expect(typeof client.sessions.recoveryDetails).toBe('function')
    expect(typeof client.sessions.recoveryAcknowledge).toBe('function')
  })
})
