// @vitest-environment jsdom
// UiBlock (```ui fence): protocol parsing, whitelist rendering, the
// degradation ladder (bad JSON / unregistered component / entry throw), the
// streaming settle rule, and the action-button dispatch contract.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownText } from '../src/markdown/MarkdownText.tsx'
import { UiBlock } from '../src/markdown/ui-block/UiBlock.tsx'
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
    // 100% progress now reads 已完成 (bare 100 不再出现).
    expect(text).toContain('已完成')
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

  it('shows ONLY the LoadingBlock while streaming — never raw JSON', () => {
    const payload = JSON.stringify([{ component: 'Verdict', props: { title: '流式不该渲染' } }])
    const { container } = render(<MarkdownText text={doc(payload)} streaming />)
    expect(container.querySelector('[class*="verdict"]')).toBeNull()
    // 需求文档 §5: typed loading card instead of the streaming payload.
    expect(container.textContent).toContain('模块卡加载中')
    expect(container.textContent).not.toContain('流式不该渲染')
    expect(container.textContent).not.toContain('component')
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
    expect(screen.getByRole('button', { name: '去跟进' }).hasAttribute('disabled')).toBe(true)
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

describe('modular-answer modules (M1-M7 协议)', () => {
  it('reads the module name from `module` (alias of component)', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { module: 'points', props: { title: '总结', points: ['module 键生效'] } },
    ]))} />)
    expect(container.textContent).toContain('module 键生效')
  })

  it('renders the text module as markdown (M1, incl. 散文内容)', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { module: 'text', props: { md: '正文里的**加粗**与[链接](https://example.com)' } },
    ]))} />)
    expect(container.querySelector('strong')?.textContent).toBe('加粗')
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com')
  })

  it('renders stat / progress module aliases onto the v1 components', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { module: 'stat', props: { items: [{ label: '条目', value: 1240 }] } },
      { module: 'progress', props: { items: [{ label: '入库', value: 45 }] } },
    ]))} />)
    expect(container.textContent).toContain('1240')
    expect(container.textContent).toContain('45')
  })

  it('renders the code module through CodeBlock (M7)', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { module: 'code', props: { lang: 'typescript', code: 'const a = 1' } },
    ]))} />)
    expect(container.textContent).toContain('const a = 1')
  })

  it('renders the html module as a sandboxed iframe (M6)', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { module: 'html', props: { html: '<!DOCTYPE html><html><body>m6 body</body></html>' } },
    ]))} />)
    const frame = container.querySelector('iframe')
    expect(frame).not.toBeNull()
    expect(frame!.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame!.getAttribute('srcdoc')).toContain('m6 body')
  })

  it('parses bind and merges resolver data OVER static props (P1 hook)', () => {
    const payload = JSON.stringify([
      { module: 'stat', props: { items: [{ label: '静态', value: 0 }] }, bind: { source: 'usage', live: true } },
    ])
    const { container } = render(
      <UiBlock
        code={payload}
        bindResolver={() => ({ props: { items: [{ label: '实时', value: 99 }] }, live: true })}
      />,
    )
    expect(container.textContent).toContain('实时')
    expect(container.textContent).toContain('99')
    expect(container.textContent).not.toContain('静态')
    // The live badge rides the resolution into the module card chrome.
    expect(container.textContent).toContain('实时同步中')
  })

  it('re-executes the settled render when bindTick bumps (live repaint)', () => {
    const payload = doc(JSON.stringify([
      { module: 'stat', props: {}, bind: { source: 'usage', live: true } },
    ]))
    const data = { current: [{ label: 'v', value: 1 }] }
    const resolver = () => ({ props: { items: data.current }, live: true })
    const { container, rerender } = render(
      <MarkdownText text={payload} bindResolver={resolver} bindTick={1} />,
    )
    expect(container.textContent).toContain('1')
    data.current = [{ label: 'v', value: 2 }]
    rerender(<MarkdownText text={payload} bindResolver={resolver} bindTick={2} />)
    expect(container.textContent).toContain('2')
    expect(container.textContent).not.toContain('1')
  })

  it('drops an invalid bind silently and still renders the entry', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { module: 'points', props: { points: ['bind 坏了也要渲染'] }, bind: { source: 'not-a-source' } },
    ]))} />)
    expect(container.textContent).toContain('bind 坏了也要渲染')
  })

  it('tolerates case-drifted names (model writes "alert"/"Stat"/"KeyPoints" variants)', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { component: 'alert', props: { title: '小写 alert 也要渲染' } },
      { component: 'KEYPOINTS', props: { points: ['全大写也能中'] } },
      { module: 'Stat', props: { items: [{ label: '大小写漂移', value: 7 }] } },
    ]))} />)
    expect(container.textContent).not.toContain('未注册的组件')
    expect(container.textContent).toContain('小写 alert 也要渲染')
    expect(container.textContent).toContain('全大写也能中')
    expect(container.textContent).toContain('大小写漂移')
  })

  it('shows 已完成 instead of a bare 100 when progress is complete', () => {
    const { container } = render(<MarkdownText text={doc(JSON.stringify([
      { module: 'progress', props: { items: [{ label: '入库', value: 100 }, { label: '清洗', value: 45 }] } },
    ]))} />)
    expect(container.textContent).toContain('已完成')
    expect(container.textContent).toContain('45')
    expect(container.textContent).not.toMatch(/>\s*100\s*</)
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
