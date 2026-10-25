/**
 * Todo plugin contract: the injected face the sidebar section component
 * receives from the plugin apply — the todoBoard Remote verbs unwrapped to
 * plain promises, plus the current-workspace cwd hook.
 *
 * The board is global: every workspace shows the same list. The optional
 * `cwd` argument is only forwarded as a legacy-migration hint so the host can
 * merge a leftover per-workspace board once; the board works without it.
 */
import type { HostObservable, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  IdeaItem,
  ProposalItem,
  ThoughtItem,
  TodoCategory,
  TodoEveningCardValue,
  TodoItem,
  TodoMorningCardValue,
  TodoWeeklyReportValue,
} from '@deepseek-ai/dsh-todo-board/types'
import type { CardActions } from './cards/contract-actions.ts'

/** Plugin-injected business actions handed to the section component. */
export interface TodoBoardInjected {
  /** Read the incubation face of the whole board (every todo + thoughts + pending proposal). */
  listIdeas: (cwd?: string) => Promise<IdeaItem[]>
  /** Read the plain board list (no thoughts), for the focus strip. */
  listBoard: (cwd?: string) => Promise<TodoItem[]>
  /** Create one item; the component renders it at the top and scrolls up. */
  add: (cwd: string | undefined, text: string, category?: TodoCategory) => Promise<TodoItem>
  /** Flip one item's completion flag. */
  toggle: (cwd: string | undefined, id: string) => Promise<TodoItem>
  /** Star/unstar one item as today's focus; the host rejects a fourth open focus item. */
  setFocus: (cwd: string | undefined, id: string, focused: boolean) => Promise<{ item: TodoItem; focusCount: number }>
  /** Rewrite one item's text; the host trims and rejects empty text. */
  edit: (cwd: string | undefined, id: string, text: string) => Promise<TodoItem>
  /** Delete one item. */
  remove: (cwd: string | undefined, id: string) => Promise<void>
  /** Delete every completed item of the global board. */
  clearDone: (cwd?: string) => Promise<void>
  /** Append one operator thought to a todo. */
  addThought: (cwd: string | undefined, todoId: string, text: string) => Promise<ThoughtItem>
  /** Approve a pending proposal (todo advances to `confirmed`). */
  confirmProposal: (cwd: string | undefined, proposalId: string) => Promise<ProposalItem>
  /** Reject a pending proposal; the reason folds back as a rejection thought and the todo returns to `pending`. */
  rejectProposal: (cwd: string | undefined, proposalId: string, reason: string) => Promise<{ proposal: ProposalItem; thought: ThoughtItem }>
  /** Signal the host-plane incubator to start one pass right away (id = claim that todo; omit for the pool's best candidate). */
  requestIncubate: (cwd: string | undefined, id?: string) => Promise<void>
}

/**
 * The inject-face shape returned by the registration's inject factory: the
 * actions plus the reserved `hooks` compartment, whose entries the renderer
 * binds into `useCwd`-style selector hooks on the component.
 */
export type TodoBoardRegistrationInjected = TodoBoardInjected & {
  hooks: {
    /** The current session's workspace directory; undefined while none is open. */
    cwd: HostObservable<string | undefined>
    /**
     * Monotonic counter bumped every time the host broadcasts
     * `todoBoard/changed` (and on connection reset). The component reloads
     * the ideas list when it changes, so background incubation results
     * surface without a manual refresh.
     */
    boardVersion: HostObservable<number>
  }
}

/** The component-visible props the `hooks` compartment binds to. */
export interface TodoBoardHooks {
  /** The current session's workspace directory; undefined while none is open. */
  useCwd: SnapshotSelectorHook<string | undefined>
  /** Selector hook over the change counter; a bump reloads the ideas list. */
  useBoardVersion: SnapshotSelectorHook<number>
}

/** Injected face of the composer-top focus strip (display-only focus + quick record). */
export interface FocusStripInjected {
  /** Read the plain board list; the strip keeps the today-focused open items. */
  list: () => Promise<TodoItem[]>
  /** Quick record one item (defaults to the work category). */
  add: (text: string) => Promise<TodoItem>
}

/** The strip registration's inject face: actions plus the shared change counter. */
export type FocusStripRegistrationInjected = FocusStripInjected & {
  hooks: {
    /** Monotonic counter bumped on every host board change (and connection reset). */
    boardVersion: HostObservable<number>
  }
}

/** The component-visible props the strip's `hooks` compartment binds to. */
export interface FocusStripHooks {
  /** Selector hook over the change counter; a bump reloads the focused set. */
  useBoardVersion: SnapshotSelectorHook<number>
}

/** Injected face of the overlay card host (`shell.overlay`). */
export interface TodoCardsInjected {
  /** Fetch the morning card payload (host-side once-per-day gate is consumed here). */
  morningCard: () => Promise<TodoMorningCardValue>
  /** Fetch the closing-card payload. */
  eveningCard: () => Promise<TodoEveningCardValue>
  /** Fetch the weekly report (0 = current week, -1 = last week). */
  weeklyReport: (weekOffset?: number) => Promise<TodoWeeklyReportValue>
  /** Mutations the cards drive. */
  actions: CardActions
}

/** The card host registration's inject face: data loaders + actions + the change counter. */
export type TodoCardsRegistrationInjected = TodoCardsInjected & {
  hooks: {
    /** Monotonic counter bumped on every host board change (and connection reset). */
    boardVersion: HostObservable<number>
  }
}

/** The component-visible props the card host's `hooks` compartment binds to. */
export interface TodoCardsHooks {
  /** Selector hook over the change counter; a bump refetches the open card. */
  useBoardVersion: SnapshotSelectorHook<number>
}
