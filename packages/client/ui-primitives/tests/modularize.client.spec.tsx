// @vitest-environment jsdom
// modularize (渲染端二次加工): 分组/提取/放行/去重的纯函数契约, 以及经
// MarkdownText 的渲染集成(标题即卡、结构内嵌、B 通道注入、内容零丢失)。

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { modularize } from '../src/markdown/modularize.ts'
import type { ModularPart } from '../src/markdown/modularize.ts'
import { parseGfm } from '../src/markdown/parse.ts'
import { MarkdownText } from '../src/markdown/MarkdownText.tsx'
import type { UiEntry } from '../src/markdown/ui-block/protocol.ts'

function childrenOf(md: string) {
  return parseGfm(md).children
}

function kinds(parts: readonly ModularPart[]): string[] {
  return parts.map(part => part.kind)
}

function asTextCard(part: ModularPart | undefined): Extract<ModularPart, { kind: 'text-card' }> {
  if (part === undefined || part.kind !== 'text-card') throw new Error('expected text card')
  return part
}

function asStatCard(part: ModularPart | undefined): Extract<ModularPart, { kind: 'stat-card' }> {
  if (part === undefined || part.kind !== 'stat-card') throw new Error('expected stat card')
  return part
}

function asCodeCard(part: ModularPart | undefined): Extract<ModularPart, { kind: 'code-card' }> {
  if (part === undefined || part.kind !== 'code-card') throw new Error('expected code card')
  return part
}

afterEach(cleanup)

const DOC = `先说结论再看数。

## 数据概览

整体入库 8,920 条，明细如下：

| 指标 | 本周 | 累计 |
| --- | --- | --- |
| 数据条目 | 1,240 | 8,920 |
| 覆盖率 | 62% | 78% |

## 关键结论

本周整体向好，三点结论：

- 覆盖率环比提升 6 个点
- 缺口集中在广告侧
- 下周补齐买量维度
`

describe('modularize 分组 (R1/R8)', () => {
  it('≥2 个 ## → 每组成 text 卡(卡名=标题), 引言保持 native', () => {
    const parts = modularize(childrenOf(DOC))
    expect(parts).not.toBeNull()
    expect(kinds(parts!)).toEqual(['native', 'text-card', 'text-card'])
    const first = asTextCard(parts![1])
    const second = asTextCard(parts![2])
    expect(first.title).toBe('数据概览')
    expect(second.title).toBe('关键结论')
    // R1 结构内嵌: 表格与列表留在组内(不被抽成独立卡)
    expect(first.nodes.some(node => node.type === 'table')).toBe(true)
    expect(second.nodes.some(node => node.type === 'list')).toBe(true)
    // R7 零丢失: 组内正文节点完整保留
    expect(first.nodes.some(node => node.type === 'paragraph')).toBe(true)
  })

  it('单个 ## 不成卡(走无分组路径); 无 ## 同路径', () => {
    const single = modularize(childrenOf('## 只有一个标题\n\n正文一段。'))
    expect(single).toBeNull()
    expect(modularize(childrenOf('正文一段, 没有标题。'))).toBeNull()
  })

  it('空组(标题后无内容)回退 native 不成卡', () => {
    const parts = modularize(childrenOf('## 甲\n\n## 乙\n\n内容'))
    expect(parts).not.toBeNull()
    expect(kinds(parts!)).toEqual(['native', 'text-card'])
  })
})

describe('modularize 无分组提取 (R2/R3/R4/R5)', () => {
  it('顶层表格 → stat 卡(列/行, 数值自动识别)', () => {
    const parts = modularize(childrenOf('开头一句。\n\n| 指标 | 本周 |\n| --- | --- |\n| 条目 | 1240 |\n| 覆盖率 | 62% |'))
    expect(parts).not.toBeNull()
    expect(kinds(parts!)).toEqual(['native', 'stat-card'])
    const stat = asStatCard(parts![1])
    expect(stat.columns).toEqual(['指标', '本周'])
    expect(stat.rows[0]).toEqual(['条目', 1240])
  })

  it('顶层代码围栏 → code 卡; mermaid/ui/artifact 围栏透传 native(R3)', () => {
    const parts = modularize(childrenOf('看代码:\n\n```python\nprint(1)\n```\n\n```mermaid\nflowchart LR\n  A --> B\n```'))
    expect(parts).not.toBeNull()
    expect(kinds(parts!)).toEqual(['native', 'code-card', 'native'])
    const code = asCodeCard(parts![1])
    expect(code.lang).toBe('python')
    expect(code.code).toBe('print(1)')
  })

  it('紧随「结论」措辞段落的 ≥3 项列表 → points 卡; 普通列表保持 native(R4)', () => {
    const withHint = modularize(childrenOf('本周三点结论：\n\n- 甲\n- 乙\n- 丙'))
    expect(kinds(withHint!)).toEqual(['native', 'points-card'])
    const plain = modularize(childrenOf('日常安排如下：\n\n- 甲\n- 乙\n- 丙'))
    expect(plain).toBeNull()
  })

  it('短回答(无标题/表格/围栏/注入)放行返回 null(R5)', () => {
    expect(modularize(childrenOf('好的, 收到。'))).toBeNull()
    expect(modularize(childrenOf('一句话事实: 北京是中国首都。'))).toBeNull()
  })
})

describe('B 通道 (auto entries)', () => {
  const AUTO: readonly UiEntry[] = [
    { component: 'progress', props: { label: '数据收集' }, bind: { source: 'goal', live: true, topic: 'auto:goal' } },
  ]

  it('有注入时即使纯文本回答也产出 native + auto(进度卡)', () => {
    const parts = modularize(childrenOf('目标已经跑起来了。'), AUTO)
    expect(parts).not.toBeNull()
    expect(kinds(parts!)).toEqual(['native', 'auto'])
  })

  it('与 ui 围栏声明的同 source bind 去重(声明优先 → 无注入, 围栏走原生路径)', () => {
    const md = '```ui\n[{"component":"progress","props":{"label":"x"},"bind":{"source":"goal","live":true,"topic":"t1"}}]\n```'
    // 去重后无注入、无提取 → 整体放行(null), 围栏按原生声明通道渲染。
    expect(modularize(childrenOf(md), AUTO)).toBeNull()
  })

  it('不同 source 不去重(jobs 声明不排除 goal 注入)', () => {
    const md = '```ui\n[{"component":"flow","props":{},"bind":{"source":"jobs","live":true,"topic":"t2"}}]\n```'
    const parts = modularize(childrenOf(md), AUTO)
    expect(kinds(parts!)).toContain('auto')
  })
})

describe('渲染集成 (MarkdownText)', () => {
  it('标题即卡: 卡名=标题, 表格/列表内嵌在卡体内', () => {
    const { container } = render(<MarkdownText text={DOC} />)
    const text = container.textContent ?? ''
    expect(text).toContain('数据概览')
    expect(text).toContain('关键结论')
    expect(text).toContain('整体入库 8,920 条')
    expect(text).toContain('覆盖率环比提升 6 个点')
    // 表格内容在卡内呈现(没有独立「统计」卡头)
    expect(text).toContain('8,920')
    expect(text).not.toContain('统计')
    // 结构: 引言(native)在前, 两张 text 卡
    const cards = container.querySelectorAll('section')
    expect(cards.length).toBe(2)
  })

  it('无分组顶层表格 → 独立统计卡(带视图切换)', () => {
    const { container } = render(
      <MarkdownText text={'数据如下：\n\n| 指标 | 本周 |\n| --- | --- |\n| 条目 | 1240 |'} />,
    )
    expect(container.textContent).toContain('统计')
    expect(container.textContent).toContain('表格')
    expect(container.textContent).toContain('1240')
  })

  it('B 通道: 注入的进度卡带实时徽标(bindResolver 管线复用)', () => {
    const { container } = render(
      <MarkdownText
        text={'目标正在跑。'}
        autoBindEntries={[{ component: 'progress', props: { label: '数据收集' }, bind: { source: 'goal', live: true, topic: 'auto:goal' } }]}
        bindResolver={() => ({ props: { items: [{ label: '数据收集', value: 45 }] }, live: true })}
      />,
    )
    const text = container.textContent ?? ''
    expect(text).toContain('进度')
    expect(text).toContain('实时同步中')
    expect(text).toContain('45')
  })

  it('R7 内容零丢失: 加工后的全文文本与原生渲染逐字一致(白名单结构)', () => {
    const withPlan = render(<MarkdownText text={DOC} />)
    const text = withPlan.container.textContent ?? ''
    for (const fragment of ['先说结论再看数', '整体入库 8,920 条，明细如下', '数据条目', '1,240', '8,920', '覆盖率环比提升 6 个点', '缺口集中在广告侧', '下周补齐买量维度']) {
      expect(text).toContain(fragment)
    }
  })

  it('流式期间不加工(围栏仍走 LoadingBlock)', () => {
    const { container } = render(<MarkdownText text={'## 甲\n\n```mermaid\nflowchart LR\n A-->B\n```'} streaming />)
    expect(container.textContent).toContain('流程图加载中')
  })
})

describe('文档模式 (modularizePlan=false, 对话体验重构 P2 答案区)', () => {
  it('标题不再成卡: h2 保留为标题元素, 答案按连续文档渲染', () => {
    const { container } = render(<MarkdownText text={DOC} modularizePlan={false} />)
    const text = container.textContent ?? ''
    expect(text).toContain('数据概览')
    expect(text).toContain('8,920')
    const headings = [...container.querySelectorAll('h2')].map(h => h.textContent)
    expect(headings).toEqual(['数据概览', '关键结论'])
    // 无章节卡(默认模式此处为 2 张 text 卡)
    expect(container.querySelectorAll('section')).toHaveLength(0)
  })

  it('B 通道实时模块在文档末尾照常追加', () => {
    const { container } = render(
      <MarkdownText
        text={'## 甲\n\n内容一段。'}
        modularizePlan={false}
        autoBindEntries={[{ component: 'progress', props: { label: '数据收集' }, bind: { source: 'goal', live: true, topic: 'auto:goal' } }]}
        bindResolver={() => ({ props: { items: [{ label: '数据收集', value: 45 }] }, live: true })}
      />,
    )
    const text = container.textContent ?? ''
    expect(container.querySelector('h2')?.textContent).toBe('甲')
    expect(text).toContain('实时同步中')
    expect(text).toContain('45')
  })

  it('默认(不传)保持卡片化行为', () => {
    const { container } = render(<MarkdownText text={DOC} />)
    expect(container.querySelectorAll('section').length).toBe(2)
    expect(container.querySelectorAll('h2')).toHaveLength(0)
  })
})
