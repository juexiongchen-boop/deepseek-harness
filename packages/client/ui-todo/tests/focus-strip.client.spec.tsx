// @vitest-environment jsdom
/**
 * FocusStrip (composer-top focus strip) smoke: display-only focus list with the
 * fixed empty copy 「暂无聚焦事项」 plus the quick-record box. The strip never
 * renders focus controls — starring lives on the sidebar board and the
 * morning card only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { TodoItem } from '@deepseek-ai/dsh-todo-board/types'
import { FocusStrip, type FocusStripProps } from '../src/client/FocusStrip.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh) as never

function localToday(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function todo(id: string, text: string, over: Partial<TodoItem> = {}): TodoItem {
  return {
    id,
    text,
    done: false,
    createdAt: Date.now(),
    category: 'work',
    dueAt: null,
    completedAt: null,
    focusDate: null,
    ...over,
  }
}

/** Build strip props with a stubbed board list and a real change-counter hook. */
function harness(initial: TodoItem[]): {
  props: FocusStripProps
  calls: { list: ReturnType<typeof vi.fn>; add: ReturnType<typeof vi.fn> }
  bump: () => void
} {
  const store = [...initial]
  const calls = {
    list: vi.fn(async () => store.map(i => ({ ...i }))),
    add: vi.fn(async (text: string) => {
      const created = todo(`new-${store.length}`, text)
      store.push(created)
      return created
    }),
  }
  const versionSource = { value: 0, listeners: new Set<() => void>() }
  const useBoardVersion = ((selector: (value: number) => unknown) =>
    useSyncExternalStore(
      (notify: () => void) => {
        versionSource.listeners.add(notify)
        return () => { versionSource.listeners.delete(notify) }
      },
      () => selector(versionSource.value),
    )) as FocusStripProps['useBoardVersion']
  const bump = (): void => {
    versionSource.value += 1
    for (const listener of [...versionSource.listeners]) listener()
  }
  const props = {
    useBoardVersion,
    t,
    list: calls.list,
    add: calls.add,
  } as unknown as FocusStripProps
  return { props, calls, bump }
}

describe('FocusStrip', () => {
  it('shows 暂无聚焦事项 and the record box when nothing is focused', async () => {
    const { props } = harness([todo('a', '普通待办')])
    render(<FocusStrip {...props} />)

    expect(await screen.findByText('暂无聚焦事项')).toBeTruthy()
    expect(screen.getByLabelText('随手记一条…')).toBeTruthy()
  })

  it('lists only today-focused open items (yesterday and done ones stay out)', async () => {
    const today = localToday()
    const { props } = harness([
      todo('a', '今天聚焦甲', { focusDate: today }),
      todo('b', '今天聚焦乙', { focusDate: today, category: 'idea' }),
      todo('c', '昨天的聚焦', { focusDate: '2000-01-01' }),
      todo('d', '已完成聚焦', { focusDate: today, done: true }),
    ])
    render(<FocusStrip {...props} />)

    expect(await screen.findByText('今天聚焦甲')).toBeTruthy()
    expect(screen.getByText('今天聚焦乙')).toBeTruthy()
    expect(screen.queryByText('昨天的聚焦')).toBeNull()
    expect(screen.queryByText('已完成聚焦')).toBeNull()
    expect(screen.queryByText('暂无聚焦事项')).toBeNull()
  })

  it('Enter in the record box adds through the action and clears the draft', async () => {
    const { props, calls } = harness([])
    render(<FocusStrip {...props} />)

    const input = await screen.findByLabelText('随手记一条…')
    fireEvent.change(input, { target: { value: '记一条灵感' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => { expect(calls.add).toHaveBeenCalledWith('记一条灵感') })
    expect((input as HTMLInputElement).value).toBe('')
  })

  it('a host board change refreshes the strip', async () => {
    const today = localToday()
    const store = [todo('a', '稍后聚焦')]
    const { props, calls, bump } = harness(store)
    render(<FocusStrip {...props} />)
    await screen.findByText('暂无聚焦事项')
    const baseline = calls.list.mock.calls.length

    store[0]!.focusDate = today
    bump()
    await waitFor(() => { expect(calls.list.mock.calls.length).toBeGreaterThan(baseline) })
    expect(await screen.findByText('稍后聚焦')).toBeTruthy()
  })
})
