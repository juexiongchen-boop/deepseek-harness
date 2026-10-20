// modularize (渲染端二次加工, 需求文档 R1-R8): a PURE, deterministic
// pre-render transform over the mdast top level. It never parses text,
// never calls an LLM, and never rewrites content — top-level nodes are
// only REGROUPED (R7: every node ends up in exactly one part, so the
// rendered output is byte-identical in content to the native render).
//
// Rules (需求文档 §4):
//   R1 标题即卡, 结构内嵌 — ≥2 个 ## 标题 → 每组成 text 卡(卡名=标题),
//        组内一切(表格/列表/代码/围栏)留在组内由 renderBlocks 原生内嵌;
//        第一个 ## 之前的引言保持 native(裸渲染, R8)。
//   R2 无分组时顶层结构独立成卡 — 0-1 个 ##: 顶层 GFM 表格 → stat 卡,
//        顶层代码围栏(非 mermaid/ui/artifact) → code 卡,
//        总结位列表(紧随「要点/结论/总结/关键」措辞段落, ≥3 项) → points 卡。
//   R3 声明围栏(mermaid/ui/artifact)永远透传 native。
//   R5 短回答放行 — 无分组且无可提取结构且无注入时返回 null(整体原生)。
//   B 通道 — autoEntries(活跃 goal/jobs 的实时进度实例)追加在末尾;
//        与树内 ui 围栏声明的同 source bind 去重(声明优先, 需求 §4.5)。

import type * as Md from 'mdast'
import { parseUiEntries } from './ui-block/protocol.ts'
import type { UiEntry } from './ui-block/protocol.ts'

export type ModularPart =
  | { readonly kind: 'native'; readonly nodes: readonly Md.RootContent[] }
  | { readonly kind: 'text-card'; readonly title: string; readonly nodes: readonly Md.RootContent[] }
  | { readonly kind: 'stat-card'; readonly columns: readonly string[]; readonly rows: readonly (readonly (string | number)[])[] }
  | { readonly kind: 'code-card'; readonly lang: string | undefined; readonly code: string }
  | { readonly kind: 'points-card'; readonly title: string | undefined; readonly points: readonly string[] }
  | { readonly kind: 'auto'; readonly entries: readonly UiEntry[] }

/** 总结位列表的触发措辞（R4 窄条件）。 */
const SUMMARY_WORDS = /要点|结论|总结|关键/

/** 单元格含非纯文本行内节点(数学/强调/链接/行内码等)时不提取——stat 卡
 * 按纯文本渲染会把这些打成字面量, 保真优先退回原生表格渲染。 */
function cellHasRichInline(cell: Md.TableCell): boolean {
  return cell.children.some(child => child.type !== 'text')
}

/** Extract plain text from a node's phrasing children (text/inlineCode only — enough for titles/cells). */
function plainText(node: unknown): string {
  if (typeof node !== 'object' || node === null) return ''
  const record = node as { value?: unknown; children?: unknown }
  if (typeof record.value === 'string') return record.value
  if (!Array.isArray(record.children)) return ''
  return (record.children as unknown[]).map(plainText).join('')
}

function tableParts(node: Md.Table): { columns: readonly string[]; rows: readonly (readonly (string | number)[])[] } | undefined {
  const [head, ...body] = node.children
  if (head === undefined) return undefined
  if (node.children.some(row => row.children.some(cellHasRichInline))) return undefined
  const columns = head.children.map(cell => plainText(cell).trim())
  if (columns.length === 0) return undefined
  const rows = body.map(row => row.children.map((cell): string | number => {
    const raw = plainText(cell).trim()
    if (raw === '') return ''
    const numeric = Number(raw.replace(/[,%\s]/g, ''))
    return raw.replace(/[,%\s]/g, '') !== '' && Number.isFinite(numeric) ? numeric : raw
  }))
  return { columns, rows }
}

/** R2 单节点提取: 可成卡返回 part, 否则 undefined(留在 native)。 */
function extractModule(node: Md.RootContent, previous: Md.RootContent | undefined): ModularPart | undefined {
  if (node.type === 'table') {
    const table = tableParts(node)
    return table === undefined ? undefined : { kind: 'stat-card', columns: table.columns, rows: table.rows }
  }
  if (node.type === 'code') {
    // R3: 声明围栏(mermaid/ui/artifact)透传 native, 不提取。
    if (node.lang === 'mermaid' || node.lang === 'ui' || node.lang === 'artifact') return undefined
    // 空围栏走原生 stock <pre> 路径(历史契约), 不成卡。
    if (node.value.trim() === '') return undefined
    return { kind: 'code-card', lang: node.lang ?? undefined, code: node.value }
  }
  if (node.type === 'list' && node.children.length >= 3 && previous?.type === 'paragraph') {
    const hint = plainText(previous)
    if (SUMMARY_WORDS.test(hint)) {
      return {
        kind: 'points-card',
        title: undefined,
        points: node.children.map(item => plainText(item).trim()).filter(text => text !== ''),
      }
    }
  }
  return undefined
}

/** 树内 ui 围栏声明过的 bind source 集合（B 通道去重: 声明优先）。 */
function declaredBindSources(children: readonly Md.RootContent[]): ReadonlySet<string> {
  const sources = new Set<string>()
  for (const node of children) {
    if (node.type === 'code' && node.lang === 'ui') {
      const entries = parseUiEntries(node.value)
      if (entries !== null) {
        for (const entry of entries) {
          if (entry.bind !== undefined) sources.add(entry.bind.source)
        }
      }
    }
  }
  return sources
}

/**
 * The transform. Returns null when nothing should change (R5: no grouping,
 * nothing extractable, no auto entries) so the caller keeps the native path.
 * @param children - mdast root children of ONE settled text block.
 * @param autoEntries - host-supplied live instances (active goal/jobs).
 */
export function modularize(children: readonly Md.RootContent[], autoEntries: readonly UiEntry[] = []): readonly ModularPart[] | null {
  const declared = declaredBindSources(children)
  const autos = autoEntries.filter(entry => entry.bind !== undefined && !declared.has(entry.bind.source))

  const headingIndexes = children
    .map((node, index) => (node.type === 'heading' && node.depth === 2 ? index : -1))
    .filter(index => index >= 0)

  const parts: ModularPart[] = []
  if (headingIndexes.length >= 2) {
    // R1 标题即卡(结构内嵌) + R8 引言 native
    const first = headingIndexes[0] ?? 0
    if (first > 0) parts.push({ kind: 'native', nodes: children.slice(0, first) })
    for (let g = 0; g < headingIndexes.length; g++) {
      const start = headingIndexes[g] ?? 0
      const end = g + 1 < headingIndexes.length ? (headingIndexes[g + 1] ?? children.length) : children.length
      const heading = children[start]
      const title = heading === undefined ? '' : plainText(heading).trim()
      const body = children.slice(start + 1, end)
      // 空组(标题后无内容)不成卡, 回退 native 保持节奏
      if (body.length === 0 || title === '') {
        parts.push({ kind: 'native', nodes: children.slice(start, end) })
      } else {
        parts.push({ kind: 'text-card', title, nodes: body })
      }
    }
  } else {
    // R2 无分组: 顶层结构独立成卡; R5 全 native 且无注入 → null
    let buffer: Md.RootContent[] = []
    const flush = (): void => {
      if (buffer.length > 0) parts.push({ kind: 'native', nodes: buffer })
      buffer = []
    }
    for (let index = 0; index < children.length; index++) {
      const node = children[index]
      if (node === undefined) continue
      const extracted = extractModule(node, children[index - 1])
      if (extracted === undefined) {
        buffer.push(node)
      } else {
        flush()
        parts.push(extracted)
      }
    }
    flush()
    if (autos.length === 0 && parts.every(part => part.kind === 'native')) return null
  }

  if (autos.length > 0) parts.push({ kind: 'auto', entries: autos })
  return parts
}
