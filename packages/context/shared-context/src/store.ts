/**
 * Per-workspace SQLite persistence for shared context records.
 *
 * Each workspace owns one database file (default `<cwd>/.dsh/shared-context.db`)
 * so context is scoped to the directory that produced it and portable with it.
 * A record separates the lightweight index summary from the full content, so
 * the model-facing surface can inject indexes cheaply and fetch full text only
 * on demand. All methods are synchronous: `node:sqlite`'s `DatabaseSync`
 * matches the synchronous system-prompt provider contract.
 *
 * @module @deepseek-ai/dsh-shared-context/store
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** A single persisted context record, materialized from one table row. */
export interface SharedContextRecord {
  readonly id: string
  readonly sessionId: string
  readonly kind: string
  readonly title: string
  /** One-line index summary, injected cheaply into every turn. */
  readonly summary: string
  /** Full condensed content, fetched on demand. */
  readonly content: string
  readonly tags: readonly string[]
  /**
   * Provenance of the write: `user` for explicit user statements, `agent` for
   * model-facing tool writes, `distiller` for background review output.
   * Consumers use it to separate confirmed facts from inferred candidates.
   */
  readonly createdBy: string
  readonly createdAt: number
  readonly updatedAt: number
}

/** Input for {@link SharedContextStore.write}. */
export interface WriteInput {
  /** Existing record id to update in place; omitted creates a new record. */
  readonly id?: string
  readonly sessionId: string
  readonly kind: string
  readonly title: string
  readonly summary: string
  readonly content: string
  readonly tags?: readonly string[]
  /** Write provenance; defaults to `agent`. See {@link SharedContextRecord.createdBy}. */
  readonly createdBy?: string
}

/** Filter options for {@link SharedContextStore.list}. */
export interface ListOptions {
  /** Maximum records returned, newest first (default 20). */
  readonly limit?: number
  /** Only records of this kind. */
  readonly kind?: string
  /** Only records whose kind is in this list (ignored when `kind` is set). */
  readonly kinds?: readonly string[]
  /** Exclude records whose kind is in this list. */
  readonly excludeKinds?: readonly string[]
  /** Case-insensitive substring match over title, summary, and content. */
  readonly query?: string
  /** Return oldest first (created_at ascending) instead of newest first. */
  readonly oldestFirst?: boolean
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS records (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  summary    TEXT NOT NULL,
  content    TEXT NOT NULL,
  tags       TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS records_updated_at ON records (updated_at DESC);
`

interface Row {
  id: string
  session_id: string
  kind: string
  title: string
  summary: string
  content: string
  tags: string
  created_by: string
  created_at: number
  updated_at: number
}

/** Parse the JSON-encoded tags column without failing on a corrupted medium. */
function parseTags(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter((tag): tag is string => typeof tag === 'string')
    }
  } catch {
    // Fall through to an empty tag set.
  }
  return []
}

function recordFromRow(row: Row): SharedContextRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    content: row.content,
    tags: parseTags(row.tags),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * Synchronous per-workspace record store. Connections are cached by canonical
 * workspace path; the file is only created on the first write, never on read.
 */
export class SharedContextStore {
  private readonly connections = new Map<string, DatabaseSync>()

  constructor(
    private readonly dbFileName = 'shared-context.db',
    private readonly dirName = '.dsh',
  ) {}

  private canonical(cwd: string): string {
    return resolve(cwd)
  }

  private dbPathFor(cwd: string): string {
    return resolve(cwd, this.dirName, this.dbFileName)
  }

  /** Add a missing column when opening a pre-column database (idempotent). */
  private ensureColumn(db: DatabaseSync, name: string, ddl: string): void {
    try {
      db.exec(`ALTER TABLE records ADD COLUMN ${name} ${ddl}`)
    } catch {
      // The column already exists (fresh schema or already migrated).
    }
  }

  /** Apply every additive schema migration to an opened database. */
  private migrate(db: DatabaseSync): void {
    this.ensureColumn(db, 'summary', "TEXT NOT NULL DEFAULT ''")
    this.ensureColumn(db, 'created_by', "TEXT NOT NULL DEFAULT ''")
  }

  /** Open an existing database for reading, or undefined when none exists yet. */
  private openExisting(cwd: string): DatabaseSync | undefined {
    const key = this.canonical(cwd)
    const cached = this.connections.get(key)
    if (cached !== undefined) return cached
    const path = this.dbPathFor(key)
    if (!existsSync(path)) return undefined
    const db = new DatabaseSync(path)
    this.migrate(db)
    this.connections.set(key, db)
    return db
  }

  /** Open (creating when needed) a database for writing and ensure the schema. */
  private openForWrite(cwd: string): DatabaseSync {
    const key = this.canonical(cwd)
    const cached = this.connections.get(key)
    if (cached !== undefined) return cached
    const path = this.dbPathFor(key)
    mkdirSync(resolve(key, this.dirName), { recursive: true })
    const db = new DatabaseSync(path)
    db.exec(SCHEMA)
    this.migrate(db)
    this.connections.set(key, db)
    return db
  }

  /** List records for a workspace, newest first. Missing workspace → empty. */
  list(cwd: string, options: ListOptions = {}): SharedContextRecord[] {
    const db = this.openExisting(cwd)
    if (db === undefined) return []
    const limit = Math.max(1, Math.floor(options.limit ?? 20))
    const clauses: string[] = []
    const params: Array<string | number> = []
    if (options.kind !== undefined && options.kind.trim() !== '') {
      clauses.push('kind = ?')
      params.push(options.kind.trim())
    } else if (options.kinds !== undefined && options.kinds.length > 0) {
      clauses.push(`kind IN (${options.kinds.map(() => '?').join(', ')})`)
      params.push(...options.kinds)
    }
    if (options.excludeKinds !== undefined && options.excludeKinds.length > 0) {
      clauses.push(`kind NOT IN (${options.excludeKinds.map(() => '?').join(', ')})`)
      params.push(...options.excludeKinds)
    }
    const query = options.query?.trim()
    if (query !== undefined && query !== '') {
      clauses.push('(title LIKE ? OR summary LIKE ? OR content LIKE ?)')
      const like = `%${query}%`
      params.push(like, like, like)
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const order = options.oldestFirst === true
      ? 'ORDER BY created_at ASC, id ASC'
      : 'ORDER BY updated_at DESC'
    const rows = db
      .prepare(`SELECT * FROM records ${where} ${order} LIMIT ?`)
      .all(...params, limit) as unknown as Row[]
    return rows.map(recordFromRow)
  }

  /** Fetch one record by id, or undefined when absent. */
  get(cwd: string, id: string): SharedContextRecord | undefined {
    const db = this.openExisting(cwd)
    if (db === undefined) return undefined
    const row = db.prepare('SELECT * FROM records WHERE id = ?').get(id) as unknown as Row | undefined
    return row === undefined ? undefined : recordFromRow(row)
  }

  /** Insert or update one record. Returns the materialized record and whether it was created. */
  write(cwd: string, input: WriteInput): { record: SharedContextRecord; created: boolean } {
    const db = this.openForWrite(cwd)
    const now = Date.now()
    const id = input.id ?? randomUUID()
    const tags = JSON.stringify([...(input.tags ?? [])])
    const createdBy = input.createdBy ?? 'agent'
    const existing = db.prepare('SELECT id FROM records WHERE id = ?').get(id) as unknown as { id: string } | undefined
    if (existing === undefined) {
      db.prepare(
        'INSERT INTO records (id, session_id, kind, title, summary, content, tags, created_by, created_at, updated_at) '
        + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(id, input.sessionId, input.kind, input.title, input.summary, input.content, tags, createdBy, now, now)
    } else {
      db.prepare(
        'UPDATE records SET session_id = ?, kind = ?, title = ?, summary = ?, content = ?, tags = ?, created_by = ?, updated_at = ? '
        + 'WHERE id = ?',
      ).run(input.sessionId, input.kind, input.title, input.summary, input.content, tags, createdBy, now, id)
    }
    const row = db.prepare('SELECT * FROM records WHERE id = ?').get(id) as unknown as Row
    return { record: recordFromRow(row), created: existing === undefined }
  }

  /**
   * Total content characters across records of the given kinds — the budget
   * signal behind the Hermes-style character caps: when a kind is over budget
   * the writer must merge (replace overlapping entries and remove stale ones)
   * instead of appending forever.
   */
  kindChars(cwd: string, kinds: readonly string[]): number {
    const db = this.openExisting(cwd)
    if (db === undefined || kinds.length === 0) return 0
    const row = db
      .prepare(`SELECT COALESCE(SUM(LENGTH(content)), 0) AS n FROM records WHERE kind IN (${kinds.map(() => '?').join(', ')})`)
      .get(...kinds) as unknown as { n: number }
    return Number(row.n)
  }

  /**
   * Evict oldest records of one kind until the kind's total content fits the
   * budget. Only unconfirmed provenance (`distiller`, `auto`) is evicted —
   * user-stated and agent-written records are never silently dropped; when
   * they alone exceed the budget the overflow is reported instead.
   * @returns the number of records evicted.
   */
  evictToBudget(cwd: string, kind: string, budget: number): number {
    const db = this.openExisting(cwd)
    if (db === undefined) return 0
    let evicted = 0
    while (this.kindChars(cwd, [kind]) > budget) {
      const oldest = db.prepare(
        "SELECT id FROM records WHERE kind = ? AND created_by IN ('distiller', 'auto') "
        + 'ORDER BY created_at ASC, id ASC LIMIT 1',
      ).get(kind) as unknown as { id: string } | undefined
      if (oldest === undefined) break
      db.prepare('DELETE FROM records WHERE id = ?').run(oldest.id)
      evicted += 1
    }
    return evicted
  }

  /** Delete one record. Returns true when a row was removed. */
  remove(cwd: string, id: string): boolean {
    const db = this.openExisting(cwd)
    if (db === undefined) return false
    const result = db.prepare('DELETE FROM records WHERE id = ?').run(id)
    return Number(result.changes) > 0
  }

  /** Number of records in a workspace; zero when none exists. */
  count(cwd: string): number {
    const db = this.openExisting(cwd)
    if (db === undefined) return 0
    const row = db.prepare('SELECT COUNT(*) AS n FROM records').get() as unknown as { n: number }
    return Number(row.n)
  }
}
