// Per-entry error boundary: one failing component (bad props shape the
// guards did not anticipate, a component bug) shows 'render failed + source'
// for THAT entry only — the rest of the message and the other entries in
// the same fence keep rendering (project rule: the reply must never break).

import { Component } from 'react'
import type { ReactNode } from 'react'
import css from './UiBlock.module.css'

interface BoundaryProps {
  /** The entry's raw JSON, shown in the failure card. */
  readonly source: string
  readonly children: ReactNode
}

interface BoundaryState {
  readonly failed: boolean
}

export class UiErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  override componentDidCatch(error: unknown): void {
    console.warn('[ui-block] component render failed:', error)
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className={css.entryFallback}>
          <span className={css.fallbackBadge}>组件渲染失败</span>
          <pre className={css.fallbackCode}>{this.props.source}</pre>
        </div>
      )
    }
    return this.props.children
  }
}
