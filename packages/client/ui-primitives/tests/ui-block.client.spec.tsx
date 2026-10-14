// @vitest-environment jsdom
// UiBlock (```ui fence): protocol parsing, whitelist rendering, the
// degradation ladder (bad JSON / unregistered component / entry throw), the
// streaming settle rule, and the action-button dispatch contract.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownText } from '../src/markdown/MarkdownText.tsx'
import { UiErrorBoundary } from '../src/markdown/ui-block/UiErrorBoundary.tsx'

function doc(payload: string): string {
  return `Before.\n\n\`\`\`ui\n${payload}\n\`\`\`\n\nAfter.`
}

afterEach(cleanup)

describe('ui fence block', () => {
  it('renders whitelist components from a settled fence', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { component: 'Verdict', props: { title: '选 A+B 组合', meta: '本周可开工' } },
      { component: 'KeyPoints', props: { title: '关键结论', points: ['白名单是安全底线', '两步内可见效'] } },
      { component: 'StatRow', props: { items: [{ label: '改动文件', value: 3 }, { label: '回复率', value: '38', unit: '%' }] } },
      { component: 'Progress', props: { items: [{ label: '设计', value: 100 }, { label: '开发', value: 55 }] } },
      { component: 'Timeline', props: { items: [{ time: '第一步', title: '渲染器开口' }] } },
      { component: 'Alert', props: { title: '3 个会话未跟进', desc: '再拖热度就掉了' } },
    ]))} />)
    const text = container.textContent ?? ''
    expect(text).toContain('选 A+B 组合')
    expect(text).toContain('本周可开工')
    expect(text).toContain('白名单是安全底线')
    expect(text).toContain('改动文件')
    expect(text).toContain('38')
    expect(text).toContain('100')
    expect(text).toContain('55')
    expect(text).toContain('渲染器开口')
    expect(text).toContain('3 个会话未跟进')
    expect(text).toContain('Before.')
    expect(text).toContain('After.')
  })

  it('accepts a bare object payload by wrapping it', () => {
    const { container } = render(<MarkdownText text={doc('{"component":"Verdict","props":{"title":"单对象也认"}}')} />)
    expect(container.textContent).toContain('单对象也认')
  })

  it('degrades invalid JSON to the parse-failure card with the source visible', () => {
    const { container } = render(<MarkdownText text={doc('{bad json,}')} />)
    expect(container.textContent).toContain('ui 组件解析失败')
    expect(container.textContent).toContain('{bad json,}')
  })

  it('degrades an unregistered component name without losing other entries', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { component: 'Constructor', props: {} },
      { component: 'KeyPoints', props: { points: ['旁边的组件还活着'] } },
    ]))} />)
    expect(container.textContent).toContain('未注册的组件：Constructor')
    expect(container.textContent).toContain('旁边的组件还活着')
  })

  it('keeps the fence as a plain code block while streaming', () => {
    const payload = JSON.stringify([{ component: 'Verdict', props: { title: '流式不该渲染' } }])
    const { container } = render(<MarkdownText text={doc(payload)} streaming />)
    expect(container.textContent).not.toContain('ui 组件解析失败')
    // Streaming shows the raw JSON as code, not the rendered Verdict bar.
    expect(container.querySelector('[class*="verdict"]')).toBeNull()
  })

  it('fires the action prompt through the injected dispatch on click', () => {
    const onUiAction = vi.fn()
    const payload = JSON.stringify([
      { component: 'Alert', props: { title: '待跟进', action: { label: '去跟进', prompt: '列出待跟进会话' } } },
    ])
    render(<MarkdownText text={doc(payload)} onUiAction={onUiAction} />)
    fireEvent.click(screen.getByRole('button', { name: '去跟进' }))
    expect(onUiAction).toHaveBeenCalledWith('列出待跟进会话')
  })

  it('disables the action button when no dispatch was injected', () => {
    const payload = JSON.stringify([
      { component: 'Alert', props: { title: '待跟进', action: { label: '去跟进', prompt: '列出待跟进会话' } } },
    ])
    render(<MarkdownText text={doc(payload)} />)
    expect((screen.getByRole('button', { name: '去跟进' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('missing props fall back to defaults instead of throwing', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { component: 'StatRow', props: { items: [{ value: 42 }] } },
      { component: 'Progress', props: { items: [{}] } },
      { component: 'Timeline', props: {} },
    ]))} />)
    expect(container.textContent).not.toContain('组件渲染失败')
    expect(container.textContent).toContain('42')
  })
})

describe('UiErrorBoundary', () => {
  it('shows the failure card for a throwing child without breaking siblings', () => {
    function Bomb(): never {
      throw new Error('boom')
    }
    const { container } = render(
      <div>
        <UiErrorBoundary source={'{"component":"Bomb"}'}>
          <Bomb />
        </UiErrorBoundary>
        <span>surviving sibling</span>
      </div>,
    )
    expect(container.textContent).toContain('组件渲染失败')
    expect(container.textContent).toContain('surviving sibling')
  })
})
