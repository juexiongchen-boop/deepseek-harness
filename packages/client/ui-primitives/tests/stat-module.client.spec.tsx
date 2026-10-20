// @vitest-environment jsdom
// StatModule (统计模块 M3): table default, the view toggle, both data input
// shapes, and the gantt structural fallback. echarts itself is not asserted
// in jsdom (no canvas) — bar/pie degrade to the fallback note, and the real
// chart rendering is verified on the sandbox instance.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StatModule, statModuleProps } from '../src/markdown/ui-block/StatModule.tsx'

// The unit spec never exercises the real chart engine (jsdom has no canvas
// and zrender's rAF loop would zombie-error after the test): echarts is
// mocked to an init that throws, so ChartPane takes its degradation path.
// Real bar/pie rendering is verified on the sandbox instance.
vi.mock('echarts/core', () => ({
  use: () => {},
  init: () => ({
    setOption: () => { throw new Error('no canvas in jsdom') },
    resize: () => {},
    dispose: () => {},
  }),
}))
vi.mock('echarts/charts', () => ({ BarChart: {}, PieChart: {} }))
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }))
vi.mock('echarts/renderers', () => ({ CanvasRenderer: {} }))

afterEach(cleanup)

const TABLE_DATA = {
  columns: ['指标', '本周', '累计'],
  rows: [
    ['数据条目', 1240, 8920],
    ['覆盖率', '62%', '78%'],
  ],
}

describe('StatModule', () => {
  it('renders the table view by default from protocol data', () => {
    const { container } = render(<StatModule data={TABLE_DATA} />)
    expect(container.textContent).toContain('指标')
    expect(container.textContent).toContain('数据条目')
    expect(container.textContent).toContain('1240')
    expect(container.textContent).toContain('78%')
    expect(container.querySelector('table')).not.toBeNull()
  })

  it('normalizes v1 items into a 2-column table', () => {
    const { container } = render(
      <StatModule items={[{ label: '已完成轮次', value: 2 }, { label: '轮次上限', value: 8 }]} />,
    )
    expect(container.textContent).toContain('指标')
    expect(container.textContent).toContain('已完成轮次')
    expect(container.textContent).toContain('8')
  })

  it('shows the view toggle and keeps table as the safe default', () => {
    render(<StatModule data={TABLE_DATA} views={['table', 'bar', 'pie']} />)
    const chips = screen.getAllByRole('tab')
    expect(chips.map(chip => chip.textContent)).toEqual(['表格', '柱状', '饼图'])
    expect(chips[0]?.getAttribute('aria-selected')).toBe('true')
  })

  it('honors defaultView when it is in the whitelist', () => {
    render(<StatModule
      data={{ columns: ['任务', '开始', '结束'], rows: [['清洗', '进行中', '未知']] }}
      views={['table', 'gantt']}
      defaultView="gantt"
    />)
    // gantt with unparsable dates → structural fallback note (not a crash).
    expect(screen.getByText(/甘特视图需要/)).toBeTruthy()
  })

  it('renders gantt bars for [任务, 开始, 结束] date rows', () => {
    const { container } = render(<StatModule
      data={{ columns: ['任务', '开始', '结束'], rows: [['拉取', '2026-10-01', '2026-10-05'], ['清洗', '2026-10-03', '2026-10-09']] }}
      views={['table', 'gantt']}
      defaultView="gantt"
    />)
    expect(container.textContent).toContain('拉取')
    expect(container.textContent).toContain('清洗')
  })

  it('switches views on chip click (bar degrades gracefully in jsdom)', async () => {
    render(<StatModule data={TABLE_DATA} views={['table', 'bar']} />)
    fireEvent.click(screen.getByRole('tab', { name: '柱状' }))
    expect(screen.getByRole('tab', { name: '柱状' }).getAttribute('aria-selected')).toBe('true')
    // Mocked engine throws on setOption → the degradation note appears.
    await screen.findByText(/图表引擎在当前环境不可用/, undefined, { timeout: 8000 })
  })
})

describe('statModuleProps coercion', () => {
  it('reads views/defaultView/data and drops unknown views', () => {
    const props = statModuleProps({
      views: ['table', 'bar', 'not-a-view', 'table'],
      defaultView: 'bar',
      data: TABLE_DATA,
    })
    expect(props.views).toEqual(['table', 'bar'])
    expect(props.defaultView).toBe('bar')
    expect(props.data?.rows[0]?.[1]).toBe(1240)
  })

  it('coerces bare rows and string cells defensively', () => {
    const props = statModuleProps({ data: { columns: ['a'], rows: [[1, 'x'], 'not-a-row'] } })
    expect(props.data?.rows).toEqual([[1, 'x'], []])
  })
})
