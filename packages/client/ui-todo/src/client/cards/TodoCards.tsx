/**
 * Overlay host for the three habit-loop cards, mounted in the frame's
 * `shell.overlay` layer (click-through by default; the mask opts back in).
 *
 * Opening paths:
 *   - the pet dispatches `window` CustomEvent 'todoBoard/open-card'
 *     ({ kind, weekOffset? }) — the cross-plugin contract (M5b);
 *   - future in-app entry points reuse the same event.
 *
 * The host owns fetching + refetch-after-mutation; the three card components
 * are pure bodies (data + actions in, JSX out).
 */
import { useCallback, useEffect, useState, type JSX } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  TodoEveningCardValue,
  TodoMorningCardValue,
  TodoWeeklyReportValue,
} from '@deepseek-ai/dsh-todo-board/types'
import { CardKind, OPEN_CARD_EVENT, type OpenCardDetail } from './contract-actions.ts'
import type { TodoCardsHooks, TodoCardsInjected } from '../contract.ts'
import { ensureCardFonts } from '../styles/tokens.ts'
import { MorningCard } from './MorningCard.tsx'
import { EveningCard } from './EveningCard.tsx'
import { WeeklyReport } from './WeeklyReport.tsx'
import css from './Cards.module.css'

export type TodoCardsProps = TodoCardsInjected & TodoCardsHooks & PropsLocale<'todo'>

type CardData =
  | { kind: 'morning'; value: TodoMorningCardValue }
  | { kind: 'evening'; value: TodoEveningCardValue }
  | { kind: 'weekly'; value: TodoWeeklyReportValue }

/** Local date stamp for the card header (e.g. 10月24日). */
function headerStamp(): string {
  const d = new Date()
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

/** Overlay host: no seat owner props beyond the framework's standard share. */
export function TodoCards({
  useBoardVersion, morningCard, eveningCard, weeklyReport, actions, t,
}: TodoCardsProps): JSX.Element | null {
  const boardVersion = useBoardVersion(v => v)
  const [kind, setKind] = useState<CardKind | null>(null)
  const [weekOffset, setWeekOffset] = useState(0)
  const [data, setData] = useState<CardData | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(ensureCardFonts, [])

  useEffect(() => {
    const onOpen = (event: Event): void => {
      const detail = (event as CustomEvent<OpenCardDetail | null | undefined>).detail
      if (detail === undefined || detail === null) return
      setWeekOffset(detail.weekOffset ?? 0)
      setKind(detail.kind)
    }
    window.addEventListener(OPEN_CARD_EVENT, onOpen)
    return () => { window.removeEventListener(OPEN_CARD_EVENT, onOpen) }
  }, [])

  const close = useCallback((): void => {
    setKind(null)
    setData(null)
  }, [])

  const refetch = useCallback((): void => { setReloadKey(k => k + 1) }, [])

  useEffect(() => {
    if (kind === null) return
    let stale = false
    const load = async (): Promise<void> => {
      try {
        if (kind === 'morning') {
          const value = await morningCard()
          if (!stale) setData({ kind, value })
        } else if (kind === 'evening') {
          const value = await eveningCard()
          if (!stale) setData({ kind, value })
        } else {
          const value = await weeklyReport(weekOffset)
          if (!stale) setData({ kind: 'weekly', value })
        }
      } catch {
        if (!stale) setData(null)
      }
    }
    void load()
    return () => { stale = true }
  }, [kind, weekOffset, reloadKey, boardVersion, morningCard, eveningCard, weeklyReport])

  useEffect(() => {
    if (kind === null) return
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [kind, close])

  if (kind === null) return null

  const title = kind === 'morning'
    ? t('card.morning.title')
    : kind === 'evening'
      ? t('card.evening.title')
      : t('card.weekly.title')

  return (
    <div className={css.mask} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className={css.card} role="dialog" aria-modal="true" aria-label={title}>
        <div className={css.head}>
          <span className={css.title}>{title}</span>
          <span className={css.headMeta}>{headerStamp()}</span>
          <span className={css.headSpacer} />
          <button type="button" className={css.close} title={t('card.close')} aria-label={t('card.close')} onClick={close}>
            ✕
          </button>
        </div>
        <div className={css.body}>
          {data === null
            ? <div className={css.empty} style={{ padding: '18px' }}>{t('card.loading')}</div>
            : data.kind === 'morning'
              ? <MorningCard data={data.value} actions={actions} onChanged={refetch} t={t} />
              : data.kind === 'evening'
                ? <EveningCard data={data.value} actions={actions} onChanged={refetch} onClose={close} t={t} />
                : <WeeklyReport data={data.value} t={t} />}
        </div>
      </div>
    </div>
  )
}
