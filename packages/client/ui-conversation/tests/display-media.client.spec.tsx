// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '../src/client/locales.ts'
import { ContextInjectionRow } from '../src/client/chat/ContextInjectionRow.tsx'

afterEach(cleanup)
const t = makeTranslate(zh, commonZh)

it.each(['tool-fs', 'media-autodisplay'])('renders restored %s media while model projection is empty', async (plugin) => {
  const session = Session.create(SessionId('display-ui'))
  session.append('user/message', createUserMessage({
    source: { kind: 'plugin', plugin, ...(plugin === 'tool-fs' ? { displayOnly: true } : {}) },
    content: [
      { type: 'image', attachment: { attachmentId: AttachmentId('image'), mediaType: 'image/png', bytes: 12, width: 1, height: 1, name: 'display.png' } },
      { type: 'video', attachment: { attachmentId: AttachmentId('video'), mediaType: 'video/mp4', bytes: 12, name: 'display.mp4' } },
    ],
  }), { surfaceOp: 'append' })
  const restored = Session.create(SessionId('display-ui-restored'), JSON.parse(JSON.stringify(session.events)) as SessionEvent[])
  expect(restored.deriveMessages()).toEqual([])
  const event = restored.events[0]!
  if (event.type !== 'user/message') throw new Error('Expected restored media')
  const view = render(<ContextInjectionRow
    content={event.data.content} source={event.data.source}
    provenance={{ role: 'inject', label: plugin }} form={null} t={t}
    loadImage={vi.fn().mockResolvedValue('blob:display-image')}
    loadVideo={vi.fn().mockResolvedValue('blob:display-video')}
  />)
  await waitFor(() => {
    expect(view.getByAltText('display.png').getAttribute('src')).toBe('blob:display-image')
    expect(view.container.querySelector('video')?.getAttribute('src')).toBe('blob:display-video')
  })
  expect(view.container.querySelector('video')?.controls).toBe(true)
  fireEvent.click(view.getByAltText('display.png').closest('button')!)
  expect(view.getByRole('dialog')).toBeTruthy()
})
