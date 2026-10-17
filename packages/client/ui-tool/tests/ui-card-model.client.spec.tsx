// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'

import type { RunningToolCall, ToolResultNode } from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { OUTPUT_JSON_MAX_CHARS, outputJsonModel, uiCardModel } from '../src/client/tool/models/ui-card-model.ts'
import { ToolRow } from '../src/client/tool/components/ToolRow.tsx'
import { GenericToolCard, type GenericToolCardProps } from '../src/client/tool/toolviews/GenericToolCard.tsx'
import { zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'

afterEach(() => {
  cleanup()
})

// Mirrors the real lookup chain (conversation namespace, then common).
const t: GenericToolCardProps['t'] = makeTranslate(zh, commonZh)

const running = (over?: Partial<RunningToolCall>): RunningToolCall => ({
  callId: 'c1', name: 'get_goal', argsRaw: '{}',
  turn: 1, step: 1, time: 1_000, callView: null, subCalls: [], ...over,
})

const GOAL_JSON = JSON.stringify({
  goal: {
    id: 'g1', revision: 3, objective: '把长文本输出组件化', phase: 'active',
    roundsStarted: 2, maxGoalRounds: 8,
  },
  activation: 'armed',
})

const goalResult = (text: string, over?: Partial<ToolResultNode>): ToolResultNode => ({
  kind: 'tool-result', seq: 10, time: 2_000, callId: 'c1',
  call: { name: 'get_goal', argsRaw: '{}' },
  callTime: 1_000,
  content: [{ type: 'text', text }], isError: false, callView: null, resultView: null, subCalls: [], ...over,
})

/** Parse a mapper payload back into entries for shape assertions. */
function entries(code: string): { component: string; props: Record<string, unknown> }[] {
  const parsed: unknown = JSON.parse(code)
  expect(Array.isArray(parsed)).toBe(true)
  return parsed as { component: string; props: Record<string, unknown> }[]
}

describe('ui-card-model', () => {
  it('maps a settled goal result into Verdict + StatRow + Progress entries', () => {
    const card = uiCardModel('get_goal', goalResult(GOAL_JSON))
    expect(card).not.toBeNull()
    const list = entries(card!.code)
    expect(list.map(e => e.component)).toEqual(['Verdict', 'StatRow', 'Progress'])
    expect(list[0]!.props.title).toBe('把长文本输出组件化')
    expect(list[0]!.props.meta).toBe('active · 修订 3')
    // 2 of 8 budget rounds = 25%.
    expect(list[2]!.props.items).toEqual([{ label: '轮次预算', value: 25 }])
  })

  it('shares the goal mapper across all three goal verbs', () => {
    for (const name of ['get_goal', 'create_goal', 'update_goal']) {
      expect(uiCardModel(name, goalResult(GOAL_JSON))).not.toBeNull()
    }
  })

  it('renders the empty-goal verdict when the value carries goal:null', () => {
    const card = uiCardModel('get_goal', goalResult(JSON.stringify({ goal: null })))
    expect(card).not.toBeNull()
    const list = entries(card!.code)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ component: 'Verdict', props: { title: '当前没有进行中的目标' } })
  })

  it('adds a red Alert and skips Progress for a blocked, uncapped goal', () => {
    const blocked = JSON.stringify({
      goal: {
        id: 'g1', revision: 5, objective: 'x', phase: 'blocked',
        roundsStarted: 3, maxGoalRounds: 0,
        blockedReason: { code: 'tests-fail', message: '构建三次未过' },
      },
    })
    const card = uiCardModel('update_goal', goalResult(blocked))
    const list = entries(card!.code)
    expect(list.map(e => e.component)).toEqual(['Verdict', 'StatRow', 'Alert'])
    expect(list[0]!.props.tone).toBe('red')
    expect(list[2]!.props).toMatchObject({ tone: 'red', title: '目标被阻塞', desc: '构建三次未过' })
  })

  it('returns null while running, for unmapped tools, and for non-JSON output', () => {
    expect(uiCardModel('get_goal', running())).toBeNull()
    expect(uiCardModel('bash', goalResult(GOAL_JSON, { call: { name: 'bash', argsRaw: '{}' } }))).toBeNull()
    expect(uiCardModel('get_goal', goalResult('GOAL_TOOL_INVALID_UPDATE: bad revision', { isError: true }))).toBeNull()
    expect(uiCardModel('get_goal', goalResult('{"notGoal":true}'))).toBeNull()
  })

  it('outputJsonModel accepts objects and arrays, rejects primitives and prose', () => {
    expect(outputJsonModel('{"a":1}')).toEqual({ a: 1 })
    expect(outputJsonModel('[1,2]')).toEqual([1, 2])
    expect(outputJsonModel('  {"a":1}  ')).toEqual({ a: 1 })
    expect(outputJsonModel('123')).toBeNull()
    expect(outputJsonModel('true')).toBeNull()
    expect(outputJsonModel('null')).toBeNull()
    expect(outputJsonModel('not json at all')).toBeNull()
    expect(outputJsonModel('{truncated')).toBeNull()
    expect(outputJsonModel(null)).toBeNull()
    expect(outputJsonModel('')).toBeNull()
  })

  it('outputJsonModel leaves oversized payloads as raw text', () => {
    const huge = `{"pad":"${'x'.repeat(OUTPUT_JSON_MAX_CHARS)}"}`
    expect(huge.length).toBeGreaterThan(OUTPUT_JSON_MAX_CHARS)
    expect(outputJsonModel(huge)).toBeNull()
  })
})

describe('ToolRow semantic cards', () => {
  const rowProps = {
    t,
    variant: 'others' as const, icon: <i data-testid="tool-icon" />, title: 'Tool call',
    summary: 'get_goal', body: '{}', state: 'ok' as const,
  }

  it('renders the curated ui card in place of the IN/OUT sections', () => {
    const card = uiCardModel('get_goal', goalResult(GOAL_JSON))!
    const view = render(<ToolRow {...rowProps} ui={card} output={GOAL_JSON} />)
    fireEvent.click(view.getByRole('button'))
    expect(view.getByText('把长文本输出组件化')).toBeTruthy()
    expect(view.getByText('已完成轮次')).toBeTruthy()
    // The ui card owns the whole body: no gutter labels, no raw JSON dump.
    expect(view.queryByText('IN')).toBeNull()
    expect(view.queryByText('OUT')).toBeNull()
  })

  it('renders a JsonTree in the OUT section when the output is JSON', () => {
    const view = render(
      <ToolRow {...rowProps} body={null} output='{"jobs":3,"ok":true}' outputJson={{ jobs: 3, ok: true }} />,
    )
    fireEvent.click(view.getByRole('button'))
    expect(view.getByText('OUT')).toBeTruthy()
    expect(view.getByText('jobs:')).toBeTruthy()
    // The raw JSON text is gone from the section.
    expect(view.queryByText('{"jobs":3,"ok":true}')).toBeNull()
  })

  it('keeps raw OUT text for non-JSON output (outputJson null)', () => {
    const view = render(<ToolRow {...rowProps} body={null} output="plain prose result" />)
    fireEvent.click(view.getByRole('button'))
    expect(view.getByText('plain prose result')).toBeTruthy()
  })

  it('a ui card alone makes the row expandable', () => {
    const card = uiCardModel('get_goal', goalResult(GOAL_JSON))!
    const view = render(<ToolRow {...rowProps} body={null} output={null} ui={card} />)
    expect(view.getByRole('button').getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(view.getByRole('button'))
    expect(view.getByText('把长文本输出组件化')).toBeTruthy()
  })
})

describe('GenericToolCard semantic integration', () => {
  const props = (toolName: string, block: RunningToolCall | ToolResultNode): GenericToolCardProps => ({
    callId: 'c1', toolName, block, openFile: vi.fn(), t,
  })

  it('a settled get_goal row expands into the curated goal card', () => {
    const view = render(<GenericToolCard {...props('get_goal', goalResult(GOAL_JSON))} />)
    fireEvent.click(view.getByRole('button'))
    expect(view.getByText('把长文本输出组件化')).toBeTruthy()
    expect(view.queryByText('OUT')).toBeNull()
  })

  it('an unmapped tool with JSON output expands into a JsonTree', () => {
    const mcpResult = goalResult('{"title":"demo","play":1200}', {
      call: { name: 'mcp__bilibili__get_video_info', argsRaw: '{"video_id":"BV1"}' },
    })
    const view = render(<GenericToolCard {...props('mcp__bilibili__get_video_info', mcpResult)} />)
    fireEvent.click(view.getByRole('button'))
    expect(view.getByText('OUT')).toBeTruthy()
    expect(view.getByText('title:')).toBeTruthy()
    expect(view.getByText('play:')).toBeTruthy()
  })

  it('an unmapped tool with prose output keeps the raw text section', () => {
    const prose = goalResult('Saved shared context record abc.', {
      call: { name: 'context_write', argsRaw: '{"content":"x"}' },
    })
    const view = render(<GenericToolCard {...props('context_write', prose)} />)
    fireEvent.click(view.getByRole('button'))
    expect(view.getByText('Saved shared context record abc.')).toBeTruthy()
  })
})
