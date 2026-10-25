/**
 * Public request, value, and failure vocabulary for the global todo board.
 * Types only, so generated Remote clients consume them without importing
 * Host runtime code.
 *
 * The board is global: every workspace shows the same list. The optional
 * `cwd` field on each request is only a legacy-migration hint — when a
 * per-workspace board still exists at `<cwd>/.dsh/todo-board.db`, the host
 * merges its rows into the global board once and renames the legacy file to
 * `todo-board.db.migrated`.
 * @module @deepseek-ai/dsh-todo-board/types
 */

/** Todo category; drives the colored mark wherever a named item renders ('work' deep dot / 'idea' light dot / 'reflection' hollow ring). */
export type TodoCategory = 'work' | 'idea' | 'reflection'

/** One todo entry as the client sees it. */
export interface TodoItem {
  /** Stable identity (UUID), minted at creation. */
  id: string
  /** Operator-supplied text (already trimmed, never empty). */
  text: string
  /** Completion flag; done items render struck-through below the open ones. */
  done: boolean
  /** Epoch ms when the item was created. */
  createdAt: number
  /** Category mark; rows predating the habit schema read as 'work'. */
  category: TodoCategory
  /** Optional deadline (epoch ms); null = none. */
  dueAt: number | null
  /** Epoch ms of completion; null while open. */
  completedAt: number | null
  /** Local 'YYYY-MM-DD' the item is focused on; null = not focused. Expiry is implicit: a past date simply reads as unfocused. */
  focusDate: string | null
}

/** Legacy migration hint shared by every request shape. */
interface LegacyMigrationHint {
  /**
   * Current workspace directory. Optional; used only to discover and merge a
   * leftover per-workspace board (`<cwd>/.dsh/todo-board.db`) once.
   */
  cwd?: string
}

/** Read the global board. */
export interface TodoListRequest extends LegacyMigrationHint {}

export interface TodoListValue {
  /** Every stored item; ordering is the client's presentational concern. */
  items: TodoItem[]
}

/** Create one item at the top of the global board. */
export interface TodoAddRequest extends LegacyMigrationHint {
  /** Raw operator input; the service trims and rejects empty text. */
  text: string
  /** Category mark; defaults to 'work'. */
  category?: TodoCategory
  /** Optional deadline (epoch ms). */
  dueAt?: number
}

export interface TodoAddValue {
  item: TodoItem
}

/** Flip one item's completion flag. */
export interface TodoToggleRequest extends LegacyMigrationHint {
  id: string
}

export interface TodoToggleValue {
  item: TodoItem
}

/** Delete one item. */
export interface TodoRemoveRequest extends LegacyMigrationHint {
  id: string
}

/** Rewrite one item's text (inline re-edit). */
export interface TodoEditRequest extends LegacyMigrationHint {
  id: string
  /** New text; the service trims and rejects empty text. */
  text: string
}

export interface TodoEditValue {
  /** The item after the rewrite; createdAt is preserved. */
  item: TodoItem
}

/** Delete every completed item of the global board. */
export interface TodoClearDoneRequest extends LegacyMigrationHint {}

export interface TodoClearDoneValue {
  /** How many completed items were removed. */
  removed: number
}

export interface TodoBoardError {
  /** 'invalid' = bad request (empty text / unknown id); 'io' = storage failure. */
  code: 'invalid' | 'io'
  message: string
}

export type TodoListResult =
  | { ok: true; value: TodoListValue }
  | { ok: false; error: TodoBoardError }

export type TodoAddResult =
  | { ok: true; value: TodoAddValue }
  | { ok: false; error: TodoBoardError }

export type TodoToggleResult =
  | { ok: true; value: TodoToggleValue }
  | { ok: false; error: TodoBoardError }

export type TodoRemoveResult =
  | { ok: true; value: Record<string, never> }
  | { ok: false; error: TodoBoardError }

export type TodoEditResult =
  | { ok: true; value: TodoEditValue }
  | { ok: false; error: TodoBoardError }

export type TodoClearDoneResult =
  | { ok: true; value: TodoClearDoneValue }
  | { ok: false; error: TodoBoardError }

/* ── 习惯养成（habit loop） vocabulary ───────────────────────────── */

/** Local calendar date string ('YYYY-MM-DD'); focus expiry and once-per-day card gating are date-keyed. */
export type LocalDate = string

/** Star/unstar one item as today's focus (≤3 open items per day, host-enforced). */
export interface TodoSetFocusRequest extends LegacyMigrationHint {
  id: string
  focused: boolean
}

export interface TodoSetFocusValue {
  item: TodoItem
  /** Open items focused on today after the change. */
  focusCount: number
}

export type TodoSetFocusResult =
  | { ok: true; value: TodoSetFocusValue }
  | { ok: false; error: TodoBoardError }

/** Set/replace one item's category. */
export interface TodoSetCategoryRequest extends LegacyMigrationHint {
  id: string
  category: TodoCategory
}

export interface TodoSetCategoryValue {
  item: TodoItem
}

export type TodoSetCategoryResult =
  | { ok: true; value: TodoSetCategoryValue }
  | { ok: false; error: TodoBoardError }

/** Set or clear one item's deadline. */
export interface TodoSetDueRequest extends LegacyMigrationHint {
  id: string
  dueAt: number | null
}

export interface TodoSetDueValue {
  item: TodoItem
}

export type TodoSetDueResult =
  | { ok: true; value: TodoSetDueValue }
  | { ok: false; error: TodoBoardError }

/** Explicit closing-card triage for one unfinished item. */
export interface TodoRolloverRequest extends LegacyMigrationHint {
  id: string
  /**
   * tomorrow = refresh createdAt to now (the item reads as today's);
   * today = keep it exactly as it is; drop = delete the item (never
   * enters the completion ledger).
   */
  action: 'tomorrow' | 'today' | 'drop'
}

export interface TodoRolloverValue {
  /** Absent after 'drop'. */
  item?: TodoItem
}

export type TodoRolloverResult =
  | { ok: true; value: TodoRolloverValue }
  | { ok: false; error: TodoBoardError }

/**
 * Attach a user-confirmed harvest sentence (≤200 chars) to the latest
 * ledger row of one todo. Untouched agent drafts are never sent here —
 * the ledger only ever stores the user's own words.
 */
export interface TodoAddHarvestRequest extends LegacyMigrationHint {
  todoId: string
  text: string
}

export type TodoAddHarvestResult =
  | { ok: true; value: Record<string, never> }
  | { ok: false; error: TodoBoardError }

/** Dismiss today's due banner (the due rows themselves are untouched). */
export interface TodoDismissDueBannerRequest extends LegacyMigrationHint {}

export type TodoDismissDueBannerResult =
  | { ok: true; value: Record<string, never> }
  | { ok: false; error: TodoBoardError }

/** One named item as a card renders it. */
export interface CardEntry {
  id: string
  text: string
  category: TodoCategory
  createdAt: number
  dueAt: number | null
  focusDate: string | null
  completedAt: number | null
  /** User-confirmed harvest sentence; null when none. */
  harvest: string | null
}

/** One settled harvest sentence together with its source item's name. */
export interface HarvestQuote {
  text: string
  todoText: string
  createdAt: number
}

/** Consecutive recording days (any add or completion counts as activity). */
export interface StreakInfo {
  current: number
  best: number
}

/** Last week's compact highlight, folded into the Monday morning card. */
export interface WeeklyHighlight {
  rangeStart: LocalDate
  rangeEnd: LocalDate
  days: number
  added: number
  completed: number
  ideas: number
}

/** Morning card: yesterday's replay + today's remainder. */
export interface TodoMorningCardRequest extends LegacyMigrationHint {}

export interface TodoMorningCardValue {
  /** True only on the first call of the local day (host-side once-per-day gate). */
  shown: boolean
  /** True while today's due banner has not been dismissed. */
  dueBanner: boolean
  /** Yesterday's completions, named, oldest first. */
  completedYesterday: CardEntry[]
  /** Open items created before today, oldest debt first (star state included). */
  rolledOver: CardEntry[]
  /** Open items due today. */
  dueToday: CardEntry[]
  /** Yesterday's settled harvest sentences (hidden by the client when empty). */
  yesterdayHarvests: HarvestQuote[]
  streak: StreakInfo
  /** Present on Mondays only. */
  weekly?: WeeklyHighlight
}

export type TodoMorningCardResult =
  | { ok: true; value: TodoMorningCardValue }
  | { ok: false; error: TodoBoardError }

/** Evening closing card: today's harvest + explicit triage of the remainder. */
export interface TodoEveningCardRequest extends LegacyMigrationHint {}

export interface TodoEveningCardValue {
  /** True only on the first call of the local day. */
  shown: boolean
  /** Today's completions (with any settled harvest), oldest first. */
  doneToday: CardEntry[]
  /** Open items created before today — the ones awaiting a 去处. */
  unfinishedBefore: CardEntry[]
  /** Items created today and still open — fresh seeds, no triage pressure. */
  recordedToday: CardEntry[]
}

export type TodoEveningCardResult =
  | { ok: true; value: TodoEveningCardValue }
  | { ok: false; error: TodoBoardError }

/** Weekly report over a Monday-Sunday range. */
export interface TodoWeeklyReportRequest extends LegacyMigrationHint {
  /** 0 = current week, -1 = last week, etc. Defaults to 0. */
  weekOffset?: number
}

export interface TodoWeeklyReportValue {
  rangeStart: LocalDate
  rangeEnd: LocalDate
  /** The week's completions grouped by category, named, oldest first. */
  doneByCategory: Record<TodoCategory, CardEntry[]>
  /** The week's settled harvest sentences (the core section). */
  harvests: HarvestQuote[]
  /** Ideas recorded this week with their incubation status. */
  ideas: { id: string; text: string; status: string }[]
  /** Recording days inside the range. */
  days: number
  /** Items created inside the range. */
  added: number
  /** Completions inside the range. */
  completed: number
  streak: StreakInfo
}

export type TodoWeeklyReportResult =
  | { ok: true; value: TodoWeeklyReportValue }
  | { ok: false; error: TodoBoardError }

/* ── 想法孵化器（idea incubator） vocabulary ───────────────────────────── */

/**
 * Incubation lifecycle of one todo, stored on the todo row itself:
 *
 * - `pending`    待孵化 — the todo sits in the pool and may be picked.
 * - `incubating` 孵化中 — a pass (timer or manual) claimed it; a proposal is
 *                being drafted. Rejected proposals fold back to `pending`.
 * - `proposed`   待确认 — a proposal awaits the operator's decision.
 * - `confirmed`  已确认 — the operator approved the proposal; landing still
 *                requires an explicit operator go-ahead elsewhere.
 * - `landed`     已落地 — the proposal was carried out.
 *
 * There is no persistent "rejected" todo status: rejection returns the todo
 * to `pending` and records the reason as a `rejection`-sourced thought.
 */
export type IncubationStatus = 'pending' | 'incubating' | 'proposed' | 'confirmed' | 'landed'

/** Who added a thought: the operator, or an operator's proposal rejection. */
export type ThoughtSource = 'user' | 'rejection'

/** One accumulated idea note attached to a todo. */
export interface ThoughtItem {
  id: string
  todoId: string
  text: string
  source: ThoughtSource
  createdAt: number
}

/** Decision state of one drafted proposal. */
export type ProposalStatus = 'pending' | 'confirmed' | 'rejected'

/** One incubation proposal drafted for a todo. */
export interface ProposalItem {
  id: string
  todoId: string
  /** 需求理解 — what the drafted requirement is understood to be. */
  requirement: string
  /** 方案 — the proposed approach. */
  plan: string
  /** 风险与待定 — risks and open questions. */
  risks: string
  status: ProposalStatus
  /** Operator's rejection reason; only present when status is `rejected`. */
  rejectReason?: string
  createdAt: number
  /** Epoch ms of the operator's decision; only present once `confirmed`. */
  confirmedAt?: number
}

/** A todo with its incubation face, as the ideas list sees it. */
export interface IdeaItem extends TodoItem {
  incubationStatus: IncubationStatus
  /** Every accumulated thought, oldest first. */
  thoughts: ThoughtItem[]
  thoughtCount: number
  /** The proposal awaiting decision; absent unless one is `pending`. */
  pendingProposal?: ProposalItem
}

/** Append one thought to a todo. */
export interface TodoAddThoughtRequest extends LegacyMigrationHint {
  todoId: string
  /** Raw operator input; the service trims and rejects empty text. */
  text: string
}

export interface TodoAddThoughtValue {
  thought: ThoughtItem
}

/** Read the incubation face of the whole board. */
export interface TodoListIdeasRequest extends LegacyMigrationHint {}

export interface TodoListIdeasValue {
  ideas: IdeaItem[]
}

/** Approve a pending proposal (todo advances to `confirmed`). */
export interface TodoConfirmProposalRequest extends LegacyMigrationHint {
  proposalId: string
}

export interface TodoConfirmProposalValue {
  proposal: ProposalItem
}

/**
 * Reject a pending proposal with a reason. The reason is stored on the
 * proposal AND appended to the todo as a `rejection`-sourced thought; the
 * todo returns to `pending` so a later pass re-incubates it with the
 * rejection as context.
 */
export interface TodoRejectProposalRequest extends LegacyMigrationHint {
  proposalId: string
  /** Operator's rejection reason; the service trims and rejects empty text. */
  reason: string
}

export interface TodoRejectProposalValue {
  proposal: ProposalItem
  thought: ThoughtItem
}

/**
 * Ask the host-plane incubator to start one pass right away. When `id` is
 * given the pass claims that todo (it must be pickable); otherwise the pass
 * claims the pool's best candidate. Fulfilment requires the
 * `@deepseek-ai/dsh-idea-incubator` plugin to be mounted; this method only
 * validates and emits the signal.
 */
export interface TodoRequestIncubateRequest extends LegacyMigrationHint {
  id?: string
}

export interface TodoRequestIncubateValue {
  /** The todo the incubation pass was signalled for. */
  todoId: string
}

export type TodoAddThoughtResult =
  | { ok: true; value: TodoAddThoughtValue }
  | { ok: false; error: TodoBoardError }

export type TodoListIdeasResult =
  | { ok: true; value: TodoListIdeasValue }
  | { ok: false; error: TodoBoardError }

export type TodoConfirmProposalResult =
  | { ok: true; value: TodoConfirmProposalValue }
  | { ok: false; error: TodoBoardError }

export type TodoRejectProposalResult =
  | { ok: true; value: TodoRejectProposalValue }
  | { ok: false; error: TodoBoardError }

export type TodoRequestIncubateResult =
  | { ok: true; value: TodoRequestIncubateValue }
  | { ok: false; error: TodoBoardError }

/* ── 变更广播（change broadcast） ──────────────────────────────────────── */

/**
 * One board change as broadcast to clients over the forwarded cordis event
 * `todoBoard/changed`. `kind` names what primarily changed for the UI:
 *
 * - `todo`      — a new todo was created (add).
 * - `thought`   — a thought was appended (addThought).
 * - `proposal`  — a new proposal appeared (the incubator's write-back).
 * - `status`    — the operator decided a proposal, moving the todo lifecycle
 *   (confirmProposal / rejectProposal).
 *
 * Clients typically refetch `listIdeas` on any kind; the kind is informational.
 */
export interface TodoBoardChangedEvent {
  kind: 'thought' | 'proposal' | 'status' | 'todo'
  todoId: string
  /** Epoch ms of the change. */
  at: number
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Broadcast after every board mutation the ideas panel cares about. This
     * declaration lives in the client-safe `./types` export because the Host
     * assembly's forwarded-event allowlist (api-remotes) type-gates against
     * it. Emitters: the todo-board service (todo/thought/status) and the
     * idea-incubator plugin's submitProposal write-back (proposal).
     * @param payload - what changed and on which todo.
     */
    'todoBoard/changed'(payload: TodoBoardChangedEvent): void
  }
}
