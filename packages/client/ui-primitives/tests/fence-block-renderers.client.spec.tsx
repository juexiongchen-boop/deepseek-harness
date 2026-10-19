// @vitest-environment jsdom
// Fence block registry + HtmlArtifactBlock: a settled ```artifact fence must
// render as a strictly sandboxed iframe (allow-scripts only, never
// allow-same-origin), streaming fences must stay plain code blocks, and
// unregistered languages must remain on the CodeBlock path.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MarkdownText } from '../src/markdown/MarkdownText.tsx'

const PAGE = '<!DOCTYPE html><html><body><h1>hello artifact</h1></body></html>'

function doc(body: string = PAGE): string {
  return `Before.\n\n\`\`\`artifact\n${body}\n\`\`\`\n\nAfter.`
}

afterEach(cleanup)

describe('artifact fence block', () => {
  it('renders a settled artifact fence as a strictly sandboxed iframe', () => {
    const { container } = render(<MarkdownText text={doc()} />)
    const frame = container.querySelector('iframe')
    expect(frame).not.toBeNull()
    // Strict isolation: scripts run, but the opaque origin can never reach
    // the parent page — allow-same-origin must never appear here.
    expect(frame!.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame!.getAttribute('srcdoc')).toContain('hello artifact')
  })

  it('shows ONLY the LoadingBlock while streaming — never the raw payload', () => {
    const { container } = render(<MarkdownText text={doc()} streaming />)
    expect(container.querySelector('iframe')).toBeNull()
    // 需求文档 §5: the reader never watches code/JSON stream by — only a
    // typed loading card with the indeterminate bar.
    expect(container.textContent).not.toContain('hello artifact')
    expect(container.textContent).toContain('HTML 页面加载中')
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
  })

  it('leaves ordinary language fences on the CodeBlock path', () => {
    const { container } = render(<MarkdownText text={'```python\nprint(1)\n```'} />)
    expect(container.querySelector('iframe')).toBeNull()
    expect(container.textContent).toContain('print(1)')
  })

  it('expands and collapses the frame viewport from the banner toggle', () => {
    const { container } = render(<MarkdownText text={doc()} />)
    const wrap = container.querySelector('iframe')!.parentElement!
    const collapsedClass = wrap.className
    fireEvent.click(screen.getByRole('button', { name: '展开' }))
    expect(wrap.className).not.toBe(collapsedClass)
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(wrap.className).toBe(collapsedClass)
  })

  it('reloads by remounting the iframe inside the same block', () => {
    const { container } = render(<MarkdownText text={doc()} />)
    const before = container.querySelector('iframe')!
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }))
    const after = container.querySelector('iframe')!
    expect(after).not.toBe(before)
    expect(after.getAttribute('sandbox')).toBe('allow-scripts')
  })
})
