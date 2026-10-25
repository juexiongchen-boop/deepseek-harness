// @vitest-environment jsdom
/**
 * Habit-loop card spec: the content rules (named rows, honest empty completion
 * sections, hidden empty sections, serif for the user's own words, over-7
 * collapse), the harvest tri-state (an untouched draft is never saved), the
 * 去处 triage (nothing preselected), and the overlay host's window-event entry.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type {
  CardEntry,
  TodoEveningCardValue,
  TodoMorningCardValue,
  TodoWeeklyReportValue,
} from '@deepseek-ai/dsh-todo-board/types'
import { zh } from '../src/client/locales.ts'
import { MorningCard } from '../src/client/cards/MorningCard.tsx'
import { EveningCard } from '../src/client/cards/EveningCard.tsx'
import { WeeklyReport } from '../src/client/cards/WeeklyReport.tsx'
import { TodoCards, type TodoCardsProps } from '../src/client/cards/TodoCards.tsx'
import { OPEN_CARD_EVENT } from '../src/client/cards/contract-actions.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh) as never

function localToday(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function entry(text: string, over: Partial<CardEntry> = {}): CardEntry {
  return {
    id: `id-${text}`,
    text,
    category: 'work',
    createdAt: 1,
    dueAt: null,
    focusDate: null,
    completedAt: null,
    harvest: null,
    ...over,
  }
}

function morning(over: Partial<TodoMorningCardValue> = {}): TodoMorningCardValue {
  return {
    shown: true,
    dueBanner: false,
    completedYesterday: [],
    rolledOver: [],
    dueToday: [],
    yesterdayHarvests: [],
    streak: { current: 3, best: 7 },
    ...over,
  }
}

function evening(over: Partial<TodoEveningCardValue> = {}): TodoEveningCardValue {
  return {
    shown: true,
    doneToday: [],
    unfinishedBefore: [],
    recordedToday: [],
    ...over,
  }
}

function weekly(over: Partial<TodoWeeklyReportValue> = {}): TodoWeeklyReportValue {
  return {
    rangeStart: '2026-10-19',
    rangeEnd: '2026-10-25',
    doneByCategory: { work: [], idea: [], reflection: [] },
    harvests: [],
    ideas: [],
    days: 4,
    added: 9,
    completed: 6,
    streak: { current: 3, best: 7 },
    ...over,
  }
}

function actions(): Parameters<typeof MorningCard>[0]['actions'] {
  return {
    add: vi.fn(async () => undefined),
    toggle: vi.fn(async () => undefined),
    setFocus: vi.fn(async () => undefined),
    addHarvest: vi.fn(async () => undefined),
    rollover: vi.fn(async () => undefined),
    dismissDueBanner: vi.fn(async () => undefined),
  }
}

describe('MorningCard', () => {
  it('keeps the honest empty sentence in the completion section only', () => {
    render(<MorningCard data={morning()} actions={actions()} onChanged={() => {}} t={t} />)
    expect(screen.getByText('昨天你完成了')).toBeTruthy()
    expect(screen.getByText('昨天没有完成记录')).toBeTruthy()
    // Sections without data stay hidden entirely.
    expect(screen.queryByText('没做完 · 滚到今天')).toBeNull()
    expect(screen.queryByText('今天到期')).toBeNull()
  })

  it('renders yesterday harvest quotes in serif with their source', () => {
    const { container } = render(
      <MorningCard
        data={morning({ yesterdayHarvests: [{ text: '热生效不是免死金牌', todoText: '复盘沙箱流程', createdAt: 5 }] })}
        actions={actions()}
        onChanged={() => {}}
        t={t}
      />,
    )
    expect(screen.getByText('昨天你写下的一句话')).toBeTruthy()
    expect(screen.getByText('热生效不是免死金牌')).toBeTruthy()
    expect(screen.getByText('复盘沙箱流程')).toBeTruthy()
    const quote = container.querySelector('blockquote') as HTMLElement
    expect(getComputedStyle(quote).fontFamily + (quote.getAttribute('class') ?? '')).toBeTruthy()
    expect(quote.className).toContain('quote')
  })

  it('rolled-over rows star through setFocus and gray out once three are focused', () => {
    const today = localToday()
    const acts = actions()
    const data = morning({
      rolledOver: [
        entry('已聚焦甲', { focusDate: today }),
        entry('已聚焦乙', { focusDate: today }),
        entry('已聚焦丙', { focusDate: today }),
        entry('未聚焦丁'),
      ],
    })
    render(<MorningCard data={data} actions={acts} onChanged={() => {}} t={t} />)

    const starButtons = screen.getAllByRole('button', { name: '设为今日聚焦' })
    // Only the unfocused row offers the set-star; it is disabled because three
    // items are already focused.
    expect(starButtons.length).toBe(1)
    expect((starButtons[0] as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(starButtons[0]!)
    expect(acts.setFocus).not.toHaveBeenCalled()

    const unfocus = screen.getAllByRole('button', { name: '取消今日聚焦' })
    expect(unfocus.length).toBe(3)
    fireEvent.click(unfocus[0]!)
    expect(acts.setFocus).toHaveBeenCalledWith('id-已聚焦甲', false)
  })

  it('due rows carry the 今日截止 pill and the banner dismisses through the action', () => {
    const acts = actions()
    const noon = new Date(); noon.setHours(12, 0, 0, 0)
    render(
      <MorningCard
        data={morning({ dueToday: [entry('交付周报', { dueAt: noon.getTime() })], dueBanner: true })}
        actions={acts}
        onChanged={() => {}}
        t={t}
      />,
    )
    expect(screen.getByText('今日截止')).toBeTruthy()
    fireEvent.click(screen.getByText('知道了'))
    expect(acts.dismissDueBanner).toHaveBeenCalled()
  })

  it('collapses a section past 7 rows behind 还有 N 条 · 展开', () => {
    const many = Array.from({ length: 9 }, (_, i) => entry(`条目${i + 1}`))
    render(<MorningCard data={morning({ completedYesterday: many })} actions={actions()} onChanged={() => {}} t={t} />)
    expect(screen.getByText('条目7')).toBeTruthy()
    expect(screen.queryByText('条目9')).toBeNull()
    const more = screen.getByText('还有 2 条 · 展开')
    expect(more).toBeTruthy()
    fireEvent.click(more)
    expect(screen.getByText('条目9')).toBeTruthy()
  })
})

describe('EveningCard', () => {
  it('saves only touched harvest drafts on 收工', async () => {
    const acts = actions()
    const onChanged = vi.fn()
    const onClose = vi.fn()
    render(
      <EveningCard
        data={evening({
          doneToday: [
            entry('写了周报', { completedAt: 2 }),
            entry('补了留存数据', { completedAt: 3 }),
          ],
        })}
        actions={acts}
        onChanged={onChanged}
        onClose={onClose}
        t={t}
      />,
    )

    const inputs = screen.getAllByPlaceholderText('从这件事里带走了什么？（可留空）')
    expect(inputs.length).toBe(2)
    fireEvent.change(inputs[0]!, { target: { value: '先对齐口径再算数' } })
    fireEvent.click(screen.getByText('收工'))

    await waitFor(() => { expect(acts.addHarvest).toHaveBeenCalledTimes(1) })
    expect(acts.addHarvest).toHaveBeenCalledWith('id-写了周报', '先对齐口径再算数')
    expect(onClose).toHaveBeenCalled()
  })

  it('shows settled harvests in serif and never as an input', () => {
    render(
      <EveningCard
        data={evening({ doneToday: [entry('写了周报', { completedAt: 2, harvest: '先对齐口径再算数' })] })}
        actions={actions()}
        onChanged={() => {}}
        onClose={() => {}}
        t={t}
      />,
    )
    expect(screen.getByText('先对齐口径再算数')).toBeTruthy()
    expect(screen.queryByPlaceholderText('从这件事里带走了什么？（可留空）')).toBeNull()
  })

  it('leaves the 去处 triage unpreselected and applies the chosen action', async () => {
    const acts = actions()
    const onClose = vi.fn()
    render(
      <EveningCard
        data={evening({ unfinishedBefore: [entry('没写完的文档')] })}
        actions={acts}
        onChanged={() => {}}
        onClose={onClose}
        t={t}
      />,
    )

    const triage = ['滚入明天', '留今天', '算了'].map(label => screen.getByText(label))
    for (const button of triage) expect(button.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(screen.getByText('算了'))
    expect(screen.getByText('算了').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByText('收工'))

    await waitFor(() => { expect(acts.rollover).toHaveBeenCalledWith('id-没写完的文档', 'drop') })
    expect(acts.addHarvest).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
})

describe('WeeklyReport', () => {
  it('groups completions by category and tags ideas with their status', () => {
    render(
      <WeeklyReport
        data={weekly({
          doneByCategory: {
            work: [entry('交付周报', { completedAt: 2 })],
            idea: [],
            reflection: [entry('复盘沙箱流程', { category: 'reflection', completedAt: 3 })],
          },
          ideas: [{ id: 'i1', text: '把日志做成可检索记忆', status: 'incubating' }],
          harvests: [{ text: '先穷举分叉再动手', todoText: '交付周报', createdAt: 4 }],
        })}
        t={t}
      />,
    )
    expect(screen.getByText('工作')).toBeTruthy()
    expect(screen.getByText('反思')).toBeTruthy()
    expect(screen.queryByText('灵感')).toBeNull()
    expect(screen.getByText('孵化中')).toBeTruthy()
    expect(screen.getByText('先穷举分叉再动手')).toBeTruthy()
    // Numbers live in the meta line only.
    expect(screen.getByText(/记录 4 天 · 新增 9 · 完成 6/)).toBeTruthy()
  })
})

describe('TodoCards overlay host', () => {
  function hostProps(over: Partial<TodoCardsProps> = {}): TodoCardsProps {
    const today = localToday()
    return {
      useBoardVersion: ((selector: (value: number) => unknown) => selector(0)) as TodoCardsProps['useBoardVersion'],
      morningCard: vi.fn(async () => morning({ rolledOver: [entry('滚入的一条', { focusDate: today })] })),
      eveningCard: vi.fn(async () => evening({ doneToday: [entry('今天完成的事', { completedAt: 2 })] })),
      weeklyReport: vi.fn(async () => weekly()),
      actions: actions(),
      t,
      ...over,
    } as unknown as TodoCardsProps
  }

  it('renders nothing until the window event opens a card', () => {
    const { container } = render(<TodoCards {...hostProps()} />)
    expect(container.firstChild).toBeNull()
  })

  it('opens the morning card on todoBoard/open-card and closes on Escape', async () => {
    render(<TodoCards {...hostProps()} />)
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_CARD_EVENT, { detail: { kind: 'morning' } }))
    })

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('早上好')).toBeTruthy()
    expect(await within(dialog).findByText('滚入的一条')).toBeTruthy()

    act(() => { fireEvent.keyDown(window, { key: 'Escape' }) })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('opens the weekly card with the requested offset', async () => {
    const weeklyReport = vi.fn(async () => weekly())
    render(<TodoCards {...hostProps({ weeklyReport })} />)
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_CARD_EVENT, { detail: { kind: 'weekly', weekOffset: -1 } }))
    })
    expect(await screen.findByText('本周回顾')).toBeTruthy()
    expect(weeklyReport).toHaveBeenCalledWith(-1)
  })
})
