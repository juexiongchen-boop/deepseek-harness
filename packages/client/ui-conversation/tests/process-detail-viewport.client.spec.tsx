// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { ProcessDetailViewport } from '../src/client/chat/ProcessDetailViewport.tsx'

let contentHeight = 600
let resize: () => void = () => {}

beforeEach(() => {
  contentHeight = 600
  resize = () => {}
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => contentHeight)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 180)
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe(): void {}
    disconnect(): void {}
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('ProcessDetailViewport', () => {
  it('opens a running process at the latest item and a completed process at the earliest', () => {
    const running = render(<ProcessDetailViewport running><div>rows</div></ProcessDetailViewport>)
    const viewport = running.container.querySelector('[data-process-detail-viewport]') as HTMLDivElement
    expect(viewport.scrollTop).toBe(600)
    running.rerender(<ProcessDetailViewport running={false}><div>rows</div></ProcessDetailViewport>)
    // Completion freezes the current position instead of forcing a jump.
    expect(viewport.scrollTop).toBe(600)
    running.unmount()
    const completed = render(<ProcessDetailViewport running={false}><div>rows</div></ProcessDetailViewport>)
    const completedViewport = completed.container.querySelector('[data-process-detail-viewport]') as HTMLDivElement
    expect(completedViewport.scrollTop).toBe(0)
  })

  it('pauses on manual history reading and resumes near the bottom without a main scroller', () => {
    const view = render(<ProcessDetailViewport running><div>rows</div></ProcessDetailViewport>)
    const viewport = view.container.querySelector('[data-process-detail-viewport]') as HTMLDivElement
    viewport.scrollTop = 100
    fireEvent.scroll(viewport)
    contentHeight = 800
    act(() => { resize() })
    expect(viewport.scrollTop).toBe(100)
    viewport.scrollTop = 620
    fireEvent.scroll(viewport)
    contentHeight = 900
    act(() => { resize() })
    expect(viewport.scrollTop).toBe(900)
  })
})
