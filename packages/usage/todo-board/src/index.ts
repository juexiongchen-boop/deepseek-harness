/**
 * Host-side global todo board over the Typert Remote boundary. All workspaces
 * share one SQLite file (`~/.dsh/todo-board.db`); the connection is cached,
 * the file is created on the first write, never on read. A request's optional
 * `cwd` is only a legacy-migration hint: a leftover per-workspace board at
 * `<cwd>/.dsh/todo-board.db` is merged into the global board once and renamed
 * `todo-board.db.migrated`. All access is synchronous (`node:sqlite`
 * DatabaseSync), so every Remote method is effectively atomic against the
 * single host process.
 * @module @deepseek-ai/dsh-todo-board
 */

import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type {
  CardEntry,
  HarvestQuote,
  IdeaItem,
  IncubationStatus,
  ProposalItem,
  StreakInfo,
  ThoughtItem,
  TodoAddHarvestRequest,
  TodoAddHarvestResult,
  TodoBoardChangedEvent,
  TodoAddRequest,
  TodoAddResult,
  TodoAddThoughtRequest,
  TodoAddThoughtResult,
  TodoCategory,
  TodoClearDoneRequest,
  TodoClearDoneResult,
  TodoConfirmProposalRequest,
  TodoConfirmProposalResult,
  TodoDismissDueBannerRequest,
  TodoDismissDueBannerResult,
  TodoEditRequest,
  TodoEditResult,
  TodoEveningCardRequest,
  TodoEveningCardResult,
  TodoItem,
  TodoListIdeasRequest,
  TodoListIdeasResult,
  TodoListRequest,
  TodoListResult,
  TodoMorningCardRequest,
  TodoMorningCardResult,
  TodoRejectProposalRequest,
  TodoRejectProposalResult,
  TodoRemoveRequest,
  TodoRemoveResult,
  TodoRequestIncubateRequest,
  TodoRequestIncubateResult,
  TodoRolloverRequest,
  TodoRolloverResult,
  TodoSetCategoryRequest,
  TodoSetCategoryResult,
  TodoSetDueRequest,
  TodoSetDueResult,
  TodoSetFocusRequest,
  TodoSetFocusResult,
  TodoToggleRequest,
  TodoToggleResult,
  TodoWeeklyReportRequest,
  TodoWeeklyReportResult,
  WeeklyHighlight,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    todoBoard: TodoBoardService
  }

  interface Events {
    /**
     * Signals the host-plane incubator (`@deepseek-ai/dsh-idea-incubator`)
     * to claim one todo and draft a proposal right away, out of schedule.
     * @param payload - the todo the pass should claim.
     */
    'idea-incubator/requested'(payload: { todoId: string }): void
  }
}

/** Schema applied idempotently on every open. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS todos (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS thoughts (
  id TEXT PRIMARY KEY,
  todo_id TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS thoughts_todo ON thoughts (todo_id, created_at);
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  todo_id TEXT NOT NULL,
  requirement TEXT NOT NULL,
  plan TEXT NOT NULL,
  risks TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reject_reason TEXT,
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER
);
CREATE INDEX IF NOT EXISTS proposals_todo ON proposals (todo_id, created_at);
CREATE TABLE IF NOT EXISTS completions (
  id TEXT PRIMARY KEY,
  todo_id TEXT NOT NULL,
  text TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'work',
  completed_at INTEGER NOT NULL,
  harvest TEXT
);
CREATE INDEX IF NOT EXISTS completions_time ON completions (completed_at);
CREATE INDEX IF NOT EXISTS completions_todo ON completions (todo_id);
CREATE TABLE IF NOT EXISTS card_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
)
`

/**
 * Columns added to `todos` after the incubator extension. SQLite has no
 * IF NOT EXISTS for ADD COLUMN, so each statement runs inside a tolerant
 * try/catch — a duplicate-column error means the migration already ran.
 */
const INCUBATION_COLUMN_MIGRATIONS = [
  'ALTER TABLE todos ADD COLUMN incubation_status TEXT NOT NULL DEFAULT \'pending\'',
  'ALTER TABLE todos ADD COLUMN incubating_since INTEGER',
]

/**
 * Columns added to `todos` for the habit loop (categories, deadlines,
 * completion timestamps, daily focus). Same tolerant try/catch pattern as
 * the incubation migrations; the first run is preceded by a one-time
 * `<db>.habit.bak` file copy (see migrateHabitColumns).
 */
const HABIT_COLUMN_MIGRATIONS = [
  'ALTER TABLE todos ADD COLUMN category TEXT NOT NULL DEFAULT \'work\'',
  'ALTER TABLE todos ADD COLUMN due_at INTEGER',
  'ALTER TABLE todos ADD COLUMN completed_at INTEGER',
  'ALTER TABLE todos ADD COLUMN focus_date TEXT',
]

/** Maximum stored text length (defends the file against runaway payloads). */
const MAX_TEXT_LENGTH = 500

/** Maximum stored harvest-sentence length. */
const MAX_HARVEST_LENGTH = 200

/** Milliseconds of one calendar day (streak arithmetic; the host tz has no DST). */
const DAY_MS = 86_400_000

/** Local 'YYYY-MM-DD' for an epoch ms, in the host's timezone. */
function localDateStr(ms: number): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Epoch ms of the local midnight containing `ms`. */
function localDayStart(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Epoch ms of the Monday (00:00 local) of the week containing `ms`. */
function localMondayStart(ms: number): number {
  const start = localDayStart(ms)
  const weekday = (new Date(start).getDay() + 6) % 7 // Monday = 0
  return start - weekday * DAY_MS
}

function isCategory(value: unknown): value is TodoCategory {
  return value === 'work' || value === 'idea' || value === 'reflection'
}

/** Rows predating the habit schema read as 'work'. */
function normalizeCategory(value: unknown): TodoCategory {
  return isCategory(value) ? value : 'work'
}

/** Suffix given to a per-workspace board after its rows were merged. */
const MIGRATED_SUFFIX = '.migrated'

/** Raw row shape as node:sqlite returns it. */
interface TodoRow {
  id: string
  text: string
  done: number
  created_at: number
}

/** Todo row after the incubation columns were added. */
interface IncubatedTodoRow extends TodoRow {
  incubation_status: IncubationStatus
  incubating_since: number | null
}

/** Todo row after the habit-loop columns were added. */
interface HabitTodoRow extends TodoRow {
  category: string
  due_at: number | null
  completed_at: number | null
  focus_date: string | null
}

/** Raw completion-ledger row. */
interface CompletionRow {
  id: string
  todo_id: string
  text: string
  category: string
  completed_at: number
  harvest: string | null
}

/** Raw thought row. */
interface ThoughtRow {
  id: string
  todo_id: string
  text: string
  source: string
  created_at: number
}

/** Raw proposal row. */
interface ProposalRow {
  id: string
  todo_id: string
  requirement: string
  plan: string
  risks: string
  status: string
  reject_reason: string | null
  created_at: number
  confirmed_at: number | null
}

function rowToItem(row: TodoRow & Partial<HabitTodoRow>): TodoItem {
  return {
    id: row.id,
    text: row.text,
    done: row.done !== 0,
    createdAt: row.created_at,
    category: normalizeCategory(row.category),
    dueAt: row.due_at ?? null,
    completedAt: row.completed_at ?? null,
    focusDate: row.focus_date ?? null,
  }
}

/** A board todo row as a card entry (open items never carry a harvest). */
function rowToCardEntry(row: TodoRow & Partial<HabitTodoRow>): CardEntry {
  return { ...rowToItem(row), harvest: null }
}

/** A completions-ledger row as a named card entry (ledger rows carry no board columns). */
function completionToEntry(row: CompletionRow): CardEntry {
  return {
    id: row.todo_id,
    text: row.text,
    category: normalizeCategory(row.category),
    createdAt: 0,
    dueAt: null,
    focusDate: null,
    completedAt: row.completed_at,
    harvest: row.harvest,
  }
}

function rowToThought(row: ThoughtRow): ThoughtItem {
  return {
    id: row.id,
    todoId: row.todo_id,
    text: row.text,
    source: row.source === 'rejection' ? 'rejection' : 'user',
    createdAt: row.created_at,
  }
}

function rowToProposal(row: ProposalRow): ProposalItem {
  const status: ProposalItem['status'] =
    row.status === 'confirmed' ? 'confirmed' : row.status === 'rejected' ? 'rejected' : 'pending'
  return {
    id: row.id,
    todoId: row.todo_id,
    requirement: row.requirement,
    plan: row.plan,
    risks: row.risks,
    status,
    ...(row.reject_reason !== null ? { rejectReason: row.reject_reason } : {}),
    createdAt: row.created_at,
    ...(row.confirmed_at !== null ? { confirmedAt: row.confirmed_at } : {}),
  }
}

/** Constructor options: the storage path override exists for tests/smoke. */
export interface TodoBoardServiceOptions {
  /** Absolute SQLite file path; defaults to `<dsh-home>/todo-board.db`. */
  dbPath?: string
}

/** Host service exposing the `todoBoard` Remote namespace. */
export class TodoBoardService extends TypertRemoteService {
  private readonly dbPath: string
  private connection: DatabaseSync | undefined
  /** Legacy workspace paths already merged (or confirmed absent) this run. */
  private readonly migratedLegacyPaths = new Set<string>()

  constructor(ctx: Context, options: TodoBoardServiceOptions = {}) {
    super(ctx, 'todoBoard')
    this.dbPath = options.dbPath ?? dshHomePath('todo-board.db')
  }

  /** Apply the incubator column migrations once per fresh connection. */
  private migrateIncubationColumns(db: DatabaseSync): void {
    for (const ddl of INCUBATION_COLUMN_MIGRATIONS) {
      try {
        db.exec(ddl)
      } catch {
        /* duplicate column: the migration already ran on this file */
      }
    }
  }

  /**
   * Apply the habit-loop column migrations. The first run against an
   * existing board is preceded by a one-time `<db>.habit.bak` copy of the
   * file — the ALTERs are additive and tolerant, but the backup keeps a
   * pre-migration snapshot for manual recovery.
   */
  private migrateHabitColumns(db: DatabaseSync): void {
    const columns = db.prepare('PRAGMA table_info(todos)').all() as { name: string }[]
    if (columns.some(c => c.name === 'category')) {
      for (const ddl of HABIT_COLUMN_MIGRATIONS) {
        try {
          db.exec(ddl)
        } catch {
          /* duplicate column: already migrated */
        }
      }
      return
    }
    // Only a board that already holds rows is worth a pre-migration snapshot;
    // a brand-new file needs no backup.
    const rowCount = (db.prepare('SELECT COUNT(*) AS n FROM todos').get() as { n: number }).n
    if (rowCount > 0 && existsSync(this.dbPath) && !existsSync(this.dbPath + '.habit.bak')) {
      try {
        copyFileSync(this.dbPath, this.dbPath + '.habit.bak')
      } catch {
        /* backup is best-effort; the migrations below are additive regardless */
      }
    }
    for (const ddl of HABIT_COLUMN_MIGRATIONS) {
      try {
        db.exec(ddl)
      } catch {
        /* duplicate column: partially migrated file */
      }
    }
  }

  /** Open an existing board for reading, or undefined when none exists yet. */
  private openExisting(): DatabaseSync | undefined {
    if (this.connection !== undefined) return this.connection
    if (!existsSync(this.dbPath)) return undefined
    const db = new DatabaseSync(this.dbPath)
    db.exec(SCHEMA)
    this.migrateIncubationColumns(db)
    this.migrateHabitColumns(db)
    this.connection = db
    return db
  }

  /** Open (creating when needed) the board for writing and ensure the schema. */
  private openForWrite(): DatabaseSync {
    if (this.connection !== undefined) return this.connection
    mkdirSync(dirname(this.dbPath), { recursive: true })
    const db = new DatabaseSync(this.dbPath)
    db.exec(SCHEMA)
    this.migrateIncubationColumns(db)
    this.migrateHabitColumns(db)
    this.connection = db
    return db
  }

  /**
   * Merge a leftover per-workspace board into the global board, once per
   * legacy path per process. Ids are UUIDs, so `INSERT OR IGNORE` cannot
   * collide across workspaces; afterwards the legacy file is renamed aside
   * so it is never merged twice and stays recoverable. Best-effort: a
   * broken legacy file is skipped, never fatal.
   */
  private migrateLegacyBoard(cwd: string | undefined): void {
    if (cwd === undefined) return
    const legacyPath = resolve(cwd, '.dsh', 'todo-board.db')
    if (this.migratedLegacyPaths.has(legacyPath)) return
    this.migratedLegacyPaths.add(legacyPath)
    if (legacyPath === resolve(this.dbPath) || !existsSync(legacyPath)) return
    try {
      const legacy = new DatabaseSync(legacyPath, { readOnly: true })
      let rows: TodoRow[] = []
      try {
        rows = legacy.prepare('SELECT id, text, done, created_at FROM todos').all() as unknown as TodoRow[]
      } finally {
        legacy.close()
      }
      if (rows.length > 0) {
        const db = this.openForWrite()
        const insert = db.prepare('INSERT OR IGNORE INTO todos (id, text, done, created_at) VALUES (?, ?, ?, ?)')
        for (const row of rows) insert.run(row.id, row.text, row.done, row.created_at)
      }
      renameSync(legacyPath, legacyPath + MIGRATED_SUFFIX)
    } catch {
      /* migration is best-effort; the legacy file stays in place on failure */
    }
  }

  /** Wrap a storage failure as an 'io' board error. */
  private ioError(error: unknown): { ok: false; error: { code: 'io'; message: string } } {
    return { ok: false, error: { code: 'io', message: error instanceof Error ? error.message : String(error) } }
  }

  /**
   * Broadcast one board change to clients. The apiproxy forwarding loop (keyed
   * on the api-remotes allowlist) carries the event verbatim; consumers read it
   * through `ctx.remote.$on('todoBoard/changed', cb)`.
   */
  private emitChanged(kind: TodoBoardChangedEvent['kind'], todoId: string): void {
    this.ctx.emit('todoBoard/changed', { kind, todoId, at: Date.now() })
  }

  /** List every item of the global board; a missing board reads empty. */
  @Remote('list')
  list(request: TodoListRequest): Promise<TodoListResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      if (db === undefined) return Promise.resolve({ ok: true, value: { items: [] } })
      const rows = db.prepare(
        'SELECT id, text, done, created_at, category, due_at, completed_at, focus_date FROM todos ORDER BY created_at ASC, rowid ASC',
      ).all() as unknown as HabitTodoRow[]
      return Promise.resolve({ ok: true, value: { items: rows.map(rowToItem) } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Create one item. The wire carries no ordering opinion; the client renders
   * newest-first, which the descending createdAt/insertion order provides.
   */
  @Remote('add')
  add(request: TodoAddRequest): Promise<TodoAddResult> {
    const text = request.text.trim().slice(0, MAX_TEXT_LENGTH)
    if (text === '') {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'todo text is empty' } })
    }
    if (request.category !== undefined && !isCategory(request.category)) {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown category "${String(request.category)}"` } })
    }
    const dueAt = request.dueAt === undefined ? null : request.dueAt
    if (dueAt !== null && (!Number.isFinite(dueAt) || dueAt <= 0)) {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'dueAt must be a positive epoch ms' } })
    }
    try {
      this.migrateLegacyBoard(request.cwd)
      const item: TodoItem = {
        id: randomUUID(),
        text,
        done: false,
        createdAt: Date.now(),
        category: request.category ?? 'work',
        dueAt,
        completedAt: null,
        focusDate: null,
      }
      this.openForWrite()
        .prepare('INSERT INTO todos (id, text, done, created_at, category, due_at) VALUES (?, ?, 0, ?, ?, ?)')
        .run(item.id, item.text, item.createdAt, item.category, item.dueAt)
      this.emitChanged('todo', item.id)
      return Promise.resolve({ ok: true, value: { item } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /** Flip one item's completion flag; unknown ids are an 'invalid' error. */
  @Remote('toggle')
  toggle(request: TodoToggleRequest): Promise<TodoToggleResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      const row = db?.prepare(
        'SELECT id, text, done, created_at, category, due_at, completed_at, focus_date FROM todos WHERE id = ?',
      ).get(request.id) as HabitTodoRow | undefined
      if (db === undefined || row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown todo "${request.id}"` } })
      }
      const nowDone = row.done === 0
      const now = Date.now()
      db.prepare('UPDATE todos SET done = ?, completed_at = ? WHERE id = ?').run(nowDone ? 1 : 0, nowDone ? now : null, request.id)
      if (nowDone) {
        // The ledger keeps a snapshot, so clearDone/remove never erase the day's record.
        db.prepare('INSERT INTO completions (id, todo_id, text, category, completed_at, harvest) VALUES (?, ?, ?, ?, ?, NULL)')
          .run(randomUUID(), row.id, row.text, normalizeCategory(row.category), now)
      } else {
        // Toggling an item back deletes only today's ledger row (asymmetric by design).
        db.prepare('DELETE FROM completions WHERE todo_id = ? AND completed_at >= ?').run(row.id, localDayStart(now))
      }
      this.emitChanged('todo', request.id)
      const patchedRow = { ...row, done: nowDone ? 1 : 0, completed_at: nowDone ? now : null }
      return Promise.resolve({ ok: true, value: { item: rowToItem(patchedRow) } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /** Read one todo row with the habit columns (undefined when unknown). */
  private fetchTodo(db: DatabaseSync, id: string): HabitTodoRow | undefined {
    return db.prepare(
      'SELECT id, text, done, created_at, category, due_at, completed_at, focus_date FROM todos WHERE id = ?',
    ).get(id) as HabitTodoRow | undefined
  }

  /** Read one card_state value (the once-per-day gating lives here). */
  private readCardState(db: DatabaseSync, key: string): string | undefined {
    return (db.prepare('SELECT value FROM card_state WHERE key = ?').get(key) as { value: string } | undefined)?.value
  }

  private writeCardState(db: DatabaseSync, key: string, value: string): void {
    db.prepare('INSERT INTO card_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  /**
   * Consecutive recording days: any add or completion counts as activity.
   * `current` walks back from today (or from yesterday while today is still
   * empty, so a streak stays alive until the day ends).
   */
  private computeStreak(db: DatabaseSync): StreakInfo {
    const rows = db.prepare(
      `SELECT DISTINCT date(completed_at / 1000, 'unixepoch', 'localtime') AS day FROM completions
       UNION
       SELECT DISTINCT date(created_at / 1000, 'unixepoch', 'localtime') AS day FROM todos`,
    ).all() as { day: string }[]
    const days = new Set(rows.map(r => r.day))
    const today = localDayStart(Date.now())
    let cursor = days.has(localDateStr(today)) ? today : today - DAY_MS
    let current = 0
    while (days.has(localDateStr(cursor))) {
      current += 1
      cursor -= DAY_MS
    }
    let best = 0
    let run = 0
    let prev: number | undefined
    for (const day of [...days].sort()) {
      const at = new Date(`${day}T00:00:00`).getTime()
      run = prev !== undefined && at - prev === DAY_MS ? run + 1 : 1
      best = Math.max(best, run)
      prev = at
    }
    return { current, best }
  }

  /** Recording days / added / completed / ideas inside [start, end). */
  private weekStats(db: DatabaseSync, start: number, end: number): { days: number; added: number; completed: number; ideas: number } {
    const activity = db.prepare(
      `SELECT DISTINCT date(completed_at / 1000, 'unixepoch', 'localtime') AS day FROM completions WHERE completed_at >= ? AND completed_at < ?
       UNION
       SELECT DISTINCT date(created_at / 1000, 'unixepoch', 'localtime') AS day FROM todos WHERE created_at >= ? AND created_at < ?`,
    ).all(start, end, start, end) as { day: string }[]
    const added = (db.prepare('SELECT COUNT(*) AS n FROM todos WHERE created_at >= ? AND created_at < ?').get(start, end) as { n: number }).n
    const completed = (db.prepare('SELECT COUNT(*) AS n FROM completions WHERE completed_at >= ? AND completed_at < ?').get(start, end) as { n: number }).n
    const ideas = (db.prepare('SELECT COUNT(*) AS n FROM todos WHERE category = \'idea\' AND created_at >= ? AND created_at < ?').get(start, end) as { n: number }).n
    return { days: activity.length, added, completed, ideas }
  }

  /** Completions inside [start, end), oldest first. */
  private completionsIn(db: DatabaseSync, start: number, end: number): CompletionRow[] {
    return db.prepare(
      'SELECT id, todo_id, text, category, completed_at, harvest FROM completions WHERE completed_at >= ? AND completed_at < ? ORDER BY completed_at ASC',
    ).all(start, end) as unknown as CompletionRow[]
  }

  /** Settled harvest sentences inside [start, end), oldest first. */
  private harvestsIn(db: DatabaseSync, start: number, end: number): HarvestQuote[] {
    const rows = db.prepare(
      `SELECT text, harvest, completed_at FROM completions
       WHERE harvest IS NOT NULL AND completed_at >= ? AND completed_at < ? ORDER BY completed_at ASC`,
    ).all(start, end) as { text: string; harvest: string; completed_at: number }[]
    return rows.map(r => ({ text: r.harvest, todoText: r.text, createdAt: r.completed_at }))
  }

  /**
   * Star or unstar one item as today's focus. The host enforces the daily
   * cap of three open focus items (the UI additionally grays the remaining
   * stars — this reject is the second line of defense). Unstarring only
   * clears `focus_date`; a past focus date reads as unfocused implicitly.
   */
  @Remote('setFocus')
  setFocus(request: TodoSetFocusRequest): Promise<TodoSetFocusResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      const row = db === undefined ? undefined : this.fetchTodo(db, request.id)
      if (db === undefined || row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown todo "${request.id}"` } })
      }
      if (row.done !== 0) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'a done item cannot be focused' } })
      }
      const today = localDateStr(Date.now())
      if (request.focused) {
        if (row.focus_date !== today) {
          const count = (db.prepare('SELECT COUNT(*) AS n FROM todos WHERE done = 0 AND focus_date = ?').get(today) as { n: number }).n
          if (count >= 3) {
            return Promise.resolve({ ok: false, error: { code: 'invalid', message: '今日聚焦已满 3 条' } })
          }
          db.prepare('UPDATE todos SET focus_date = ? WHERE id = ?').run(today, request.id)
        }
      } else {
        db.prepare('UPDATE todos SET focus_date = NULL WHERE id = ?').run(request.id)
      }
      const updated = this.fetchTodo(db, request.id) as HabitTodoRow
      const focusCount = (db.prepare('SELECT COUNT(*) AS n FROM todos WHERE done = 0 AND focus_date = ?').get(today) as { n: number }).n
      this.emitChanged('todo', request.id)
      return Promise.resolve({ ok: true, value: { item: rowToItem(updated), focusCount } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /** Set one item's category mark. */
  @Remote('setCategory')
  setCategory(request: TodoSetCategoryRequest): Promise<TodoSetCategoryResult> {
    if (!isCategory(request.category)) {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown category "${String(request.category)}"` } })
    }
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      const row = db === undefined ? undefined : this.fetchTodo(db, request.id)
      if (db === undefined || row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown todo "${request.id}"` } })
      }
      db.prepare('UPDATE todos SET category = ? WHERE id = ?').run(request.category, request.id)
      this.emitChanged('todo', request.id)
      return Promise.resolve({ ok: true, value: { item: rowToItem({ ...row, category: request.category }) } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /** Set or clear one item's deadline. */
  @Remote('setDue')
  setDue(request: TodoSetDueRequest): Promise<TodoSetDueResult> {
    if (request.dueAt !== null && (!Number.isFinite(request.dueAt) || request.dueAt <= 0)) {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'dueAt must be a positive epoch ms or null' } })
    }
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      const row = db === undefined ? undefined : this.fetchTodo(db, request.id)
      if (db === undefined || row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown todo "${request.id}"` } })
      }
      db.prepare('UPDATE todos SET due_at = ? WHERE id = ?').run(request.dueAt, request.id)
      this.emitChanged('todo', request.id)
      return Promise.resolve({ ok: true, value: { item: rowToItem({ ...row, due_at: request.dueAt }) } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Closing-card triage for one unfinished item: 'tomorrow' refreshes
   * createdAt to now (so it counts as today's), 'today' is a no-op, 'drop'
   * deletes the item without ever writing the completion ledger.
   */
  @Remote('rollover')
  rollover(request: TodoRolloverRequest): Promise<TodoRolloverResult> {
    // 运行时守卫（类型层已收窄为字面量联合，这里按 string 视角复核外部入参）
    const action = request.action as string
    if (action !== 'tomorrow' && action !== 'today' && action !== 'drop') {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown rollover action "${action}"` } })
    }
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      const row = db === undefined ? undefined : this.fetchTodo(db, request.id)
      if (db === undefined || row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown todo "${request.id}"` } })
      }
      if (request.action === 'drop') {
        db.prepare('DELETE FROM thoughts WHERE todo_id = ?').run(request.id)
        db.prepare('DELETE FROM proposals WHERE todo_id = ?').run(request.id)
        db.prepare('DELETE FROM todos WHERE id = ?').run(request.id)
        this.emitChanged('todo', request.id)
        return Promise.resolve({ ok: true, value: {} })
      }
      if (request.action === 'tomorrow') {
        const now = Date.now()
        db.prepare('UPDATE todos SET created_at = ? WHERE id = ?').run(now, request.id)
        this.emitChanged('todo', request.id)
        return Promise.resolve({ ok: true, value: { item: rowToItem({ ...row, created_at: now }) } })
      }
      return Promise.resolve({ ok: true, value: { item: rowToItem(row) } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Attach a user-confirmed harvest sentence to the latest ledger row of
   * one todo. Overwrites (one sentence per completion), never appends.
   */
  @Remote('addHarvest')
  addHarvest(request: TodoAddHarvestRequest): Promise<TodoAddHarvestResult> {
    const text = request.text.trim().slice(0, MAX_HARVEST_LENGTH)
    if (text === '') {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'harvest text is empty' } })
    }
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      const row = db === undefined ? undefined : db.prepare(
        'SELECT id FROM completions WHERE todo_id = ? ORDER BY completed_at DESC LIMIT 1',
      ).get(request.todoId) as { id: string } | undefined
      if (db === undefined || row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `no completion ledger row for "${request.todoId}"` } })
      }
      db.prepare('UPDATE completions SET harvest = ? WHERE id = ?').run(text, row.id)
      this.emitChanged('todo', request.todoId)
      return Promise.resolve({ ok: true, value: {} })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /** Dismiss today's due banner; the due rows themselves stay on the board. */
  @Remote('dismissDueBanner')
  dismissDueBanner(request: TodoDismissDueBannerRequest): Promise<TodoDismissDueBannerResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openForWrite()
      this.writeCardState(db, `due_banner:${localDateStr(Date.now())}`, '1')
      return Promise.resolve({ ok: true, value: {} })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Morning card: yesterday's named replay, the rolled-over remainder (star
   * state included — the card's stars are a second focus entry point), due
   * rows, settled harvest quotes and the streak. The once-per-day gate is
   * host-side: the first call of a local day flips card_state and answers
   * shown=true; later calls answer shown=false and retry nothing.
   */
  @Remote('morningCard')
  morningCard(request: TodoMorningCardRequest): Promise<TodoMorningCardResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openForWrite()
      const now = Date.now()
      const todayStart = localDayStart(now)
      const yesterdayStart = todayStart - DAY_MS
      const key = `morning_shown:${localDateStr(now)}`
      const shown = this.readCardState(db, key) === undefined
      if (shown) this.writeCardState(db, key, '1')

      const completedYesterday = this.completionsIn(db, yesterdayStart, todayStart).map(completionToEntry)
      const rolledOver = db.prepare(
        'SELECT id, text, done, created_at, category, due_at, completed_at, focus_date FROM todos WHERE done = 0 AND created_at < ? ORDER BY created_at ASC',
      ).all(todayStart) as unknown as HabitTodoRow[]
      const dueToday = db.prepare(
        'SELECT id, text, done, created_at, category, due_at, completed_at, focus_date FROM todos WHERE done = 0 AND due_at IS NOT NULL AND due_at >= ? AND due_at < ? ORDER BY due_at ASC',
      ).all(todayStart, todayStart + DAY_MS) as unknown as HabitTodoRow[]
      const yesterdayHarvests = this.harvestsIn(db, yesterdayStart, todayStart)
      const streak = this.computeStreak(db)

      const isMonday = new Date(now).getDay() === 1
      let weekly: WeeklyHighlight | undefined
      if (isMonday) {
        const weekStart = localMondayStart(now) - 7 * DAY_MS
        const stats = this.weekStats(db, weekStart, weekStart + 7 * DAY_MS)
        weekly = {
          rangeStart: localDateStr(weekStart),
          rangeEnd: localDateStr(weekStart + 6 * DAY_MS),
          ...stats,
        }
      }

      return Promise.resolve({
        ok: true,
        value: {
          shown,
          dueBanner: dueToday.length > 0 && this.readCardState(db, `due_banner:${localDateStr(now)}`) === undefined,
          completedYesterday,
          rolledOver: rolledOver.map(rowToCardEntry),
          dueToday: dueToday.map(rowToCardEntry),
          yesterdayHarvests,
          streak,
          ...(weekly !== undefined ? { weekly } : {}),
        },
      })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Evening closing card: today's named completions (with any settled
   * harvest) plus the explicit triage candidate set — open items created
   * before today — plus today's fresh seeds. Once-per-day gate host-side.
   */
  @Remote('eveningCard')
  eveningCard(request: TodoEveningCardRequest): Promise<TodoEveningCardResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openForWrite()
      const now = Date.now()
      const todayStart = localDayStart(now)
      const key = `evening_shown:${localDateStr(now)}`
      const shown = this.readCardState(db, key) === undefined
      if (shown) this.writeCardState(db, key, '1')

      const doneToday = this.completionsIn(db, todayStart, todayStart + DAY_MS).map(completionToEntry)
      const unfinishedBefore = db.prepare(
        'SELECT id, text, done, created_at, category, due_at, completed_at, focus_date FROM todos WHERE done = 0 AND created_at < ? ORDER BY created_at ASC',
      ).all(todayStart) as unknown as HabitTodoRow[]
      const recordedToday = db.prepare(
        'SELECT id, text, done, created_at, category, due_at, completed_at, focus_date FROM todos WHERE done = 0 AND created_at >= ? ORDER BY created_at ASC',
      ).all(todayStart) as unknown as HabitTodoRow[]

      return Promise.resolve({
        ok: true,
        value: {
          shown,
          doneToday,
          unfinishedBefore: unfinishedBefore.map(rowToCardEntry),
          recordedToday: recordedToday.map(rowToCardEntry),
        },
      })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Weekly report for one Monday-Sunday range (0 = current week, -1 = last
   * week). Sections: completions grouped by category, settled harvest
   * sentences, the week's ideas with incubation status, and plain stats.
   */
  @Remote('weeklyReport')
  weeklyReport(request: TodoWeeklyReportRequest): Promise<TodoWeeklyReportResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openForWrite()
      const offset = typeof request.weekOffset === 'number' && Number.isFinite(request.weekOffset) ? Math.trunc(request.weekOffset) : 0
      const start = localMondayStart(Date.now()) + offset * 7 * DAY_MS
      const end = start + 7 * DAY_MS
      const completions = this.completionsIn(db, start, end).map(completionToEntry)
      const doneByCategory: Record<TodoCategory, CardEntry[]> = { work: [], idea: [], reflection: [] }
      for (const entry of completions) doneByCategory[entry.category].push(entry)
      const harvests = this.harvestsIn(db, start, end)
      const ideas = db.prepare(
        'SELECT id, text, incubation_status FROM todos WHERE category = \'idea\' AND created_at >= ? AND created_at < ? ORDER BY created_at ASC',
      ).all(start, end) as { id: string; text: string; incubation_status: string }[]
      const stats = this.weekStats(db, start, end)
      return Promise.resolve({
        ok: true,
        value: {
          rangeStart: localDateStr(start),
          rangeEnd: localDateStr(end - DAY_MS),
          doneByCategory,
          harvests,
          ideas: ideas.map(r => ({ id: r.id, text: r.text, status: r.incubation_status })),
          days: stats.days,
          added: stats.added,
          completed: stats.completed,
          streak: this.computeStreak(db),
        },
      })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /** Delete one item (with its thoughts and proposals); unknown ids are a no-op success. */
  @Remote('remove')
  remove(request: TodoRemoveRequest): Promise<TodoRemoveResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      db?.prepare('DELETE FROM thoughts WHERE todo_id = ?').run(request.id)
      db?.prepare('DELETE FROM proposals WHERE todo_id = ?').run(request.id)
      db?.prepare('DELETE FROM todos WHERE id = ?').run(request.id)
      return Promise.resolve({ ok: true, value: {} })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Rewrite one item's text. The creation timestamp is preserved so the item
   * keeps its position; empty trimmed text and unknown ids are 'invalid'.
   */
  @Remote('edit')
  edit(request: TodoEditRequest): Promise<TodoEditResult> {
    const text = request.text.trim().slice(0, MAX_TEXT_LENGTH)
    if (text === '') {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'todo text is empty' } })
    }
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      const row = db?.prepare('SELECT id, text, done, created_at FROM todos WHERE id = ?').get(request.id) as TodoRow | undefined
      if (db === undefined || row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown todo "${request.id}"` } })
      }
      db.prepare('UPDATE todos SET text = ? WHERE id = ?').run(text, request.id)
      return Promise.resolve({ ok: true, value: { item: rowToItem({ ...row, text }) } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /** Delete every completed item of the global board. */
  @Remote('clearDone')
  clearDone(request: TodoClearDoneRequest): Promise<TodoClearDoneResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const result = this.openExisting()
        ?.prepare('DELETE FROM todos WHERE done != 0').run()
      return Promise.resolve({ ok: true, value: { removed: Number(result?.changes ?? 0) } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /* ── 想法孵化器（idea incubator） methods ────────────────────────────── */

  /** Append one thought to a todo; unknown todo ids are an 'invalid' error. */
  @Remote('addThought')
  addThought(request: TodoAddThoughtRequest): Promise<TodoAddThoughtResult> {
    const text = request.text.trim().slice(0, MAX_TEXT_LENGTH)
    if (text === '') {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'thought text is empty' } })
    }
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openForWrite()
      const todo = db.prepare('SELECT id FROM todos WHERE id = ?').get(request.todoId) as { id: string } | undefined
      if (todo === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown todo "${request.todoId}"` } })
      }
      const thought: ThoughtItem = { id: randomUUID(), todoId: request.todoId, text, source: 'user', createdAt: Date.now() }
      db.prepare('INSERT INTO thoughts (id, todo_id, text, source, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(thought.id, thought.todoId, thought.text, thought.source, thought.createdAt)
      this.emitChanged('thought', thought.todoId)
      return Promise.resolve({ ok: true, value: { thought } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Read the incubation face of the board: every todo with its status, its
   * thoughts (oldest first), and its pending proposal when one exists.
   */
  @Remote('listIdeas')
  listIdeas(request: TodoListIdeasRequest): Promise<TodoListIdeasResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      if (db === undefined) return Promise.resolve({ ok: true, value: { ideas: [] } })
      const todos = db.prepare(
        'SELECT id, text, done, created_at, category, due_at, completed_at, focus_date, incubation_status FROM todos ORDER BY created_at ASC, rowid ASC',
      ).all() as unknown as (IncubatedTodoRow & HabitTodoRow)[]
      const thoughtStmt = db.prepare('SELECT id, todo_id, text, source, created_at FROM thoughts WHERE todo_id = ? ORDER BY created_at ASC, rowid ASC')
      const proposalStmt = db.prepare(
        `SELECT id, todo_id, requirement, plan, risks, status, reject_reason, created_at, confirmed_at
         FROM proposals WHERE todo_id = ? AND status = 'pending' ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      const ideas: IdeaItem[] = todos.map((row) => {
        const thoughts = (thoughtStmt.all(row.id) as unknown as ThoughtRow[]).map(rowToThought)
        const pending = proposalStmt.get(row.id) as ProposalRow | undefined
        return {
          ...rowToItem(row),
          incubationStatus: row.incubation_status,
          thoughts,
          thoughtCount: thoughts.length,
          ...(pending !== undefined ? { pendingProposal: rowToProposal(pending) } : {}),
        }
      })
      return Promise.resolve({ ok: true, value: { ideas } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /** Approve a pending proposal; the todo advances to `confirmed`. */
  @Remote('confirmProposal')
  confirmProposal(request: TodoConfirmProposalRequest): Promise<TodoConfirmProposalResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      const row = db?.prepare(
        `SELECT id, todo_id, requirement, plan, risks, status, reject_reason, created_at, confirmed_at
         FROM proposals WHERE id = ?`,
      ).get(request.proposalId) as ProposalRow | undefined
      if (db === undefined || row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown proposal "${request.proposalId}"` } })
      }
      if (row.status !== 'pending') {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `proposal "${request.proposalId}" is already ${row.status}` } })
      }
      const confirmedAt = Date.now()
      db.prepare('UPDATE proposals SET status = \'confirmed\', confirmed_at = ? WHERE id = ?').run(confirmedAt, request.proposalId)
      db.prepare('UPDATE todos SET incubation_status = \'confirmed\', incubating_since = NULL WHERE id = ?').run(row.todo_id)
      this.emitChanged('status', row.todo_id)
      return Promise.resolve({
        ok: true,
        value: { proposal: rowToProposal({ ...row, status: 'confirmed', confirmed_at: confirmedAt }) },
      })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Reject a pending proposal with a reason. The reason becomes a
   * `rejection`-sourced thought on the todo (so the next incubation sees it),
   * and the todo returns to `pending`.
   */
  @Remote('rejectProposal')
  rejectProposal(request: TodoRejectProposalRequest): Promise<TodoRejectProposalResult> {
    const reason = request.reason.trim().slice(0, MAX_TEXT_LENGTH)
    if (reason === '') {
      return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'reject reason is empty' } })
    }
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openForWrite()
      const row = db.prepare(
        `SELECT id, todo_id, requirement, plan, risks, status, reject_reason, created_at, confirmed_at
         FROM proposals WHERE id = ?`,
      ).get(request.proposalId) as ProposalRow | undefined
      if (row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown proposal "${request.proposalId}"` } })
      }
      if (row.status !== 'pending') {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `proposal "${request.proposalId}" is already ${row.status}` } })
      }
      const thought: ThoughtItem = { id: randomUUID(), todoId: row.todo_id, text: reason, source: 'rejection', createdAt: Date.now() }
      db.prepare('UPDATE proposals SET status = \'rejected\', reject_reason = ? WHERE id = ?').run(reason, request.proposalId)
      db.prepare('INSERT INTO thoughts (id, todo_id, text, source, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(thought.id, thought.todoId, thought.text, thought.source, thought.createdAt)
      db.prepare('UPDATE todos SET incubation_status = \'pending\', incubating_since = NULL WHERE id = ?').run(row.todo_id)
      this.emitChanged('status', row.todo_id)
      return Promise.resolve({
        ok: true,
        value: { proposal: rowToProposal({ ...row, status: 'rejected', reject_reason: reason }), thought },
      })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }

  /**
   * Validate the target and emit `idea-incubator/requested`; the host-plane
   * incubator plugin performs the actual pass when it is mounted.
   */
  @Remote('requestIncubate')
  requestIncubate(request: TodoRequestIncubateRequest): Promise<TodoRequestIncubateResult> {
    try {
      this.migrateLegacyBoard(request.cwd)
      const db = this.openExisting()
      if (db === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'the board is empty' } })
      }
      let todoId: string
      if (request.id !== undefined) {
        const row = db.prepare(
          'SELECT id FROM todos WHERE id = ? AND done = 0 AND incubation_status = \'pending\'',
        ).get(request.id) as { id: string } | undefined
        if (row === undefined) {
          return Promise.resolve({ ok: false, error: { code: 'invalid', message: `todo "${request.id}" is not pickable (unknown, done, or not pending)` } })
        }
        todoId = row.id
      } else {
        const row = db.prepare(
          `SELECT t.id FROM todos t
           WHERE t.done = 0 AND t.incubation_status = 'pending'
           ORDER BY (SELECT COUNT(*) FROM thoughts th WHERE th.todo_id = t.id) DESC, t.created_at ASC, t.rowid ASC
           LIMIT 1`,
        ).get() as { id: string } | undefined
        if (row === undefined) {
          return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'no pickable todo (nothing pending)' } })
        }
        todoId = row.id
      }
      this.ctx.emit('idea-incubator/requested', { todoId })
      return Promise.resolve({ ok: true, value: { todoId } })
    } catch (error) {
      return Promise.resolve(this.ioError(error))
    }
  }
}

export default TodoBoardService
