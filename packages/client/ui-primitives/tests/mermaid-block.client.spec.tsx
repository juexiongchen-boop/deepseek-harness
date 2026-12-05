// @vitest-environment jsdom
// MermaidBlock error containment: a failed mermaid.render() must never leave
// mermaid's own "Syntax error in text" bomb graphic behind in document.body.
// Real mermaid renders into a temporary <div id="d<id>"><svg id="<id>">
// appended to document.body and, by default, draws the error graphic into it
// before throwing — outside React's tree, so nothing removed it. The fix is
// suppressErrorRendering (mermaid cleans up and just throws) plus defensive
// removal of any body-level residue in the failure/unmount paths.

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MermaidBlock } from '../src/markdown/MermaidBlock.tsx'

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn<(id: string, code: string) => Promise<{ svg: string }>>(),
}))

vi.mock('mermaid', () => ({ default: mermaid }))

afterEach(cleanup)

beforeEach(() => {
  mermaid.render.mockReset()
})

/** No mermaid temp element may survive as a direct child of document.body. */
function expectNoBodyResidue() {
  for (const child of Array.from(document.body.children)) {
    expect(child.id.startsWith('dmermaid-block-')).toBe(false)
    expect(child.id.startsWith('mermaid-block-')).toBe(false)
  }
}

describe('MermaidBlock', () => {
  it('initializes mermaid with suppressErrorRendering so failed renders never paint the error bomb', async () => {
    mermaid.render.mockResolvedValue({ svg: '<svg></svg>' })
    render(<MermaidBlock code={'flowchart TD\n  A-->B'} />)
    await waitFor(() => expect(mermaid.initialize).toHaveBeenCalled())
    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        securityLevel: 'strict',
        suppressErrorRendering: true,
        // Natural size + horizontal scroll, never shrink-to-fit (readability 拍板).
        flowchart: expect.objectContaining({ useMaxWidth: false }),
      }),
    )
  })

  it('shows the fallback and removes the leaked temp div when render fails', async () => {
    mermaid.render.mockImplementation(async (id: string) => {
      // Simulate real mermaid's failure side effect (without
      // suppressErrorRendering): leave <div id="d<id>"><svg id="<id>"> in
      // document.body, then throw.
      const div = document.createElement('div')
      div.id = `d${id}`
      const svg = document.createElement('svg')
      svg.id = id
      div.append(svg)
      document.body.append(div)
      throw new Error('Parse error on line 1')
    })
    render(<MermaidBlock code={'flowchart TD\n  A[oops(]'} />)

    // The source stays visible behind the failure badge.
    await waitFor(() => expect(screen.getByText('mermaid 渲染失败')).toBeTruthy())
    expect(screen.getByText(/A\[oops\(]/)).toBeTruthy()
    expectNoBodyResidue()
  })

  it('renders the svg inside the wrap div on success with no body-level residue', async () => {
    mermaid.render.mockImplementation(async (id: string) => ({
      svg: `<svg id="${id}" data-diagram="ok"></svg>`,
    }))
    const { container } = render(<MermaidBlock code={'flowchart TD\n  A-->B'} />)

    await waitFor(() => expect(container.querySelector('svg[data-diagram="ok"]')).not.toBeNull())
    // The rendered svg lives inside the component, not under document.body.
    expect(container.querySelector('svg')?.parentElement).not.toBe(document.body)
    expectNoBodyResidue()
  })

  it('cleans up a body-level temp element on unmount', async () => {
    let leaked: HTMLDivElement | undefined
    mermaid.render.mockImplementation(async (id: string) => {
      leaked = document.createElement('div')
      leaked.id = `d${id}`
      document.body.append(leaked)
      return { svg: '<svg></svg>' }
    })
    const { unmount } = render(<MermaidBlock code={'flowchart TD\n  A-->B'} />)
    await waitFor(() => expect(leaked).toBeDefined())

    unmount()
    expect(document.body.contains(leaked!)).toBe(false)
  })
})
