/**
 * 周报卡 (weekly report): the week's completions grouped by category, the
 * week's ideas with incubation status, and the week's settled harvest
 * sentences (the core section, serif). Numbers stay in the footer meta line.
 */
import type { JSX } from 'react'
import type { TodoCategory, TodoWeeklyReportValue } from '@deepseek-ai/dsh-todo-board/types'
import { CATEGORY_KEY, IDEA_STATUS_KEY, type CardTranslate } from './contract-actions.ts'
import css from './Cards.module.css'
import { CategoryMark, Collapsible, NamedRow, QuoteBlock, SectionLabel } from './shared.tsx'

export interface WeeklyReportProps {
  data: TodoWeeklyReportValue
  t: CardTranslate
}

const GROUP_ORDER: TodoCategory[] = ['work', 'idea', 'reflection']

/** 周报卡 body. */
export function WeeklyReport({ data, t }: WeeklyReportProps): JSX.Element {
  const groups = GROUP_ORDER
    .map(category => ({ category, items: data.doneByCategory[category] }))
    .filter(group => group.items.length > 0)

  return (
    <>
      <div className={css.section}>
        <SectionLabel>{t('card.weekly.done')}</SectionLabel>
        {groups.length === 0
          ? <div className={css.empty}>{t('card.weekly.emptyDone')}</div>
          : groups.map(group => (
            <div key={group.category}>
              <div className={css.group}>
                <CategoryMark category={group.category} />
                {t(CATEGORY_KEY[group.category])}
              </div>
              <Collapsible
                items={group.items}
                expandLabel={hidden => t('card.collapse', { hidden })}
                render={entry => <NamedRow key={entry.id + String(entry.completedAt ?? 0)} entry={entry} done />}
              />
            </div>
          ))}
      </div>

      {data.ideas.length > 0 && (
        <div className={css.section}>
          <SectionLabel>{t('card.weekly.ideas')}</SectionLabel>
          {data.ideas.map(idea => (
            <div key={idea.id} className={css.ideaRow}>
              <span className={css.rowText}>{idea.text}</span>
              <span className={css.statusTag}>{t(IDEA_STATUS_KEY[idea.status] ?? 'card.ideaStatus.pending')}</span>
            </div>
          ))}
        </div>
      )}

      {data.harvests.length > 0 && (
        <div className={css.section}>
          <SectionLabel>{t('card.weekly.harvests')}</SectionLabel>
          {data.harvests.map((quote, at) => (
            <QuoteBlock key={`${quote.createdAt}-${at}`} text={quote.text} source={quote.todoText} />
          ))}
        </div>
      )}

      <div className={css.meta}>
        {t('card.weekly.meta', {
          days: data.days,
          added: data.added,
          completed: data.completed,
          current: data.streak.current,
          best: data.streak.best,
        })}
      </div>
    </>
  )
}
