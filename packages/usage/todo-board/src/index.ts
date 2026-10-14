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

import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type {
  IdeaItem,
  IncubationStatus,
  ProposalItem,
  ThoughtItem,
  TodoBoardChangedEvent,
  TodoAddRequest,
  TodoAddResult,
  TodoAddThoughtRequest,
  TodoAddThoughtResult,
  TodoClearDoneRequest,
  TodoClearDoneResult,
  TodoConfirmProposalRequest,
  TodoConfirmProposalResult,
  TodoEditRequest,
  TodoEditResult,
  TodoItem,
  TodoListIdeasRequest,
  TodoListIdeasResult,
  TodoListRequest,
  TodoListResult,
  TodoRejectProposalRequest,
  TodoRejectProposalResult,
  TodoRemoveRequest,
  TodoRemoveResult,
  TodoRequestIncubateRequest,
  TodoRequestIncubateResult,
  TodoToggleRequest,
  TodoToggleResult,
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
CREATE INDEX IF NOT EXISTS proposals_todo ON proposals (todo_id, created_at)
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

/** Maximum stored text length (defends the file against runaway payloads). */
const MAX_TEXT_LENGTH = 500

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

function rowToItem(row: TodoRow): TodoItem {
  return { id: row.id, text: row.text, done: row.done !== 0, createdAt: row.created_at }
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

  /** Open an existing board for reading, or undefined when none exists yet. */
  private openExisting(): DatabaseSync | undefined {
    if (this.connection !== undefined) return this.connection
    if (!existsSync(this.dbPath)) return undefined
    const db = new DatabaseSync(this.dbPath)
    db.exec(SCHEMA)
    this.migrateIncubationColumns(db)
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
      const rows = db.prepare('SELECT id, text, done, created_at FROM todos ORDER BY created_at ASC, rowid ASC').all() as unknown as TodoRow[]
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
    try {
      this.migrateLegacyBoard(request.cwd)
      const item: TodoItem = { id: randomUUID(), text, done: false, createdAt: Date.now() }
      this.openForWrite()
        .prepare('INSERT INTO todos (id, text, done, created_at) VALUES (?, ?, 0, ?)')
        .run(item.id, item.text, item.createdAt)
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
      const row = db?.prepare('SELECT id, text, done, created_at FROM todos WHERE id = ?').get(request.id) as TodoRow | undefined
      if (db === undefined || row === undefined) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: `unknown todo "${request.id}"` } })
      }
      db.prepare('UPDATE todos SET done = ? WHERE id = ?').run(row.done === 0 ? 1 : 0, request.id)
      return Promise.resolve({ ok: true, value: { item: rowToItem({ ...row, done: row.done === 0 ? 1 : 0 }) } })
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
        'SELECT id, text, done, created_at, incubation_status FROM todos ORDER BY created_at ASC, rowid ASC',
      ).all() as unknown as IncubatedTodoRow[]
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
