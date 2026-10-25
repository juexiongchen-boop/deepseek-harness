/**
 * Actions the cards drive — a narrow slice of the plugin's injected face so the
 * card components stay testable without the slot machinery.
 */
import type { TodoCategory } from '@deepseek-ai/dsh-todo-board/types'
import type { TodoKey } from '../locales.ts'

/** Board mutations a card may perform (all refetch afterwards). */
export interface CardActions {
  /** Record one item (defaults to the work category). */
  add: (text: string, category?: TodoCategory) => Promise<unknown>
  /** Flip one item's completion flag. */
  toggle: (id: string) => Promise<unknown>
  /** Star/unstar one item as today's focus (host rejects a fourth). */
  setFocus: (id: string, focused: boolean) => Promise<unknown>
  /** Attach a user-confirmed harvest sentence to today's ledger row. */
  addHarvest: (todoId: string, text: string) => Promise<unknown>
  /** Closing-card triage for one unfinished item. */
  rollover: (id: string, action: 'tomorrow' | 'today' | 'drop') => Promise<unknown>
  /** Dismiss today's due banner. */
  dismissDueBanner: () => Promise<unknown>
}

/** Translator handed to card components (the `todo` namespace dictionary). */
export type CardTranslate = (key: TodoKey, params?: Record<string, string | number>) => string

/** Category label keys. */
export const CATEGORY_KEY: Record<TodoCategory, TodoKey> = {
  work: 'card.category.work',
  idea: 'card.category.idea',
  reflection: 'card.category.reflection',
}

/** Incubation-status tag keys (unknown statuses fall back to 待确认). */
export const IDEA_STATUS_KEY: Record<string, TodoKey> = {
  pending: 'card.ideaStatus.pending',
  proposed: 'card.ideaStatus.proposed',
  incubating: 'card.ideaStatus.incubating',
  confirmed: 'card.ideaStatus.confirmed',
}

/** Overlay card kinds the plugin can open. */
export type CardKind = 'morning' | 'evening' | 'weekly'

/** The window CustomEvent the pet uses to open a full card (M5b). */
export const OPEN_CARD_EVENT = 'todoBoard/open-card'

/** Detail payload of {@link OPEN_CARD_EVENT}. */
export interface OpenCardDetail {
  kind: CardKind
  /** 0 = current week, -1 = last week (weekly card only). */
  weekOffset?: number
}
