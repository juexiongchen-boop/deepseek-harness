// LoadingBlock: the streaming-time placeholder for rich fences (modular
// answer 需求文档 §5): while a mermaid / ui / artifact fence is still being
// authored, the reader sees this card — a type announcement plus an
// indeterminate progress bar — and NEVER the raw code/JSON streaming by.
// When the fence settles, render.tsx atomically swaps in the real block.
// Colors come from dsw tokens so the card follows the active skin.

import type { ReactNode } from 'react'
import css from './LoadingBlock.module.css'

/** Fence-language → announcement label (type preview, never the payload). */
const LOADING_LABELS: ReadonlyMap<string, string> = new Map([
  ['mermaid', '流程图'],
  ['ui', '模块卡'],
  ['artifact', 'HTML 页面'],
])

/** The label for a fence language, or null when the fence keeps the code path. */
export function loadingLabelOf(lang: string | undefined): string | null {
  if (lang === undefined) return null
  return LOADING_LABELS.get(lang) ?? null
}

export function LoadingBlock({ label }: { label: string }): ReactNode {
  return (
    <div className={css.root} aria-busy="true">
      <div className={css.body}>
        <span className={css.spinner} aria-hidden />
        <span className={css.text}>
          <b>{label}加载中</b>
          <span className={css.hint}>内容正在生成，完成后自动替换</span>
        </span>
      </div>
      <div className={css.track} aria-hidden>
        <div className={css.fill} />
      </div>
    </div>
  )
}
