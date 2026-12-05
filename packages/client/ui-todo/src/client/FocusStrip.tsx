/**
 * 聚焦细条 (composer-top focus strip, 'conversation.input.dock' occupant).
 *
 * Display-only: it shows today's focused open items (≤3) and offers ONE action —
 * a quick-record box that adds an item to the board (Enter saves). Focusing and
 * unfocusing happen exclusively on the sidebar board's row stars (two entries,
 * one state source); the strip deliberately carries no star, no ×, and no
 * focus editing.
 *
 * Empty state: the design's fixed copy 「暂无聚焦事项」 plus the record box —
 * never a due-date fallback.
 */
import { useCallback, useEffect, useMemo, useState, type JSX } from 'react'
import clsx from 'clsx'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { TodoItem } from '@deepseek-ai/dsh-todo-board/types'
import type { FocusStripHooks, FocusStripInjected } from './contract.ts'
import css from './FocusStrip.module.css'

export type FocusStripProps =
  & PropsRuntime<'conversation.input.dock'>
  & FocusStripInjected
  & FocusStripHooks
  & PropsLocale<'todo'>

/** Local 'YYYY-MM-DD' — mirrors the host's date-keyed focus column. */
function todayKey(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 星标 line icon: the strip's static eyebrow, never a button here. */
function StarIcon({ size }: { size: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />
    </svg>
  )
}

/** 类别标记: solid dot (work/idea) or hollow ring (reflection), matching the board. */
function CategoryMark({ category }: { category: TodoItem['category'] }): JSX.Element {
  return (
    <i
      className={clsx(
        css.mark,
        category === 'work' && css.markWork,
        category === 'idea' && css.markIdea,
        category === 'reflection' && css.markReflection,
      )}
      aria-hidden
    />
  )
}

/** The composer-top focus strip. */
export function FocusStrip({ useBoardVersion, list, add, t }: FocusStripProps): JSX.Element {
  const boardVersion = useBoardVersion(v => v)
  const [items, setItems] = useState<TodoItem[]>([])
  const [draft, setDraft] = useState('')
  const [saved, setSaved] = useState(false)
  const today = useMemo(todayKey, [boardVersion])

  useEffect(() => {
    let stale = false
    list()
      .then((loaded) => { if (!stale) setItems(loaded) })
      .catch(() => { if (!stale) setItems([]) })
    return () => { stale = true }
  }, [boardVersion, list])

  const focused = items.filter(i => !i.done && i.focusDate === today)

  const submit = useCallback((): void => {
    const text = draft.trim()
    if (text === '') return
    setDraft('')
    add(text)
      .then((item) => {
        setItems(prev => [...prev.filter(i => i.id !== item.id), item])
        setSaved(true)
      })
      .catch(() => { /* the input is cleared; a failed record stays invisible */ })
  }, [draft, add])

  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => { setSaved(false) }, 1600)
    return () => { clearTimeout(timer) }
  }, [saved])

  return (
    <div className={css.strip} role="group" aria-label={t('strip.label')}>
      <span className={clsx(css.eyebrow, focused.length === 0 && css.eyebrowIdle)}>
        <StarIcon size={11} />
        {t('strip.label')}
      </span>
      {focused.length === 0 ? (
        <span className={css.empty}>{t('strip.empty')}</span>
      ) : (
        <span className={css.items}>
          {focused.map(item => (
            <span key={item.id} className={css.item} title={item.text}>
              <CategoryMark category={item.category} />
              <span className={css.itemText}>{item.text}</span>
            </span>
          ))}
        </span>
      )}
      <span className={css.spacer} />
      <span className={css.record}>
        <input
          className={css.input}
          value={draft}
          maxLength={200}
          placeholder={saved ? t('strip.added') : t('strip.record')}
          aria-label={t('strip.record')}
          onChange={(e) => { setDraft(e.target.value) }}
          onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
        />
      </span>
    </div>
  )
}
