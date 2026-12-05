/**
 * Direct SQLite access to the global todo board for the idea incubator.
 *
 * Deliberately independent of the `todoBoard` Remote service: the timer pass
 * and the background incubation session both run on the host plane, where
 * talking to the SAME file through node:sqlite (fully synchronous, single
 * host process) keeps every mutation serialized without crossing the Remote
 * boundary. The schema block below is a verbatim copy of todo-board's — both
 * packages apply it idempotently so whichever opens the file first creates it.
 * @module @deepseek-ai/dsh-idea-incubator/store
 */

import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'

/** Default board path — the SAME file the todoBoard service owns. */
export function defaultBoardPath(): string {
  return dshHomePath('todo-board.db')
}

/** Schema identical to todo-board's, applied idempotently on every open. */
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

/** Verbatim copy of todo-board's post-hoc column migrations. */
const INCUBATION_COLUMN_MIGRATIONS = [
  'ALTER TABLE todos ADD COLUMN incubation_status TEXT NOT NULL DEFAULT \'pending\'',
  'ALTER TABLE todos ADD COLUMN incubating_since INTEGER',
]

/**
 * Open (creating when needed) the board and ensure the schema. Callers open
 * per pass / per tool call and close promptly — opens are cheap and the file
 * is never held across awaits.
 */
export function openBoard(dbPath: string): DatabaseSync {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(SCHEMA)
  for (const ddl of INCUBATION_COLUMN_MIGRATIONS) {
    try {
      db.exec(ddl)
    } catch {
      /* duplicate column: the migration already ran on this file */
    }
  }
  return db
}

/** One accumulated thought as the incubation prompt sees it. */
export interface IncubatorThought {
  text: string
  /** 'user' = 用户随手记; 'rejection' = 一次方案打回的意见. */
  source: string
  createdAt: number
}

/** A todo claimed for incubation, with its full thought context. */
export interface ClaimedIdea {
  todoId: string
  text: string
  thoughts: IncubatorThought[]
}

interface ClaimRow {
  id: string
  text: string
}

/**
 * Reset todos stuck in 孵化中 beyond `staleMs` (the process died mid-pass).
 * @returns how many claims were recovered.
 */
export function resetStaleClaims(db: DatabaseSync, staleMs: number): number {
  const cutoff = Date.now() - staleMs
  const result = db.prepare(
    `UPDATE todos SET incubation_status = 'pending', incubating_since = NULL
     WHERE incubation_status = 'incubating' AND incubating_since IS NOT NULL AND incubating_since < ?`,
  ).run(cutoff)
  return Number(result.changes)
}

/**
 * Atomically claim one pickable todo (not done, status 待孵化). With
 * `todoId` the specific todo is claimed; otherwise the pool's best candidate
 * wins: most accumulated thoughts first, then oldest. node:sqlite is fully
 * synchronous and the host is one process, so the conditional UPDATE is the
 * claim — no lock protocol needed. Passes are additionally serialized by the
 * plugin's in-process running flag.
 * @returns the claimed idea with its thoughts, or undefined when the pool is empty.
 */
export function claimIdea(db: DatabaseSync, todoId?: string): ClaimedIdea | undefined {
  let id: string | undefined
  if (todoId !== undefined) {
    id = todoId
  } else {
    const row = db.prepare(
      `SELECT t.id FROM todos t
       WHERE t.done = 0 AND t.incubation_status = 'pending'
       ORDER BY (SELECT COUNT(*) FROM thoughts th WHERE th.todo_id = t.id) DESC, t.created_at ASC, t.rowid ASC
       LIMIT 1`,
    ).get() as { id: string } | undefined
    id = row?.id
  }
  if (id === undefined) return undefined
  // The WHERE clause is the guard: zero changes means someone (or a `done`
  // flip) took the todo out of the pool between selection and claim.
  const claimed = db.prepare(
    `UPDATE todos SET incubation_status = 'incubating', incubating_since = ?
     WHERE id = ? AND done = 0 AND incubation_status = 'pending'`,
  ).run(Date.now(), id)
  if (Number(claimed.changes) === 0) return undefined
  const todo = db.prepare('SELECT id, text FROM todos WHERE id = ?').get(id) as unknown as ClaimRow
  const thoughts = db.prepare(
    'SELECT text, source, created_at FROM thoughts WHERE todo_id = ? ORDER BY created_at ASC, rowid ASC',
  ).all(id) as unknown as Array<{ text: string; source: string; created_at: number }>
  return {
    todoId: todo.id,
    text: todo.text,
    thoughts: thoughts.map(row => ({ text: row.text, source: row.source, createdAt: row.created_at })),
  }
}

/**
 * Give a claimed todo back to the pool. Used for pass-end reconciliation
 * when the agent failed to submit a proposal, so the idea retries on a later
 * pass instead of waiting out the stale-claim window.
 */
export function releaseClaim(db: DatabaseSync, todoId: string): void {
  db.prepare(
    `UPDATE todos SET incubation_status = 'pending', incubating_since = NULL
     WHERE id = ? AND incubation_status = 'incubating'`,
  ).run(todoId)
}

/** Whether the todo is still in 孵化中 (post-pass reconciliation probe). */
export function isClaimed(db: DatabaseSync, todoId: string): boolean {
  const row = db.prepare('SELECT incubation_status AS s FROM todos WHERE id = ?').get(todoId) as { s: string } | undefined
  return row?.s === 'incubating'
}

/**
 * Whether the pool still has a pickable idea (pending, not done). Read after a
 * pass to decide whether the drain chain books another one.
 */
export function hasPickable(db: DatabaseSync): boolean {
  const row = db.prepare(
    'SELECT 1 AS x FROM todos WHERE done = 0 AND incubation_status = \'pending\' LIMIT 1',
  ).get()
  return row !== undefined
}

/** Maximum length of one proposal section (same bound as todo-board's). */
export const MAX_PROPOSAL_SECTION_LENGTH = 4000

export interface ProposalDraft {
  todoId: string
  requirement: string
  plan: string
  risks: string
}

/**
 * Persist a drafted proposal and move the todo to 待确认.
 * @throws when the todo is unknown or not currently claimed (孵化中) — only a
 * claimed todo may receive a proposal, which is what makes the write-back
 * idempotent against duplicate agent submissions.
 * @returns the minted proposal id.
 */
export function submitProposal(db: DatabaseSync, draft: ProposalDraft): string {
  const requirement = draft.requirement.trim().slice(0, MAX_PROPOSAL_SECTION_LENGTH)
  const plan = draft.plan.trim().slice(0, MAX_PROPOSAL_SECTION_LENGTH)
  const risks = draft.risks.trim().slice(0, MAX_PROPOSAL_SECTION_LENGTH)
  if (requirement === '' || plan === '') {
    throw new Error('proposal requires non-empty requirement and plan')
  }
  const row = db.prepare('SELECT incubation_status AS s FROM todos WHERE id = ?').get(draft.todoId) as { s: string } | undefined
  if (row === undefined) throw new Error(`unknown todo "${draft.todoId}"`)
  if (row.s !== 'incubating') {
    throw new Error(`todo "${draft.todoId}" is not being incubated (status ${row.s}); claim it first`)
  }
  const proposalId = randomUUID()
  db.prepare(
    `INSERT INTO proposals (id, todo_id, requirement, plan, risks, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
  ).run(proposalId, draft.todoId, requirement, plan, risks, Date.now())
  db.prepare(
    'UPDATE todos SET incubation_status = \'proposed\', incubating_since = NULL WHERE id = ?',
  ).run(draft.todoId)
  return proposalId
}
