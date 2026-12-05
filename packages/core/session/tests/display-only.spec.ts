import { describe, expect, it } from 'vitest'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { createUserMessage, type MessageSource } from '@deepseek-ai/dsh-llm'
import { Session, SessionId, deriveEventMessage, isAppendSurfaceEvent, type SessionEvent } from '@deepseek-ai/dsh-session'

const image = {
  type: 'image' as const,
  attachment: { attachmentId: AttachmentId('display-image'), mediaType: 'image/png' as const, bytes: 12, width: 1, height: 1 },
}

describe('display-only model projection', () => {
  it.each([
    { kind: 'plugin', plugin: 'tool-fs', displayOnly: true },
    { kind: 'plugin', plugin: 'media-autodisplay' },
    { kind: 'plugin', plugin: 'media-autodisplay', displayOnly: false },
  ] satisfies MessageSource[])('retains $plugin in the transcript across restore while excluding it from requests', (source) => {
    const session = Session.create(SessionId('display'))
    const media = session.append('user/message', createUserMessage({ content: [image], source }), { surfaceOp: 'append' })
    const input = createUserMessage({ content: [{ type: 'text', text: 'Continue with text' }], source: { kind: 'user' } })
    session.append('user/message', input, { surfaceOp: 'append' })
    const serialized = JSON.stringify(session.events)
    const restored = Session.create(SessionId('restored'), JSON.parse(serialized) as SessionEvent[])
    for (const current of [session, restored]) {
      expect(current.deriveMessages()).toEqual([input])
      expect(current.surface.nodes).toEqual([0, 1])
      expect(current.events.filter(isAppendSurfaceEvent)[0]).toEqual(media)
      expect(deriveEventMessage(current.events[0]!)).toBeNull()
    }
    expect(JSON.stringify(session.events)).toBe(serialized)
  })

  it.each([
    { kind: 'user' },
    { kind: 'plugin', plugin: 'tool-fs' },
    { kind: 'plugin', plugin: 'tool-fs', displayOnly: false },
    { kind: 'plugin', plugin: 'ordinary-context' },
  ] satisfies MessageSource[])('preserves uploaded and model-input media from $kind/$plugin', (source) => {
    const session = Session.create(SessionId('model-input'))
    const message = createUserMessage({ content: [image, { type: 'text', text: 'Describe this' }], source })
    const event = session.append('user/message', message, { surfaceOp: 'append' })
    expect(deriveEventMessage(event)).toBe(event.data)
    expect(session.deriveMessages()).toEqual([message])
  })
})
