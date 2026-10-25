/**
 * Shared building blocks of the habit-loop cards: named-row rendering, the
 * 7-item collapse rule, category marks, the focus star, and the serif quote
 * block. Content rules enforced here (design 文档 §6):
 *   - named items only; numbers live in the footer meta line
 *   - empty sections are HIDDEN except the completion sections, which keep an
 *     honest empty sentence
 *   - any section beyond 7 items collapses behind 「还有 N 条 · 展开」
 */
import { useState, type JSX, type ReactNode } from 'react'
import clsx from 'clsx'
import type { CardEntry, TodoCategory } from '@deepseek-ai/dsh-todo-board/types'
import css from './Cards.module.css'

/** 类别标记: work = accent dot, idea = lighter dot, reflection = hollow ring. */
export function CategoryMark({ category }: { category: TodoCategory }): JSX.Element {
  return (
    <i
      className={clsx(
        css.catMark,
        category === 'work' && css.catWork,
        category === 'idea' && css.catIdea,
        category === 'reflection' && css.catReflection,
      )}
      aria-hidden
    />
  )
}

/** 星标 line icon. */
export function StarGlyph(): JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />
    </svg>
  )
}

/** 勾 line icon (inside a completed checkbox). */
export function CheckGlyph(): JSX.Element {
  return (
    <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
    </svg>
  )
}

/** Section label row (named, never a count). */
export function SectionLabel({ children }: { children: ReactNode }): JSX.Element {
  return <div className={css.label}>{children}</div>
}

/** The over-7 collapse rule: first 7 rows, then one expander carrying an outline. */
export function Collapsible({
  items,
  render,
  expandLabel,
}: {
  items: readonly CardEntry[]
  render: (entry: CardEntry) => ReactNode
  expandLabel: (hidden: number) => string
}): JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const visible = expanded ? items : items.slice(0, 7)
  const hidden = items.length - visible.length
  const outline = items.slice(7).map(i => i.text).join('、')
  return (
    <>
      {visible.map(render)}
      {hidden > 0 && (
        <button type="button" className={css.collapse} onClick={() => { setExpanded(true) }}>
          <strong>{expandLabel(hidden)}</strong>
          <span className={css.collapseHint}>{outline}</span>
        </button>
      )}
    </>
  )
}

/** One named row: mark + text + optional trailing slots. */
export function NamedRow({
  entry,
  done = false,
  due = false,
  trailing,
  leading,
}: {
  entry: CardEntry
  done?: boolean
  due?: boolean
  trailing?: ReactNode
  leading?: ReactNode
}): JSX.Element {
  return (
    <div className={clsx(css.row, done && css.rowDone, due && css.rowDue)}>
      {leading}
      <CategoryMark category={entry.category} />
      <span className={css.rowText} title={entry.text}>{entry.text}</span>
      {trailing}
    </div>
  )
}

/** The user's own words: serif, with an optional source line. */
export function QuoteBlock({ text, source }: { text: string; source?: string }): JSX.Element {
  return (
    <blockquote className={css.quote}>
      {text}
      {source !== undefined && <span className={css.quoteSource}>{source}</span>}
    </blockquote>
  )
}
