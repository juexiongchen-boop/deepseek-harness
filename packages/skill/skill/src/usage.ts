/**
 * Skill usage telemetry: one JSON document under the harness home recording
 * per-skill load activity. The lifecycle curator reads the same document to
 * apply deterministic stale/archive transitions, so this store is the single
 * shared format between the loading path (tool-skill) and the maintenance
 * path (skill-filesystem).
 *
 * Keys are `${source}:${name}` (not paths) so usage survives a skill moving
 * between roots. Writes are atomic (tmp file + rename) and deliberately
 * best-effort: telemetry must never break a skill load.
 *
 * @module @deepseek-ai/dsh-skill/usage
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** Usage telemetry for one skill. */
export interface SkillUsageEntry {
  /** Total successful loads through the model-facing loader. */
  loads: number
  /** Epoch milliseconds of the most recent activity (load or write). */
  lastActivityAt: number
  /** Epoch milliseconds when the skill file was first created, when known. */
  createdAt?: number
}

/** On-disk document shape. */
interface UsageFile {
  version: 1
  /** Epoch milliseconds of the curator's most recent completed pass. */
  curatorLastRunAt?: number
  entries: Record<string, SkillUsageEntry>
}

/** Compose the stable usage key for one skill identity. */
export function skillUsageKey(source: string, name: string): string {
  return `${source}:${name}`
}

/** JSON-file-backed usage store shared by the loader and the curator. */
export class SkillUsageStore {
  constructor(private readonly path: string) {}

  private load(): UsageFile {
    try {
      if (!existsSync(this.path)) return { version: 1, entries: {} }
      const parsed: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      if (typeof parsed !== 'object' || parsed === null) return { version: 1, entries: {} }
      const raw = parsed as { curatorLastRunAt?: unknown; entries?: unknown }
      if (typeof raw.entries !== 'object' || raw.entries === null) return { version: 1, entries: {} }
      return {
        version: 1,
        ...typeof raw.curatorLastRunAt === 'number' ? { curatorLastRunAt: raw.curatorLastRunAt } : {},
        entries: raw.entries as Record<string, SkillUsageEntry>,
      }
    } catch {
      return { version: 1, entries: {} }
    }
  }

  private save(file: UsageFile): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.tmp`
    writeFileSync(temporary, JSON.stringify(file), 'utf8')
    renameSync(temporary, this.path)
  }

  /** Record one activity (load or write) for a skill key. Best-effort: failures are swallowed. */
  recordActivity(key: string, now = Date.now()): void {
    try {
      const file = this.load()
      const existing = file.entries[key]
      file.entries[key] = {
        loads: (existing?.loads ?? 0) + 1,
        lastActivityAt: now,
        ...existing?.createdAt !== undefined ? { createdAt: existing.createdAt } : {},
      }
      this.save(file)
    } catch {
      // Telemetry is advisory; a corrupted store never breaks the caller.
    }
  }

  /** Look up one skill's usage entry, or undefined when never recorded. */
  get(key: string): SkillUsageEntry | undefined {
    return this.load().entries[key]
  }

  /** Epoch milliseconds of the curator's last completed pass, or undefined. */
  curatorLastRunAt(): number | undefined {
    return this.load().curatorLastRunAt
  }

  /** Mark the curator's completed pass. Best-effort like {@link recordActivity}. */
  markCuratorRun(now = Date.now()): void {
    try {
      const file = this.load()
      file.curatorLastRunAt = now
      this.save(file)
    } catch {
      // Advisory telemetry; see recordActivity.
    }
  }
}
