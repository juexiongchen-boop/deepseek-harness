/**
 * 晨间卡 (morning card): yesterday's named replay, the rolled-over remainder
 * (with the card's star entry — same focus state as the sidebar), today's due
 * rows, and yesterday's settled harvest quotes. No agent summary line: the
 * value is the list itself.
 */
import { useState, type JSX } from 'react'
import type { TodoCategory, TodoMorningCardValue } from '@deepseek-ai/dsh-todo-board/types'
import { CATEGORY_KEY, type CardActions, type CardTranslate } from './contract-actions.ts'
import css from './Cards.module.css'
import { CheckGlyph, Collapsible, NamedRow, QuoteBlock, SectionLabel, StarGlyph } from './shared.tsx'

/** Local 'YYYY-MM-DD'. */
function todayKey(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export interface MorningCardProps {
  data: TodoMorningCardValue
  actions: CardActions
  /** Refetch after a mutation (add / toggle / star / dismiss). */
  onChanged: () => void
  /** i18n lookup. */
  t: CardTranslate
}

const CATEGORIES: TodoCategory[] = ['work', 'idea', 'reflection']

/** 晨间卡 body. */
export function MorningCard({ data, actions, onChanged, t }: MorningCardProps): JSX.Element {
  const [draft, setDraft] = useState('')
  const [category, setCategory] = useState<TodoCategory>('work')
  const today = todayKey()
  const focusCount = data.rolledOver.filter(i => i.focusDate === today).length
  const focusFull = focusCount >= 3

  const submit = (): void => {
    const text = draft.trim()
    if (text === '') return
    setDraft('')
    void actions.add(text, category).then(onChanged).catch(() => {})
  }

  return (
    <>
      <div className={css.inputZone}>
        <span className={css.seg} role="group" aria-label={t('card.category')}>
          {CATEGORIES.map(c => (
            <button
              key={c}
              type="button"
              className={css.segOption}
              aria-pressed={category === c}
              onClick={() => { setCategory(c) }}
            >
              {t(CATEGORY_KEY[c])}
            </button>
          ))}
        </span>
        <input
          className={css.input}
          value={draft}
          maxLength={200}
          placeholder={t('card.input.placeholder')}
          aria-label={t('card.input.placeholder')}
          onChange={(e) => { setDraft(e.target.value) }}
          onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
        />
      </div>

      {data.yesterdayHarvests.length > 0 && (
        <div className={css.section}>
          <SectionLabel>{t('card.morning.harvests')}</SectionLabel>
          {data.yesterdayHarvests.map((quote, at) => (
            <QuoteBlock key={`${quote.createdAt}-${at}`} text={quote.text} source={quote.todoText} />
          ))}
        </div>
      )}

      <div className={css.section}>
        <SectionLabel>{t('card.morning.done')}</SectionLabel>
        {data.completedYesterday.length === 0
          ? <div className={css.empty}>{t('card.morning.emptyDone')}</div>
          : (
            <Collapsible
              items={data.completedYesterday}
              expandLabel={hidden => t('card.collapse', { hidden })}
              render={entry => <NamedRow key={entry.id + String(entry.createdAt)} entry={entry} done />}
            />
          )}
      </div>

      {data.rolledOver.length > 0 && (
        <div className={css.section}>
          <SectionLabel>{t('card.morning.rolledOver')}</SectionLabel>
          <Collapsible
            items={data.rolledOver}
            expandLabel={hidden => t('card.collapse', { hidden })}
            render={(entry) => {
              const focused = entry.focusDate === today
              const starDisabled = !focused && focusFull
              return (
                <NamedRow
                  key={entry.id}
                  entry={entry}
                  leading={(
                    <button
                      type="button"
                      className={css.check}
                      aria-pressed={false}
                      title={t('card.markDone')}
                      aria-label={t('card.markDone')}
                      onClick={() => { void actions.toggle(entry.id).then(onChanged).catch(() => {}) }}
                    >
                      <CheckGlyph />
                    </button>
                  )}
                  trailing={(
                    <button
                      type="button"
                      className={focused ? `${css.star} ${css.starOn}` : starDisabled ? `${css.star} ${css.starMuted}` : css.star}
                      aria-pressed={focused}
                      disabled={starDisabled}
                      title={focused ? t('card.focus.unstar') : starDisabled ? t('card.focus.full') : t('card.focus.star')}
                      aria-label={focused ? t('card.focus.unstar') : t('card.focus.star')}
                      onClick={() => { void actions.setFocus(entry.id, !focused).then(onChanged).catch(() => {}) }}
                    >
                      <StarGlyph />
                    </button>
                  )}
                />
              )
            }}
          />
        </div>
      )}

      {data.dueToday.length > 0 && (
        <div className={css.section}>
          <SectionLabel>{t('card.morning.dueToday')}</SectionLabel>
          {data.dueBanner && (
            <div className={css.row}>
              <span className={css.rowText}>{t('card.morning.dueBanner')}</span>
              <button
                type="button"
                className={css.goButton}
                onClick={() => { void actions.dismissDueBanner().then(onChanged).catch(() => {}) }}
              >
                {t('card.morning.dueDismiss')}
              </button>
            </div>
          )}
          <Collapsible
            items={data.dueToday}
            expandLabel={hidden => t('card.collapse', { hidden })}
            render={entry => (
              <NamedRow
                key={entry.id}
                entry={entry}
                due
                trailing={<span className={css.duePill}>{t('card.dueToday')}</span>}
              />
            )}
          />
        </div>
      )}

      {data.weekly !== undefined && (
        <div className={css.section}>
          <SectionLabel>{t('card.morning.lastWeek')}</SectionLabel>
          <div className={css.meta}>
            {t('card.morning.lastWeekMeta', {
              days: data.weekly.days,
              added: data.weekly.added,
              completed: data.weekly.completed,
            })}
          </div>
        </div>
      )}

      <div className={css.meta}>
        {t('card.meta.streak', { current: data.streak.current, best: data.streak.best })}
      </div>
    </>
  )
}
