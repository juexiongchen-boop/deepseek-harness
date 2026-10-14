// HtmlArtifactBlock: renders a settled ```artifact fence as a live HTML page
// inside the chat reply. The page executes in a strictly sandboxed iframe —
// `allow-scripts` only, deliberately WITHOUT `allow-same-origin`, so the
// document runs as an opaque origin and can never reach the parent page,
// its cookies, or its storage. Whatever the model-written page does (script
// errors, infinite loops, broken layout) stays inside the frame.
//
// The block ships collapsed (short viewport) so a long page never floods
// the reading flow; the reader expands it in place, and a reload button
// remounts the frame when the page misbehaves. Geometry mirrors the
// CodeBlock card family (12px radius, code-block surface tokens) so the
// block follows every skin's theme instead of hardcoding colors.
//
// Integration constraint (project rule): fence block types register in
// render.tsx's FENCE_BLOCK_RENDERERS — never in per-skin renderers — so
// every path that delegates assistant text to MarkdownText inherits them.

import { useState } from 'react'
import css from './HtmlArtifactBlock.module.css'

export interface HtmlArtifactBlockProps {
  /** The fenced HTML document source (info string removed). */
  code: string
}

export function HtmlArtifactBlock({ code }: HtmlArtifactBlockProps) {
  const [expanded, setExpanded] = useState(false)
  // Bumping the generation remounts the iframe: the sanctioned reload path.
  const [generation, setGeneration] = useState(0)

  return (
    <div className={css.block}>
      <div className={css.banner}>
        <span className={css.title}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <path d="M2 9h20M6 6.5h.01M9 6.5h.01" />
          </svg>
          HTML 页面
        </span>
        <span className={css.meta}>沙箱隔离运行</span>
        <span className={css.actions}>
          <button
            type="button"
            className={css.actionButton}
            title="重新加载"
            aria-label="重新加载"
            onClick={() => setGeneration(g => g + 1)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M21 12a9 9 0 11-2.64-6.36M21 3v6h-6" />
            </svg>
          </button>
          <button
            type="button"
            className={css.actionButton}
            title={expanded ? '收起' : '展开'}
            aria-label={expanded ? '收起' : '展开'}
            onClick={() => setExpanded(e => !e)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className={expanded ? css.chevronUp : undefined}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </span>
      </div>
      <div className={expanded ? css.frameWrapExpanded : css.frameWrap}>
        <iframe
          key={generation}
          className={css.frame}
          sandbox="allow-scripts"
          srcDoc={code}
          title="HTML artifact"
        />
      </div>
    </div>
  )
}
