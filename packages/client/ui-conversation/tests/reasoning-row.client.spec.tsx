// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { AssistantMarkdown } from '../src/client/chat/AssistantMarkdown.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh)

// RichBlocks process-area contract (v2, user 拍板 2026-10-18): the collapsed
// reasoning row is icon + title + a one-line content OUTLINE (first line of
// the reasoning) — the body itself still only appears after an explicit
// click. A collapsed row previews its content, not just its type.
describe('ReasoningRow', () => {
  it('collapsed settled row shows the title and the first-line outline, no state tag', () => {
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
    // The outline previews the FIRST line; the rest of the body stays hidden.
    expect(view.getByText('Inspect the session')).toBeTruthy()
    expect(view.queryByText('Check persistence')).toBeNull()
  })

  it('the outline strips heading and bold markers and skips blank lines', () => {
    const view = render(
      <AssistantMarkdown
        t={t}
        blocks={[{ kind: 'reasoning', text: '\n## **计划**\n先查日志' }]}
        streaming={false}
      />,
    )
    expect(view.getByText('计划')).toBeTruthy()
    expect(view.queryByText('先查日志')).toBeNull()
  })

  it('a blank reasoning renders no outline, just the title', () => {
    const view = render(
      <AssistantMarkdown
        t={t}
        blocks={[{ kind: 'reasoning', text: '  \n  ' }]}
        streaming={false}
      />,
    )
    expect(view.getByText('思考')).toBeTruthy()
    expect(view.container.querySelector('[class*="outline"]')).toBeNull()
  })

  it('collapsed streaming row shows the 运行中 tag next to the outline', () => {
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
    expect(view.getByText('Newest reasoning tokens')).toBeTruthy()
  })

  it('expands on row click to reveal the body; the outline yields to it', () => {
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
    // Open: the collapsed chrome (title outline) hides with the body visible.
    expect(view.container.querySelector('[class*="outline"]')).toBeNull()

    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    // Back to the outline-only state: body gone, first line previewed again.
    expect(view.container.querySelector('[class*="thinkBody"]')).toBeNull()
    expect(view.getByText('Inspect the session')).toBeTruthy()
    expect(view.queryByText('Check persistence')).toBeNull()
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

  it('hideReasoning drops the whole row (managed collapsed turn)', () => {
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

  it('hideText folds narration text while reasoning and non-text blocks stay', () => {
    const view = render(
      <AssistantMarkdown
        t={t}
        hideText
        blocks={[
          { kind: 'reasoning', text: 'chain outline' },
          { kind: 'text', text: 'mid-turn narration' },
          { kind: 'other', block: { type: 'mystery' } },
        ]}
        streaming={false}
      />,
    )
    // The narration text folds; the reasoning row and the unknown block stay.
    expect(view.queryByText('mid-turn narration')).toBeNull()
    expect(view.getByText('思考')).toBeTruthy()
    expect(view.getByText(/未知内容块/)).toBeTruthy()
  })

  it('hideText on a text-only narration step collapses the whole shell', () => {
    const view = render(
      <AssistantMarkdown
        t={t}
        hideText
        blocks={[{ kind: 'text', text: 'mid-turn narration' }]}
        streaming={false}
      />,
    )
    expect(view.queryByText('mid-turn narration')).toBeNull()
    expect(view.container.textContent).toBe('')
  })
})
