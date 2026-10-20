// StatModule (统计模块 M3, 工程文档 §5): the multi-view data module —
// table (always available) / bar / pie / gantt. Bar and pie go through
// echarts loaded by DYNAMIC import on first use (~1MB stays out of the
// entry bundle); gantt is a lightweight self-drawn range bar (the echarts
// custom-series route was evaluated and dropped: heavy for a 4-bar view).
// Data arrives either as v1 StatRow items (label/value pairs → a 2-column
// table) or as the protocol's data: { columns, rows }. The view toggle is
// client-side state; every color reads dsw tokens (skin follows).

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import css from './StatModule.module.css'
import { asRecordArray, asString, asStringArray, asTone } from './protocol.ts'

export interface StatModuleData {
  readonly columns: readonly string[]
  readonly rows: readonly (readonly (string | number)[])[]
}

export interface StatModuleProps {
  /** View whitelist shown in the toggle (subset of table/bar/pie/gantt). */
  readonly views?: readonly ('table' | 'bar' | 'pie' | 'gantt')[] | undefined
  /** Initially active view; defaults to table. */
  readonly defaultView?: string | undefined
  /** Protocol data shape. Absent when the caller passed v1 items instead. */
  readonly data?: StatModuleData | undefined
  /** v1 StatRow shape (label/value) — normalized into a 2-column table. */
  readonly items?: readonly { readonly label: string; readonly value: string | number; readonly unit?: string | undefined }[] | undefined
}

type StatView = 'table' | 'bar' | 'pie' | 'gantt'

const ALL_VIEWS: readonly StatView[] = ['table', 'bar', 'pie', 'gantt']

export function statModuleProps(raw: Record<string, unknown>): StatModuleProps {
  const dataRaw = typeof raw.data === 'object' && raw.data !== null ? raw.data as Record<string, unknown> : undefined
  const data: StatModuleData | undefined = dataRaw === undefined ? undefined : {
    columns: asStringArray(dataRaw.columns),
    rows: asRecordArray(dataRaw.rows).length === 0 && !Array.isArray(dataRaw.rows)
      ? []
      : (Array.isArray(dataRaw.rows) ? dataRaw.rows : []).map(row =>
        Array.isArray(row) ? row.map(cell => typeof cell === 'number' ? cell : String(cell)) : [],
      ),
  }
  const items = asRecordArray(raw.items).map(item => ({
    label: asString(item.label, '—'),
    value: typeof item.value === 'number' ? item.value : asString(item.value, '—'),
    unit: asString(item.unit) || undefined,
  }))
  const views = asStringArray(raw.views)
    .map(view => asTone(view, ALL_VIEWS, 'table' as const))
    .filter((view, index, list) => list.indexOf(view) === index)
  return {
    views: views.length > 0 ? views : undefined,
    defaultView: asString(raw.defaultView) || undefined,
    data,
    ...(items.length > 0 ? { items } : {}),
  }
}

/** Normalize both input shapes into one table model. */
function toData(props: StatModuleProps): StatModuleData {
  if (props.data !== undefined && props.data.columns.length > 0) return props.data
  const items = props.items ?? []
  return {
    columns: ['指标', '数值'],
    rows: items.map(item => [item.label, `${item.value}${item.unit ?? ''}`]),
  }
}

/** Numeric pairs for chart views: [label, number] rows only. */
function toPairs(data: StatModuleData): readonly { readonly label: string; readonly value: number }[] {
  const pairs: { label: string; value: number }[] = []
  for (const row of data.rows) {
    const label = row[0]
    const raw = row[1]
    const value = typeof raw === 'number' ? raw : Number(String(raw).replace(/[^\d.-]/g, ''))
    if (typeof label === 'string' && Number.isFinite(value)) pairs.push({ label, value })
  }
  return pairs
}

/** dsw token value at call time (chart options need concrete colors). */
function token(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value === '' ? fallback : value
}

/** Alpha-ify a concrete color (hex or rgb/rgba()) for single-hue gradients. */
function toAlpha(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (hex !== null) {
    const raw = hex[1] ?? ''
    const full = raw.length === 3 ? raw.split('').map(c => c + c).join('') : raw
    const num = Number.parseInt(full, 16)
    return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`
  }
  const rgb = /rgba?\(([^)]+)\)/.exec(color)
  if (rgb !== null) {
    const parts = (rgb[1] ?? '').split(',').map(part => part.trim())
    return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`
  }
  return color
}

type EchartsGradientStop = { offset: number; color: string }

type EchartsApi = {
  init: (el: HTMLElement) => { setOption: (option: unknown) => void; resize: () => void; dispose: () => void }
  graphic: { LinearGradient: new (x: number, y: number, x2: number, y2: number, stops: readonly EchartsGradientStop[]) => unknown }
}

/** One-time dynamic echarts load (literal specifiers so the bundler splits the chunk); failures degrade to the table view. */
async function loadEcharts(): Promise<EchartsApi> {
  const [core, charts, components, renderers] = await Promise.all([
    import('echarts/core'),
    import('echarts/charts'),
    import('echarts/components'),
    import('echarts/renderers'),
  ])
  const echarts = core as unknown as {
    use: (mods: unknown[]) => void
    init: EchartsApi['init']
    graphic: EchartsApi['graphic']
  }
  echarts.use([
    charts.BarChart, charts.PieChart,
    components.GridComponent, components.TooltipComponent, components.LegendComponent,
    renderers.CanvasRenderer,
  ])
  return { init: el => echarts.init(el), graphic: echarts.graphic }
}

function ChartPane({ view, pairs }: { view: 'bar' | 'pie'; pairs: readonly { label: string; value: number }[] }): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let disposed = false
    let chart: { setOption: (option: unknown) => void; resize: () => void; dispose: () => void } | null = null
    loadEcharts()
      .then((api) => {
        if (disposed || hostRef.current === null) return
        const accent = token('--dsw-alias-state-business-primary', '#2563eb')
        const ink = token('--dsw-alias-label-primary', '#1c1917')
        try {
          chart = api.init(hostRef.current)
          // 设计规范（用户拍板 2026-10-20）：柱体倒挂式渐变——底部 100% 透明、顶部 80% 不透明。
          const barColor = new api.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: toAlpha(accent, 0.8) },
            { offset: 1, color: toAlpha(accent, 0) },
          ])
          chart.setOption(view === 'bar'
            ? {
              grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
              tooltip: {},
              xAxis: { type: 'category', data: pairs.map(p => p.label), axisLabel: { color: ink } },
              yAxis: { type: 'value', axisLabel: { color: ink }, splitLine: { lineStyle: { opacity: 0.2 } } },
              series: [{ type: 'bar', data: pairs.map(p => p.value), itemStyle: { color: barColor, borderRadius: [6, 6, 0, 0] } }],
            }
            : {
              tooltip: {},
              legend: { bottom: 0, textStyle: { color: ink } },
              series: [{
                type: 'pie',
                radius: ['42%', '68%'],
                data: pairs.map(p => ({ name: p.label, value: p.value })),
                itemStyle: { borderRadius: 6, borderWidth: 2, borderColor: 'rgba(255,255,255,.6)' },
              }],
            })
          chart.resize()
        } catch {
          // No canvas (jsdom, exotic embeds): degrade instead of breaking the card.
          chart = null
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- cleanup may flip it first
          if (!disposed) setFailed(true)
        }
      })
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- cleanup may flip it first
      .catch(() => { if (!disposed) setFailed(true) })
    return () => {
      disposed = true
      try {
        chart?.dispose()
      } catch {
        // A half-initialized chart may throw on dispose (no real canvas) — ignore.
      }
    }
  }, [view, pairs])
  if (failed) return <div className={css.chartFallback}>图表引擎在当前环境不可用，请切回表格视图</div>
  return <div ref={hostRef} className={css.chartHost} />
}

function GanttPane({ data }: { data: StatModuleData }): ReactNode {
  // Rows shaped [任务, 开始, 结束] — dates parse best-effort; unparsable rows
  // are skipped rather than breaking the view.
  const bars = useMemo(() => {
    const parsed = data.rows
      .map(row => ({ label: String(row[0] ?? '—'), start: Date.parse(String(row[1])), end: Date.parse(String(row[2])) }))
      .filter(bar => Number.isFinite(bar.start) && Number.isFinite(bar.end) && bar.end >= bar.start)
    if (parsed.length === 0) return undefined
    const min = Math.min(...parsed.map(bar => bar.start))
    const max = Math.max(...parsed.map(bar => bar.end))
    const span = Math.max(1, max - min)
    return { bars: parsed, min, span }
  }, [data])
  if (bars === undefined) return <div className={css.chartFallback}>甘特视图需要 [任务, 开始日期, 结束日期] 结构的数据</div>
  return (
    <div className={css.gantt}>
      {bars.bars.map((bar, index) => (
        <div key={index} className={css.ganttRow}>
          <span className={css.ganttLabel}>{bar.label}</span>
          <span className={css.ganttTrack}>
            <span
              className={css.ganttBar}
              style={{
                left: `${((bar.start - bars.min) / bars.span) * 100}%`,
                width: `${Math.max(2, ((bar.end - bar.start) / bars.span) * 100)}%`,
              }}
            />
          </span>
        </div>
      ))}
    </div>
  )
}

export function StatModule(props: StatModuleProps): ReactNode {
  const data = useMemo(() => toData(props), [props])
  const available = (props.views ?? ALL_VIEWS).filter(view => view !== 'gantt' || data.rows.length > 0)
  const initial = asTone(props.defaultView, ALL_VIEWS, 'table' as const)
  const [view, setView] = useState<StatView>(available.includes(initial) ? initial : 'table')
  const pairs = useMemo(() => toPairs(data), [data])
  const showToggle = available.length > 1
  return (
    <div className={css.root}>
      {showToggle && (
        <div className={css.toggle} role="tablist">
          {available.map(option => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={view === option}
              className={`${css.toggleChip} ${view === option ? css.toggleOn : ''}`}
              onClick={() => { setView(option) }}
            >
              {option === 'table' ? '表格' : option === 'bar' ? '柱状' : option === 'pie' ? '饼图' : '甘特'}
            </button>
          ))}
        </div>
      )}
      {view === 'table' && (
        <table className={css.table}>
          <thead>
            <tr>{data.columns.map((column, index) => <th key={index}>{column}</th>)}</tr>
          </thead>
          <tbody>
            {data.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>{data.columns.map((_, colIndex) => <td key={colIndex}>{row[colIndex] ?? ''}</td>)}</tr>
            ))}
          </tbody>
        </table>
      )}
      {(view === 'bar' || view === 'pie') && <ChartPane view={view} pairs={pairs} />}
      {view === 'gantt' && <GanttPane data={data} />}
    </div>
  )
}
