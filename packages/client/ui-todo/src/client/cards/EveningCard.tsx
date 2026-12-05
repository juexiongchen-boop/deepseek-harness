/**
 * 收尾卡 (closing card): today's named completions with the harvest tri-state
 * (an untouched draft is never saved — the serif is the user's own words),
 * the explicit triage for every open item created before today (three
 * buttons, none preselected), and today's fresh seeds. 收工 applies the
 * choices; 明天再说 closes without saving.
 */
import { useEffect, useState, type JSX } from 'react'
import type { TodoEveningCardValue } from '@deepseek-ai/dsh-todo-board/types'
import type { CardActions, CardTranslate } from './contract-actions.ts'
import type { TodoKey } from '../locales.ts'
import clsx from 'clsx'
import css from './Cards.module.css'
import { CheckGlyph, Collapsible, NamedRow, QuoteBlock, SectionLabel } from './shared.tsx'

/** Triage choice for one unfinished row. */
type GoChoice = 'tomorrow' | 'today' | 'drop'

/** 去处 button labels. */
const GO_KEY: Record<GoChoice, TodoKey> = {
  tomorrow: 'card.go.tomorrow',
  today: 'card.go.today',
  drop: 'card.go.drop',
}

export interface EveningCardProps {
  data: TodoEveningCardValue
  actions: CardActions
  onChanged: () => void
  onClose: () => void
  t: CardTranslate
}

const GO_CHOICES: GoChoice[] = ['tomorrow', 'today', 'drop']

/** 收尾卡 body. */
export function EveningCard({ data, actions, onChanged, onClose, t }: EveningCardProps): JSX.Element {
  /** Displayed harvest text per todo id (agent draft until the user edits). */
  const [texts, setTexts] = useState<Record<string, string>>({})
  /** Ids whose draft the user actually touched — ONLY these are saved. */
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  /** Triage choices keyed by todo id; absent = not chosen (never preselected). */
  const [choices, setChoices] = useState<Partial<Record<string, GoChoice>>>({})
  const [busy, setBusy] = useState(false)

  /** Prefill untouched rows with an agent draft (dashed grey). Best-effort:
   *  an unreachable endpoint simply leaves the row empty. */
  useEffect(() => {
    let stale = false
    const candidates = data.doneToday.filter(entry => entry.harvest === null || entry.harvest === '')
    if (candidates.length === 0) return
    const load = async (): Promise<void> => {
      const seeded: Record<string, string> = {}
      await Promise.all(candidates.map(async (entry) => {
        try {
          const response = await fetch('/pet/harvest-draft', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ todoText: entry.text }),
          })
          if (!response.ok) return
          const payload = await response.json() as { draft?: string }
          const draft = typeof payload.draft === 'string' ? payload.draft.trim() : ''
          if (draft !== '') seeded[entry.id] = draft
        } catch { /* draft is optional */ }
      }))
      if (stale) return
      setTexts(prev => ({ ...seeded, ...prev }))
    }
    void load()
    return () => { stale = true }
  }, [data.doneToday])

  const setText = (id: string, text: string): void => {
    setTexts(prev => ({ ...prev, [id]: text }))
    setTouched(prev => (prev[id] === true ? prev : { ...prev, [id]: true }))
  }

  const choose = (id: string, choice: GoChoice): void => {
    setChoices(prev => (prev[id] === choice ? { ...prev, [id]: undefined } : { ...prev, [id]: choice }))
  }

  /** 收工: persist TOUCHED harvests and chosen triage, then reload the card. */
  const settle = (): void => {
    if (busy) return
    setBusy(true)
    const harvestWrites = Object.entries(texts)
      .filter(([id, text]) => touched[id] === true && text.trim() !== '')
      .map(([id, text]) => actions.addHarvest(id, text.trim()))
    const rolloverWrites = Object.entries(choices)
      .filter(([, choice]) => choice !== undefined)
      .map(([id, choice]) => actions.rollover(id, choice as GoChoice))
    void Promise.all([...harvestWrites, ...rolloverWrites])
      .then(() => { onChanged(); onClose() })
      .catch(() => { setBusy(false) })
  }

  return (
    <>
      <div className={css.section}>
        <SectionLabel>{t('card.evening.done')}</SectionLabel>
        {data.doneToday.length === 0
          ? <div className={css.empty}>{t('card.evening.emptyDone')}</div>
          : data.doneToday.map((entry) => {
            const settled = entry.harvest !== null && entry.harvest !== ''
            const value = texts[entry.id] ?? ''
            const isTouched = touched[entry.id] === true
            return (
              <div key={entry.id + String(entry.completedAt ?? 0)}>
                <NamedRow
                  entry={entry}
                  done
                  leading={(
                    <button
                      type="button"
                      className={css.check}
                      aria-pressed
                      title={t('card.markUndone')}
                      aria-label={t('card.markUndone')}
                      onClick={() => { void actions.toggle(entry.id).then(onChanged).catch(() => {}) }}
                    >
                      <CheckGlyph />
                    </button>
                  )}
                />
                {settled
                  ? <QuoteBlock text={entry.harvest ?? ''} />
                  : (
                    <input
                      className={isTouched ? css.harvestTouched : css.harvestDraft}
                      value={value}
                      maxLength={200}
                      placeholder={t('card.evening.harvestPlaceholder')}
                      aria-label={t('card.evening.harvestPlaceholder')}
                      onChange={(e) => { setText(entry.id, e.target.value) }}
                    />
                  )}
              </div>
            )
          })}
      </div>

      {data.unfinishedBefore.length > 0 && (
        <div className={css.section}>
          <SectionLabel>{t('card.evening.unfinished')}</SectionLabel>
          <Collapsible
            items={data.unfinishedBefore}
            expandLabel={hidden => t('card.collapse', { hidden })}
            render={entry => (
              <div key={entry.id}>
                <NamedRow entry={entry} />
                <div className={css.goRow}>
                  {GO_CHOICES.map((choice) => {
                    const picked = choices[entry.id] === choice
                    return (
                      <button
                        key={choice}
                        type="button"
                        className={clsx(css.goButton)}
                        aria-pressed={picked}
                        onClick={() => { choose(entry.id, choice) }}
                      >
                        {t(GO_KEY[choice])}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          />
        </div>
      )}

      {data.recordedToday.length > 0 && (
        <div className={css.section}>
          <SectionLabel>{t('card.evening.recorded')}</SectionLabel>
          <Collapsible
            items={data.recordedToday}
            expandLabel={hidden => t('card.collapse', { hidden })}
            render={entry => <NamedRow key={entry.id} entry={entry} />}
          />
        </div>
      )}

      <div className={css.foot}>
        <button type="button" className={css.primary} disabled={busy} onClick={settle}>
          {t('card.evening.finish')}
        </button>
        <button type="button" className={css.ghost} onClick={onClose}>
          {t('card.evening.later')}
        </button>
        <span className={css.footSpacer} />
      </div>
    </>
  )
}
