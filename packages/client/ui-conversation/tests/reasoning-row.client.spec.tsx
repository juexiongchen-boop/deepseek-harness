// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { AssistantMarkdown } from '../src/client/chat/AssistantMarkdown.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh)

// RichBlocks process-area contract (user-approved demo): the collapsed
// reasoning row is a pure status line — icon + title + state tag — with NO
// inline text preview; the body only appears after an explicit click.
describe('ReasoningRow', () => {
  it('collapsed settled row shows the title with NO state tag and no reasoning preview', () => {
    const view = render(
      <AssistantMarkdown
        t={t}
        blocks={[{ kind: 'reasoning', text: 'Inspect the session\nCheck persistence' }]}
        streaming={false}
      />,
    )
    expect(view.getByText('思考')).toBeTruthy()
    // Completion is the default, not a status worth a badge (user 拍板).
    expect(view.queryByText('完成')).toBeNull()
    expect(view.queryByText('运行中')).toBeNull()
    expect(view.queryByText('Inspect the session')).toBeNull()
    expect(view.queryByText('Check persistence')).toBeNull()
  })

  it('collapsed streaming row shows the 运行中 tag and still no preview', () => {
    const view = render(
      <AssistantMarkdown
        t={t}
        blocks={[{ kind: 'reasoning', text: 'Newest reasoning tokens' }]}
        streaming
      />,
    )
    // The a11y visually-hidden status and the visible tag both carry the text.
    expect(view.getAllByText('运行中').length).toBeGreaterThan(0)
    expect(view.queryByText('完成')).toBeNull()
    expect(view.queryByText('Newest reasoning tokens')).toBeNull()
  })

  it('expands on row click to reveal the body, then collapses again', () => {
    const view = render(
      <AssistantMarkdown
        t={t}
        blocks={[{ kind: 'reasoning', text: 'Inspect the session\nCheck persistence' }]}
        streaming={false}
      />,
    )
    const row = view.getByRole('button')
    expect(row.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(view.getByText(/Inspect the session/)).toBeTruthy()
    expect(view.getByText(/Check persistence/)).toBeTruthy()
    expect(view.container.querySelector('[class*="thinkBody"]')).not.toBeNull()

    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(view.queryByText('Inspect the session')).toBeNull()
  })

  it('expanded row renders plain prose, no IN card', () => {
    const view = render(
      <AssistantMarkdown
        t={t}
        blocks={[{ kind: 'reasoning', text: 'Inspect the session\nCheck persistence' }]}
        streaming={false}
      />,
    )
    fireEvent.click(view.getByRole('button'))
    expect(view.queryByText('IN')).toBeNull()
    expect(view.container.querySelector('[class*="ioCard"]')).toBeNull()
  })

  it('hideReasoning drops the whole row (closed collapsed turn)', () => {
    const view = render(
      <AssistantMarkdown
        t={t}
        hideReasoning
        blocks={[{ kind: 'reasoning', text: 'hidden thinking' }, { kind: 'text', text: 'visible answer' }]}
        streaming={false}
      />,
    )
    expect(view.queryByText('思考')).toBeNull()
    expect(view.getByText('visible answer')).toBeTruthy()
  })
})
