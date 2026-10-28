// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { ProcessLiveRow, ProcessSummaryRow } from '../src/client/chat/ProcessSummaryRow.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh)

describe('ProcessLiveRow', () => {
  const base = {
    turn: 1,
    stats: { tools: 3, edits: 1, searches: 1, seconds: null },
    current: { kind: 'tool', name: 'pwsh', running: true } as const,
    turnStart: null,
    expanded: false,
    t,
  }

  it('shows 工作过程 · 进行中 with counters and the current step, no 全部完成', () => {
    const view = render(<ProcessLiveRow {...base} onToggle={() => {}} />)
    expect(view.getByText(/工作过程/)).toBeTruthy()
    expect(view.getByText(/进行中/)).toBeTruthy()
    expect(view.queryByText(/全部完成/)).toBeNull()
    expect(view.getByText(/3 次工具调用/)).toBeTruthy()
    expect(view.getByText(/1 次编辑/)).toBeTruthy()
    expect(view.getByText(/正在调用 pwsh/)).toBeTruthy()
    // No turn/start in window: the clock stays hidden.
    expect(view.queryByText(/用时/)).toBeNull()
  })

  it('renders settled-tool and context variants of the current step', () => {
    const done = render(
      <ProcessLiveRow {...base} current={{ kind: 'tool', name: 'grep', running: false }} onToggle={() => {}} />,
    )
    expect(done.getByText(/grep 已完成/)).toBeTruthy()
    const ctx = render(<ProcessLiveRow {...base} current={{ kind: 'context' }} onToggle={() => {}} />)
    expect(ctx.getByText(/上下文注入/)).toBeTruthy()
  })

  it('renders waiting and assistant variants inside the same live card', () => {
    const waiting = render(<ProcessLiveRow {...base} current={{ kind: 'waiting' }} onToggle={() => {}} />)
    expect(waiting.getByText(/等待模型输出/)).toBeTruthy()
    const assistant = render(<ProcessLiveRow {...base} current={{ kind: 'assistant', running: true }} onToggle={() => {}} />)
    expect(assistant.getByText(/正在生成回复/)).toBeTruthy()
  })

  it('ticks the clock from the logged turn/start', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(100_000)
      const view = render(
        <ProcessLiveRow {...base} turnStart={90_000} onToggle={() => {}} />,
      )
      expect(view.getByText(/用时 10s/)).toBeTruthy()
      act(() => {
        vi.advanceTimersByTime(3000)
      })
      expect(view.getByText(/用时 13s/)).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('fires onToggle with the turn id and mirrors the expanded chevron state', () => {
    const onToggle = vi.fn()
    const view = render(<ProcessLiveRow {...base} onToggle={onToggle} />)
    const btn = view.getByRole('button')
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(btn)
    expect(onToggle).toHaveBeenCalledWith(1)
  })
})

describe('ProcessSummaryRow (unchanged contract)', () => {
  it('still renders the closed-turn bar with 全部完成 and duration', () => {
    const view = render(
      <ProcessSummaryRow
        turn={2}
        stats={{ tools: 2, edits: 1, searches: 1, seconds: 42 }}
        expanded={false}
        onToggle={() => {}}
        t={t}
      />,
    )
    expect(view.getByText(/全部完成/)).toBeTruthy()
    expect(view.getByText(/用时 42s/)).toBeTruthy()
  })
})
