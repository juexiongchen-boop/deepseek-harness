/**
 * Error-log distillation leg: after each background review pass, scan the
 * global error whiteboard (`<dshHome>/errors.db`, the same SQLite the
 * `errors.mjs` CLI maintains) for root causes that crossed their repetition
 * threshold and draft `lessons` rows (status 'draft') for the user to approve.
 *
 * Design notes:
 *
 * - The scan runs inside `runOnePass`, so it inherits the pass lock: the
 *   24/7 web instance and the one-shot scheduled-task instance never scan
 *   concurrently, and no second lock file is needed.
 * - The database is opened with `busy_timeout` because a live conversation
 *   can append to the same file through the CLI at any moment; the write
 *   transaction is kept as short as possible.
 * - Schema ownership stays with the CLI: a missing database is a soft skip,
 *   this module never creates tables.
 * - Drafts are invisible to the stable-layer LESSONS.md export until the
 *   user approves them (`lessons approve`), mirroring the manual flow.
 * - Thresholds mirror the CLI: runtime >= 4 accumulated occurrences, the
 *   user-corrected kinds (misunderstanding/engineering) >= 2.
 *
 * @module @deepseek-ai/dsh-shared-context/errors-distill
 */

import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { runAuxCompletion } from './aux-llm.ts'

/** Policy for one error-distillation scan. */
export interface ErrorsDistillOptions {
  /** Absolute path of the error whiteboard (DSH_ERRORS_DB || <dshHome>/errors.db). */
  readonly errorsDbPath: string
  /** Occurrence threshold for runtime errors (default 4). */
  readonly runtimeThreshold: number
  /** Occurrence threshold for user-corrected kinds (default 2). */
  readonly correctionThreshold: number
  /** Maximum candidates sent to the model in one scan (default 10). */
  readonly maxCandidates: number
  /** Maximum output tokens of the distillation call (default 3000). */
  readonly maxTokens: number
}

/** Outcome counters of one scan, for logs and tests. */
export interface ErrorsDistillResult {
  readonly candidates: number
  readonly drafted: number
}

/** One error row as the CLI stores it (only the fields the prompt needs). */
interface ErrorRow {
  readonly signature: string
  readonly title: string
  readonly type: string
  readonly phenomenon: string
  readonly root_cause: string
  readonly correction: string
  readonly solution: string
  readonly followup: string
  readonly tags: string
  readonly seen_count: number
  readonly cases: string
}

/** One drafted lesson parsed from the model output. */
interface DraftLesson {
  readonly title: string
  readonly summary: string
  readonly body: string
  readonly tags: string
  readonly source_signature: string
}

const ERRORS_DISTILL_INSTRUCTION = [
  'You are distilling repeated errors from an AI agent\'s global error log into durable up-front rules ("lessons") that future conversations must see before acting.',
  '',
  'Input: a JSON array of error records. Each record aggregates multiple occurrences of one root cause (fields: signature, title, type, phenomenon, root_cause, correction, solution, followup, tags, seen_count, cases).',
  '',
  'Rules:',
  '1. Output STRICT JSON only, no markdown fences: {"lessons":[{"title":"...","summary":"...","body":"...","tags":"a,b","source_signature":"..."}]}',
  '2. One lesson per input record. If two records share one root cause, merge them into a single lesson.',
  '3. title: 中文祈使句规则名（≤30字），一眼看出「别再做什么」。',
  '4. summary: 一句话要点（≤60字）。',
  '5. body: 中文 3-6 行：根因一句话 + 编号列出的可执行规则 + 历史（出现次数与典型场景）。',
  '6. 只从输入事例归纳，禁止编造输入里没有的事实。',
  '7. source_signature 必须逐字等于某条输入记录的 signature 字段；合并多条时取 seen_count 最大者。',
].join('\n')

/**
 * Open the whiteboard read/write, or return undefined when it does not exist.
 * Never creates the file or its tables — schema ownership stays with the CLI.
 */
function openErrorsDb(path: string): DatabaseSync | undefined {
  if (!existsSync(path)) return undefined
  try {
    const db = new DatabaseSync(path)
    // A live conversation can hold a short write lock via the CLI at any time.
    db.exec('PRAGMA busy_timeout = 5000')
    return db
  } catch {
    return undefined
  }
}

/** List undistilled records that crossed their per-kind threshold, most frequent first. */
function listCandidates(db: DatabaseSync, options: ErrorsDistillOptions): ErrorRow[] {
  const rows = db.prepare('SELECT * FROM errors WHERE distilled = 0 ORDER BY seen_count DESC').all() as unknown as ErrorRow[]
  return rows
    .filter(row => row.seen_count >= (row.type === 'runtime' ? options.runtimeThreshold : options.correctionThreshold))
    .slice(0, options.maxCandidates)
}

/** Parse the model output tolerantly: accept a fenced payload, reject anything else. */
function parseDraftLessons(text: string): DraftLesson[] {
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(text)
  const payload = (fence?.[1] ?? text).trim()
  try {
    const parsed = JSON.parse(payload) as { lessons?: unknown }
    if (!Array.isArray(parsed.lessons)) return []
    const lessons: DraftLesson[] = []
    for (const raw of parsed.lessons) {
      if (typeof raw !== 'object' || raw === null) continue
      const lesson = raw as Record<string, unknown>
      if (typeof lesson.title !== 'string' || lesson.title.trim() === '') continue
      if (typeof lesson.source_signature !== 'string' || lesson.source_signature.trim() === '') continue
      lessons.push({
        title: lesson.title.trim(),
        summary: typeof lesson.summary === 'string' ? lesson.summary.trim() : '',
        body: typeof lesson.body === 'string' ? lesson.body.trim() : '',
        tags: typeof lesson.tags === 'string' ? lesson.tags.trim() : '',
        source_signature: lesson.source_signature,
      })
    }
    return lessons
  } catch {
    return []
  }
}

/**
 * Run one error-distillation scan: list threshold-crossing candidates, ask the
 * model for draft lessons, insert them as `status='draft'` and mark the source
 * signatures `distilled=1` in the same short transaction. A candidate the model
 * did not cover stays pending and resurfaces on the next pass.
 */
export async function runErrorsDistill(
  ctx: Context,
  sessionId: SessionId | undefined,
  target: { provider: string; model: string },
  options: ErrorsDistillOptions,
): Promise<ErrorsDistillResult> {
  const db = openErrorsDb(options.errorsDbPath)
  if (db === undefined) return { candidates: 0, drafted: 0 }
  try {
    const candidates = listCandidates(db, options)
    if (candidates.length === 0) return { candidates: 0, drafted: 0 }
    const prompt = `${ERRORS_DISTILL_INSTRUCTION}\n\nERROR RECORDS:\n${JSON.stringify(candidates, null, 2)}`
    const text = await runAuxCompletion(ctx, sessionId, target, prompt, options.maxTokens)
    if (text === undefined) return { candidates: candidates.length, drafted: 0 }
    const knownSignatures = new Set(candidates.map(row => row.signature))
    // Guard against hallucinated sources: a draft only counts when its source
    // signature is one of the records actually sent to the model.
    const drafts = parseDraftLessons(text).filter(lesson => knownSignatures.has(lesson.source_signature))
    if (drafts.length === 0) return { candidates: candidates.length, drafted: 0 }
    const now = new Date().toISOString()
    let drafted = 0
    db.exec('BEGIN IMMEDIATE')
    try {
      const findByTitle = db.prepare('SELECT id FROM lessons WHERE title = ?')
      const insert = db.prepare(
        `INSERT INTO lessons (title, summary, body, tags, source_signature, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'draft', ?, ?)`,
      )
      const markDone = db.prepare('UPDATE errors SET distilled = 1 WHERE signature = ?')
      for (const lesson of drafts) {
        if (findByTitle.get(lesson.title) !== undefined) {
          // Same rule already drafted or approved: still mark the source done,
          // so the candidate stops resurfacing without duplicating the lesson.
          markDone.run(lesson.source_signature)
          continue
        }
        insert.run(lesson.title, lesson.summary, lesson.body, lesson.tags, lesson.source_signature, now, now)
        markDone.run(lesson.source_signature)
        drafted += 1
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return { candidates: candidates.length, drafted }
  } finally {
    try {
      db.close()
    } catch {
      // Already closed; nothing to do.
    }
  }
}
