/**
 * Untrusted assistant-Markdown renderer over the direct mdast pipeline:
 * `parse.ts` grammars, the incremental streaming parser, and `render.tsx`.
 * While a message streams, all but the trailing two blocks freeze as cached
 * React elements and only the source tail behind them re-parses per chunk,
 * so per-chunk work tracks the tail size instead of the whole reply. Frozen
 * blocks keep their source-offset keys when they cross the freeze boundary,
 * so React reconciles instead of remounting. Known deviation while
 * streaming: a reference-style link or footnote whose definition sits on the
 * other side of the freeze boundary renders literally until the settled
 * full parse self-heals it.
 */

import { memo, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { IncrementalMarkdownParser } from './incremental.ts'
import { parseGfm, parseGfmWithMath } from './parse.ts'
import { renderModularParts } from './ModularAnswer.tsx'
import { modularize } from './modularize.ts'
import {
  collectReferenceTargets, createReferenceTargets, renderBlocks, renderFootnoteSection,
  wrapBlockChildren,
} from './render.tsx'
import type { MarkdownCodeLabels, MarkdownFileMentions, MarkdownRenderContext, ReferenceTargets } from './render.tsx'
import type { UiBindResolver, UiEntry } from './ui-block/protocol.ts'
import 'katex/dist/katex.min.css'
import css from './MarkdownText.module.css'

export type { MarkdownCodeLabels, MarkdownFileMentions } from './render.tsx'

/** One settled full render: parse with math, resolve references, append the footnote section. */
function renderSettled(
  text: string,
  codeLabels: MarkdownCodeLabels | undefined,
  fileMentions: MarkdownFileMentions | undefined,
  onUiAction: ((prompt: string) => void) | undefined,
  bindResolver: UiBindResolver | undefined,
  autoBindEntries: readonly UiEntry[] | undefined,
  modularizePlan: boolean,
): ReactNode[] {
  const root = parseGfmWithMath(text)
  const targets = createReferenceTargets()
  collectReferenceTargets(root.children, targets)
  const context: MarkdownRenderContext = {
    streaming: false,
    codeLabels,
    fileMentions,
    uiAction: onUiAction,
    bindResolver,
    targets,
    footnoteOrder: [],
    footnoteCounts: new Map(),
  }
  const autos = autoBindEntries ?? []
  // 渲染端二次加工（需求 R1-R8 + B 通道）: 确定性 regroup——标题即卡 /
  // 无分组提卡 / 短回答放行(null)。加工只在 settle 的完整树上执行;
  // renderModularParts 急切执行 renderBlocks(脚注状态在此落地), 之后再算脚注区。
  if (modularizePlan) {
    const plan = modularize(root.children, autos)
    if (plan !== null) {
      const modular = renderModularParts(plan, context)
      const section = renderFootnoteSection(context)
      return section === null ? modular : [...modular, '\n', section]
    }
  }
  const blocks = wrapBlockChildren(
    renderBlocks(root.children.map((node, index) => ({ node, key: index })), context),
    false,
  )
  // Document mode (对话体验重构 P2 答案区): no card regrouping — but the
  // B-channel live modules still append after the flowing document.
  if (!modularizePlan && autos.length > 0) {
    const autoPlan = modularize([], autos)
    if (autoPlan !== null) blocks.push(...renderModularParts(autoPlan, context))
  }
  const section = renderFootnoteSection(context)
  return section === null ? blocks : [...blocks, '\n', section]
}

/**
 * Streaming render state for one growing message: the incremental parser,
 * the frozen blocks' cached elements, and the reference/footnote state their
 * rendering consumed (footnote numbering assigned to frozen references is
 * final, so the tail continues from a copy of it each frame).
 */
class StreamingRenderer {
  private readonly parser = new IncrementalMarkdownParser(parseGfm)
  private generation = -1
  private frozenCount = 0
  private frozenElements: ReactNode[] = []
  private frozenTargets: ReferenceTargets = createReferenceTargets()
  private frozenFootnoteOrder: string[] = []
  private frozenFootnoteCounts = new Map<string, number>()
  private lastText: string | null = null
  private lastRendered: ReactNode[] = []

  /** @param codeLabels - Fence copy labels baked into cached elements; the owner replaces the renderer when they change. */
  constructor(private readonly codeLabels: MarkdownCodeLabels | undefined) {}

  /**
   * Render the current accumulated text. Idempotent per text value, so React
   * may re-execute the calling render freely.
   * @param text - The full accumulated markdown source.
   * @returns Frozen elements, re-rendered tail, and the footnote section.
   */
  render(text: string): ReactNode[] {
    if (text === this.lastText) return this.lastRendered
    const { frozen, tail, generation } = this.parser.update(text)
    if (generation !== this.generation) {
      this.generation = generation
      this.frozenCount = 0
      this.frozenElements = []
      this.frozenTargets = createReferenceTargets()
      this.frozenFootnoteOrder = []
      this.frozenFootnoteCounts = new Map()
    }
    const newlyFrozen = frozen.slice(this.frozenCount)
    collectReferenceTargets(newlyFrozen.map(block => block.node), this.frozenTargets)
    // Targets visible this frame: everything frozen so far plus the current
    // tail parse — a newly frozen block's references resolved against the
    // same parse tree its definitions came from.
    const frameTargets: ReferenceTargets = {
      definitions: new Map(this.frozenTargets.definitions),
      footnotes: new Map(this.frozenTargets.footnotes),
    }
    collectReferenceTargets(tail.map(block => block.node), frameTargets)
    if (newlyFrozen.length > 0) {
      const frozenContext: MarkdownRenderContext = {
        streaming: true,
        codeLabels: this.codeLabels,
        fileMentions: undefined,
        targets: frameTargets,
        footnoteOrder: this.frozenFootnoteOrder,
        footnoteCounts: this.frozenFootnoteCounts,
      }
      // Separator newlines are cached alongside the elements so the
      // assembled children match the settled pipeline's block wrapping.
      const batch = [...this.frozenElements]
      for (const element of renderBlocks(newlyFrozen, frozenContext)) {
        if (batch.length > 0) batch.push('\n')
        batch.push(element)
      }
      this.frozenElements = batch
      this.frozenCount = frozen.length
    }
    const tailContext: MarkdownRenderContext = {
      streaming: true,
      codeLabels: this.codeLabels,
      fileMentions: undefined,
      targets: frameTargets,
      footnoteOrder: [...this.frozenFootnoteOrder],
      footnoteCounts: new Map(this.frozenFootnoteCounts),
    }
    const children = [...this.frozenElements]
    for (const element of renderBlocks(tail, tailContext)) {
      if (children.length > 0) children.push('\n')
      children.push(element)
    }
    const section = renderFootnoteSection(tailContext)
    if (section !== null) children.push('\n', section)
    this.lastText = text
    this.lastRendered = children
    return this.lastRendered
  }
}

/**
 * Render untrusted assistant-authored Markdown as semantic React elements.
 * @param props - Markdown source text preserved by the session projection;
 * `streaming` renders fences and TeX plain (highlighting and KaTeX land on
 * the finalize swap) and parses incrementally across chunks; `codeLabels`
 * forwards localized copy-button labels to fence CodeBlocks — pass a
 * reference-stable object (memoized per locale revision), because a new
 * identity discards the streaming render cache mid-message. `fileMentions`
 * links inline-code tokens its resolver recognizes as real files; this is
 * the single streaming gate — it applies to settled renders only, because a
 * streaming message's vocabulary is not final and frozen cached elements
 * must not bake in handlers that could go stale.
 * @returns A GFM document with TeX math rendered through KaTeX; raw HTML,
 * relative links, and unsafe protocols are disabled, while absolute HTTP(S)
 * images render directly.
 */
export const MarkdownText = memo(function MarkdownText(props: {
  text: string
  streaming?: boolean
  codeLabels?: MarkdownCodeLabels | undefined
  fileMentions?: MarkdownFileMentions | undefined
  /** ```ui action dispatch: action buttons send the prompt into the session; absent = buttons disabled. */
  onUiAction?: ((prompt: string) => void) | undefined
  /** ```ui live-binding resolver (modular answer P1; settled renders only — streaming fences show the LoadingBlock). */
  bindResolver?: UiBindResolver | undefined
  /**
   * ```ui live-binding refresh tick: the host bumps this value when any bound
   * source (goal/todo/usage/jobs projections) changes, re-executing the
   * settled render so live modules repaint with fresh data (the resolver
   * itself reads snapshots by ref, so its identity stays stable).
   */
  bindTick?: number | undefined
  /**
   * B 通道 (渲染端二次加工 §4.5): host-supplied live progress/flow instances
   * for the active goal/jobs, appended to the modularized card stack on
   * settle (deduped against declared binds inside the text). Only the
   * turn-closing block receives these (host-side gating).
   */
  autoBindEntries?: readonly UiEntry[] | undefined
  /**
   * Settle-time modularize switch (default ON). OFF = 连续文档式渲染（对话
   * 体验重构 P2 轮容器答案区）: no heading/extraction card regrouping, the
   * answer flows as one document; B-channel live modules still append at
   * the end. Streaming renders never modularize either way.
   */
  modularizePlan?: boolean | undefined
}) {
  const { text, streaming = false, codeLabels, fileMentions, onUiAction, bindResolver, bindTick, autoBindEntries } = props
  const modularizePlan = props.modularizePlan ?? true
  const streamRef = useRef<StreamingRenderer | null>(null)
  const streamLabelsRef = useRef<MarkdownCodeLabels | undefined>(codeLabels)
  const children = useMemo(() => {
    if (!streaming) {
      streamRef.current = null
      return renderSettled(text, codeLabels, fileMentions, onUiAction, bindResolver, autoBindEntries, modularizePlan)
    }
    if (streamRef.current === null || streamLabelsRef.current !== codeLabels) {
      streamRef.current = new StreamingRenderer(codeLabels)
      streamLabelsRef.current = codeLabels
    }
    return streamRef.current.render(text)
    // bindTick is intentionally a dep, not an input: bumping it re-runs the
    // settled render with the resolver's fresh ref snapshots (live modules).
  }, [text, streaming, codeLabels, fileMentions, onUiAction, bindResolver, bindTick, autoBindEntries, modularizePlan])
  return <div className={css.markdown}>{children}</div>
})
