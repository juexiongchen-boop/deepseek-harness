// @vitest-environment jsdom
/**
 * TodoBoard interaction smoke: the add flow, the accent-checkbox toggle, the
 * inline edit cycle (double-click enters; Enter / confirm button / blur
 * commit; Escape or an empty draft cancels without a write) — plus the idea
 * incubator face: proposed rows pin to the top and open the proposal card,
 * approve/reject settle through the Remote, thoughts accumulate through the
 * expanded row, and 「立即孵化」 signals the host-plane incubator. These are
 * the behaviors a regression would silently break in the live sidebar.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { IdeaItem, ProposalItem, ThoughtItem } from '@deepseek-ai/dsh-todo-board/types'
import { TodoBoard, type TodoBoardProps } from '../src/client/TodoBoard.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh) as never

const CWD = 'F:/sandbox-workspace'

/** Local 'YYYY-MM-DD', mirroring the host's focus_date key. */
function localToday(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function idea(id: string, text: string, done = false, createdAt = 0, over: Partial<IdeaItem> = {}): IdeaItem {
  return {
    id,
    text,
    done,
    createdAt,
    category: 'idea',
    dueAt: null,
    completedAt: null,
    focusDate: null,
    incubationStatus: 'pending',
    thoughts: [],
    thoughtCount: 0,
    ...over,
  }
}

function thought(id: string, todoId: string, text: string, source: ThoughtItem['source'] = 'user'): ThoughtItem {
  return { id, todoId, text, source, createdAt: Date.now() }
}

function proposal(id: string, todoId: string): ProposalItem {
  return {
    id,
    todoId,
    requirement: '在首页加灵感采集入口',
    plan: '输入框下方加一条渐变描边入口条',
    risks: '与后续首屏改版的关系待定',
    status: 'pending',
    createdAt: Date.now(),
  }
}

interface Harness {
  props: TodoBoardProps
  calls: {
    listIdeas: ReturnType<typeof vi.fn>
    add: ReturnType<typeof vi.fn>
    toggle: ReturnType<typeof vi.fn>
    setFocus: ReturnType<typeof vi.fn>
    edit: ReturnType<typeof vi.fn>
    remove: ReturnType<typeof vi.fn>
    clearDone: ReturnType<typeof vi.fn>
    addThought: ReturnType<typeof vi.fn>
    confirmProposal: ReturnType<typeof vi.fn>
    rejectProposal: ReturnType<typeof vi.fn>
    requestIncubate: ReturnType<typeof vi.fn>
  }
  /** Simulate one host `todoBoard/changed` broadcast reaching the panel. */
  bump: () => void
}

/** Build the component props with a fixed cwd and in-memory action stubs. */
function harness(initial: IdeaItem[]): Harness {
  const store = [...initial]
  const calls = {
    listIdeas: vi.fn(async () => store.map(i => ({ ...i, thoughts: [...i.thoughts] }))),
    add: vi.fn(async (_cwd: string, text: string) => {
      const created = idea(`new-${store.length}`, text, false, Date.now())
      store.push(created)
      return { id: created.id, text: created.text, done: created.done, createdAt: created.createdAt }
    }),
    toggle: vi.fn(async (_cwd: string, id: string) => {
      const found = store.find(i => i.id === id)
      if (found === undefined) throw new Error('unknown id')
      found.done = !found.done
      return { id: found.id, text: found.text, done: found.done, createdAt: found.createdAt }
    }),
    edit: vi.fn(async (_cwd: string, id: string, text: string) => {
      const found = store.find(i => i.id === id)
      if (found === undefined) throw new Error('unknown id')
      found.text = text
      return { id: found.id, text: found.text, done: found.done, createdAt: found.createdAt }
    }),
    remove: vi.fn(async (_cwd: string, id: string) => {
      const at = store.findIndex(i => i.id === id)
      if (at >= 0) store.splice(at, 1)
    }),
    clearDone: vi.fn(async () => {
      for (let i = store.length - 1; i >= 0; i--) {
        const entry = store[i]
        if (entry !== undefined && entry.done) store.splice(i, 1)
      }
    }),
    addThought: vi.fn(async (_cwd: string, todoId: string, text: string) => {
      const found = store.find(i => i.id === todoId)
      if (found === undefined) throw new Error('unknown id')
      const created = thought(`th-${found.thoughts.length}`, todoId, text)
      found.thoughts.push(created)
      found.thoughtCount += 1
      return created
    }),
    confirmProposal: vi.fn(async (_cwd: string, proposalId: string) => {
      const found = store.find(i => i.pendingProposal?.id === proposalId)
      if (found?.pendingProposal === undefined) throw new Error('unknown proposal')
      const confirmed: ProposalItem = { ...found.pendingProposal, status: 'confirmed', confirmedAt: Date.now() }
      found.pendingProposal = confirmed
      found.incubationStatus = 'confirmed'
      return confirmed
    }),
    rejectProposal: vi.fn(async (_cwd: string, proposalId: string, reason: string) => {
      const found = store.find(i => i.pendingProposal?.id === proposalId)
      if (found?.pendingProposal === undefined) throw new Error('unknown proposal')
      const rejected: ProposalItem = { ...found.pendingProposal, status: 'rejected', rejectReason: reason }
      const folded = thought(`th-${found.thoughts.length}`, found.id, reason, 'rejection')
      found.pendingProposal = rejected
      found.incubationStatus = 'pending'
      found.thoughts.push(folded)
      found.thoughtCount += 1
      return { proposal: rejected, thought: folded }
    }),
    requestIncubate: vi.fn(async (_cwd: string, id?: string) => {
      const found = store.find(i => i.id === id)
      if (found === undefined) throw new Error('unknown id')
      found.incubationStatus = 'incubating'
    }),
    listBoard: vi.fn(async () => store.map(i => ({ ...i }))),
    setFocus: vi.fn(async (_cwd: string, id: string, focused: boolean) => {
      const found = store.find(i => i.id === id)
      if (found === undefined) throw new Error('unknown id')
      const today = localToday()
      const others = store.filter(i => !i.done && i.id !== id && i.focusDate === today).length
      if (focused && others >= 3) throw new Error('今日聚焦已满 3 条')
      found.focusDate = focused ? today : null
      return { item: { ...found }, focusCount: store.filter(i => !i.done && i.focusDate === today).length }
    }),
  }
  const useCwd = ((selector: (value: string | undefined) => unknown) => selector(CWD)) as TodoBoardProps['useCwd']
  // Faithful stand-in for the slot-bound hook: a real useSyncExternalStore
  // source so a broadcast bump re-renders the component like the live one.
  const versionSource = {
    value: 0,
    listeners: new Set<() => void>(),
  }
  const useBoardVersion = ((selector: (value: number) => unknown) =>
    useSyncExternalStore(
      (notify: () => void) => {
        versionSource.listeners.add(notify)
        return () => { versionSource.listeners.delete(notify) }
      },
      () => selector(versionSource.value),
    )) as TodoBoardProps['useBoardVersion']
  const bump = (): void => {
    versionSource.value += 1
    for (const listener of [...versionSource.listeners]) listener()
  }
  const props = {
    wide: true,
    useCwd,
    useBoardVersion,
    t,
    listIdeas: calls.listIdeas,
    listBoard: calls.listBoard,
    add: calls.add,
    toggle: calls.toggle,
    setFocus: calls.setFocus,
    edit: calls.edit,
    remove: calls.remove,
    clearDone: calls.clearDone,
    addThought: calls.addThought,
    confirmProposal: calls.confirmProposal,
    rejectProposal: calls.rejectProposal,
    requestIncubate: calls.requestIncubate,
  } as unknown as TodoBoardProps
  return { props, calls, bump }
}

describe('TodoBoard inline edit', () => {
  it('double-click enters edit mode; Enter commits through the edit action', async () => {
    const { props, calls } = harness([idea('a', '写周报', false, 1)])
    render(<TodoBoard {...props} />)

    fireEvent.doubleClick(await screen.findByText('写周报'))
    const input = await screen.findByDisplayValue('写周报')
    fireEvent.change(input, { target: { value: '  写双周报  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => { expect(calls.edit).toHaveBeenCalledWith(CWD, 'a', '写双周报') })
    expect(await screen.findByText('写双周报')).toBeTruthy()
    expect(screen.queryByDisplayValue('写双周报')).toBeNull()
  })

  it('the confirm button commits the edit', async () => {
    const { props, calls } = harness([idea('a', '旧文案', false, 1)])
    render(<TodoBoard {...props} />)

    fireEvent.doubleClick(await screen.findByText('旧文案'))
    fireEvent.change(await screen.findByDisplayValue('旧文案'), { target: { value: '新文案' } })
    fireEvent.click(screen.getByLabelText('完成编辑'))

    await waitFor(() => { expect(calls.edit).toHaveBeenCalledWith(CWD, 'a', '新文案') })
    expect(await screen.findByText('新文案')).toBeTruthy()
  })

  it('clicking away (input blur) ends editing and commits', async () => {
    const { props, calls } = harness([idea('a', '原始内容', false, 1)])
    render(<TodoBoard {...props} />)

    fireEvent.doubleClick(await screen.findByText('原始内容'))
    const input = await screen.findByDisplayValue('原始内容')
    fireEvent.change(input, { target: { value: '外部点击后的内容' } })
    fireEvent.blur(input)

    await waitFor(() => { expect(calls.edit).toHaveBeenCalledWith(CWD, 'a', '外部点击后的内容') })
    expect(await screen.findByText('外部点击后的内容')).toBeTruthy()
  })

  it('Escape cancels without calling edit', async () => {
    const { props, calls } = harness([idea('a', '保持不变', false, 1)])
    render(<TodoBoard {...props} />)

    fireEvent.doubleClick(await screen.findByText('保持不变'))
    const input = await screen.findByDisplayValue('保持不变')
    fireEvent.change(input, { target: { value: '不应保存' } })
    fireEvent.keyDown(input, { key: 'Escape' })

    await waitFor(() => { expect(screen.queryByDisplayValue('不应保存')).toBeNull() })
    expect(calls.edit).not.toHaveBeenCalled()
    expect(screen.getByText('保持不变')).toBeTruthy()
  })

  it('an emptied draft cancels without calling edit', async () => {
    const { props, calls } = harness([idea('a', '原有内容', false, 1)])
    render(<TodoBoard {...props} />)

    fireEvent.doubleClick(await screen.findByText('原有内容'))
    const input = await screen.findByDisplayValue('原有内容')
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => { expect(screen.getByText('原有内容')).toBeTruthy() })
    expect(calls.edit).not.toHaveBeenCalled()
  })
})

describe('TodoBoard checkbox and list behavior', () => {
  it('renders the real SVG check icon inside a done checkbox, not a text glyph', async () => {
    const { props } = harness([idea('a', '已完成的事', true, 1)])
    render(<TodoBoard {...props} />)

    const check = await screen.findByLabelText('标记为未完成')
    expect(check.querySelector('svg')).not.toBeNull()
    expect(check.textContent).toBe('')
    // The checkbox owns exactly that one glyph — the focus star is a sibling,
    // not part of the checkbox affordance.
    expect(check.querySelectorAll('svg').length).toBe(1)
  })

  it('toggling through the checkbox calls the toggle action', async () => {
    const { props, calls } = harness([idea('a', '待完成', false, 1)])
    render(<TodoBoard {...props} />)

    fireEvent.click(await screen.findByLabelText('标记为完成'))
    await waitFor(() => { expect(calls.toggle).toHaveBeenCalledWith(CWD, 'a') })
  })

  it('a new item lands at the top of the open partition', async () => {
    const { props, calls } = harness([idea('a', '旧的待办', false, 1)])
    const { container } = render(<TodoBoard {...props} />)
    await screen.findByText('旧的待办')

    fireEvent.change(screen.getByPlaceholderText('添加待办，回车确认'), { target: { value: '新的待办' } })
    fireEvent.keyDown(screen.getByPlaceholderText('添加待办，回车确认'), { key: 'Enter' })

    await waitFor(() => { expect(calls.add).toHaveBeenCalledWith(CWD, '新的待办') })
    await screen.findByText('新的待办')
    const rows = [...container.querySelectorAll('section div')].filter(el => el.textContent?.includes('待办'))
    const labels = [...container.querySelectorAll('span[title]')].map(el => el.textContent ?? '')
    expect(labels.findIndex(l => l.includes('新的待办'))).toBeLessThan(labels.findIndex(l => l.includes('旧的待办')))
    expect(rows.length).toBeGreaterThan(0)
  })
})

describe('TodoBoard idea incubator face', () => {
  it('a proposed todo pins above newer open items and shows the 待确认 pill', async () => {
    const { props } = harness([
      idea('old', '待确认的事', false, 1, { incubationStatus: 'proposed', pendingProposal: proposal('p1', 'old'), thoughtCount: 2 }),
      idea('new', '更新的普通待办', false, 99),
    ])
    const { container } = render(<TodoBoard {...props} />)

    await screen.findByText('待确认的事')
    const labels = [...container.querySelectorAll('span[title]')].map(el => el.textContent ?? '')
    expect(labels.findIndex(l => l.includes('待确认的事'))).toBeLessThan(labels.findIndex(l => l.includes('更新的普通待办')))
    expect(screen.getByText('待确认')).toBeTruthy()
    expect(screen.getByText('方案已出 · 点我查看，确认或打回')).toBeTruthy()
  })

  it('clicking a proposed row opens the proposal card; 通过 settles through confirmProposal', async () => {
    const { props, calls } = harness([
      idea('a', '首页加灵感采集入口', false, 1, { incubationStatus: 'proposed', pendingProposal: proposal('p1', 'a'), thoughtCount: 2 }),
    ])
    render(<TodoBoard {...props} />)

    fireEvent.click(await screen.findByText('首页加灵感采集入口'))
    expect(await screen.findByText('输入框下方加一条渐变描边入口条')).toBeTruthy()

    fireEvent.click(screen.getByText('通过'))
    await waitFor(() => { expect(calls.confirmProposal).toHaveBeenCalledWith(CWD, 'p1') })

    // The card stays open per the accepted preview: the footer is replaced by
    // the green terminal bar and the header pill flips green; closing is the
    // operator's own gesture (× or the mask).
    expect(await screen.findByText(/已确认 · 方案已转为落地任务输入/)).toBeTruthy()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('已确认')).toBeTruthy()
    expect(screen.queryByText('通过')).toBeNull()
    expect(screen.queryByText('打回')).toBeNull()

    // After closing, the list row keeps the green 已确认 pill.
    fireEvent.click(within(dialog).getByLabelText('关闭'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByText('已确认')).toBeTruthy()
  })

  it('打回 collects a reason, calls rejectProposal, and folds a rejection thought back', async () => {
    const { props, calls } = harness([
      idea('a', '首页加灵感采集入口', false, 1, { incubationStatus: 'proposed', pendingProposal: proposal('p1', 'a') }),
    ])
    render(<TodoBoard {...props} />)

    fireEvent.click(await screen.findByText('首页加灵感采集入口'))
    fireEvent.click(await screen.findByText('打回'))
    fireEvent.change(screen.getByPlaceholderText('例：入口不要放首屏，放到工作台里'), { target: { value: '入口放到工作台里' } })
    fireEvent.click(screen.getByText('确认打回'))

    await waitFor(() => { expect(calls.rejectProposal).toHaveBeenCalledWith(CWD, 'p1', '入口放到工作台里') })

    // The card stays open per the accepted preview: the red terminal bar
    // echoes the reason inline and the header pill flips red.
    expect(await screen.findByText(/已打回 · 意见：入口放到工作台里/)).toBeTruthy()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('已打回')).toBeTruthy()
    expect(within(dialog).queryByText('通过')).toBeNull()

    // Closing the card returns the row to the normal pool; expanding it shows
    // the folded rejection thought.
    fireEvent.click(within(dialog).getByLabelText('关闭'))
    fireEvent.click(await screen.findByText('首页加灵感采集入口'))
    expect(await screen.findByText('入口放到工作台里')).toBeTruthy()
  })

  it('expanding a normal row accumulates a thought through addThought', async () => {
    const { props, calls } = harness([idea('a', '知识图谱联动', false, 1)])
    render(<TodoBoard {...props} />)

    fireEvent.click(await screen.findByText('知识图谱联动'))
    const input = await screen.findByPlaceholderText('追加想法，回车累积')
    fireEvent.change(input, { target: { value: '节点大小映射调用频次' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => { expect(calls.addThought).toHaveBeenCalledWith(CWD, 'a', '节点大小映射调用频次') })
    expect(await screen.findByText('节点大小映射调用频次')).toBeTruthy()
    // The v2 thought badge is a bulb line-icon + count (no 💡 emoji): the row
    // badge and the header's open-count badge both render the bare number.
    expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText(/💡/)).toBeNull()
  })

  it('the expanded pending row offers 立即孵化, signalling requestIncubate', async () => {
    const { props, calls } = harness([idea('a', '知识图谱联动', false, 1)])
    render(<TodoBoard {...props} />)

    fireEvent.click(await screen.findByText('知识图谱联动'))
    fireEvent.click(await screen.findByText('立即孵化'))

    await waitFor(() => { expect(calls.requestIncubate).toHaveBeenCalledWith(CWD, 'a') })
    expect(await screen.findByText('孵化中')).toBeTruthy()
  })

  it('the header shows a pending-proposal badge with the awaiting count', async () => {
    const { props } = harness([
      idea('a', '待确认甲', false, 1, { incubationStatus: 'proposed', pendingProposal: proposal('p1', 'a') }),
      idea('b', '待确认乙', false, 2, { incubationStatus: 'proposed', pendingProposal: proposal('p2', 'b') }),
      idea('c', '普通待办', false, 3),
    ])
    render(<TodoBoard {...props} />)

    await screen.findByText('普通待办')
    expect(screen.getByTitle('待确认方案').textContent).toBe('2')
  })

  it('a host todoBoard/changed broadcast reloads the ideas list on its own', async () => {
    const { props, calls, bump } = harness([idea('a', '初始待办', false, 1)])
    render(<TodoBoard {...props} />)

    await screen.findByText('初始待办')
    const baseline = calls.listIdeas.mock.calls.length
    expect(baseline).toBeGreaterThan(0)

    // A proposal drafted by the background timer arrives: the panel refetches
    // without any operator gesture.
    act(() => { bump() })
    await waitFor(() => { expect(calls.listIdeas.mock.calls.length).toBeGreaterThan(baseline) })
  })
})

describe('TodoBoard habit-loop rows', () => {
  it('the row star focuses an item through setFocus and reflects the focused state', async () => {
    const { props, calls } = harness([idea('a', '写周报', false, 1)])
    render(<TodoBoard {...props} />)

    const row = (await screen.findByText('写周报')).closest('[class*="item"]') as HTMLElement
    const star = within(row).getByRole('button', { name: '设为今日聚焦' })
    fireEvent.click(star)

    await waitFor(() => { expect(calls.setFocus).toHaveBeenCalledWith(CWD, 'a', true) })
    // The host broadcast reloads the list; the stubbed setFocus already stored
    // focusDate, so the refetched item renders as focused.
    await waitFor(() => { expect(within(row).getByRole('button', { name: '取消今日聚焦' })).toBeTruthy() })
  })

  it('with three items focused the remaining stars are disabled and grayed', async () => {
    const today = localToday()
    const { props } = harness([
      idea('a', '一', false, 1, { focusDate: today }),
      idea('b', '二', false, 2, { focusDate: today }),
      idea('c', '三', false, 3, { focusDate: today }),
      idea('d', '四', false, 4),
    ])
    render(<TodoBoard {...props} />)

    await screen.findByText('四')
    expect(screen.getByText('今日聚焦 3/3')).toBeTruthy()
    const row = screen.getByText('四').closest('[class*="item"]') as HTMLElement
    const star = within(row).getByRole('button', { name: '设为今日聚焦' }) as HTMLButtonElement
    expect(star.disabled).toBe(true)
    expect(star.className).toContain('starMuted')
  })

  it('a due-today row carries the 今日截止 pill and the due wash', async () => {
    const noon = new Date()
    noon.setHours(12, 0, 0, 0)
    const { props } = harness([
      idea('a', '交付周报', false, 1, { dueAt: noon.getTime() }),
      idea('b', '无截止', false, 2),
    ])
    render(<TodoBoard {...props} />)

    const dueRow = (await screen.findByText('交付周报')).closest('[class*="item"]') as HTMLElement
    expect(within(dueRow).getByText('今日截止')).toBeTruthy()
    expect(dueRow.className).toContain('itemDue')
    const plainRow = screen.getByText('无截止').closest('[class*="item"]') as HTMLElement
    expect(within(plainRow).queryByText('今日截止')).toBeNull()
  })

  it('category marks render per category (dot / light dot / hollow ring)', async () => {
    const { props } = harness([
      idea('a', '工作项', false, 1, { category: 'work' }),
      idea('b', '灵感项', false, 2, { category: 'idea' }),
      idea('c', '反思项', false, 3, { category: 'reflection' }),
    ])
    const { container } = render(<TodoBoard {...props} />)

    await screen.findByText('工作项')
    expect(container.querySelectorAll('[class*="catWork"]').length).toBe(1)
    expect(container.querySelectorAll('[class*="catIdea"]').length).toBe(1)
    expect(container.querySelectorAll('[class*="catReflection"]').length).toBe(1)
  })
})
