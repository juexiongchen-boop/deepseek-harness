/**
 * Public request, value, and failure vocabulary for Git repository queries.
 * Types only, so generated Remote clients consume them without importing Host
 * runtime code.
 * @module @deepseek-ai/dsh-git-history/types
 */

/** Request for the commit history of one working directory. */
export interface GitLogRequest {
  /** Absolute working directory to read (the current session cwd). */
  cwd: string
  /** Maximum commits to return; defaults to 50. */
  limit?: number
}

/** Request carrying only the working directory to read. */
export interface GitCwdRequest {
  cwd: string
}

/** One commit in the history view. */
export interface GitCommit {
  hash: string
  abbrevHash: string
  parents: string[]
  subject: string
  author: string
  authorEmail: string
  /** ISO-8601 author date. */
  date: string
  /** Branch/tag decorations pointing at this commit (e.g. `HEAD -> master`, `origin/master`). */
  refs: string[]
}

export interface GitLogValue {
  commits: GitCommit[]
  /** True when the repository is a shallow clone (history truncated). */
  isShallow: boolean
}

/** One branch row. */
export interface GitBranchInfo {
  name: string
  current: boolean
  upstream?: string
  /** `ahead`/`behind` vs upstream, or undefined when no upstream is set. */
  ahead?: number
  behind?: number
}

export interface GitBranchesValue {
  branches: GitBranchInfo[]
}

export interface GitStatusValue {
  /** Current branch short name, or undefined when detached or unborn. */
  branch?: string
  ahead: number
  behind: number
  /** Repo-relative paths with staged changes. */
  staged: string[]
  /** Repo-relative paths with unstaged changes. */
  unstaged: string[]
  /** Repo-relative paths that are untracked. */
  untracked: string[]
  clean: boolean
  /** True when the repository is a shallow clone. */
  isShallow: boolean
}

export interface GitHistoryError {
  code: 'not-a-repo' | 'git-unavailable' | 'upstream'
  message: string
}

export type GitLogResult =
  | { ok: true; value: GitLogValue }
  | { ok: false; error: GitHistoryError }

export type GitBranchesResult =
  | { ok: true; value: GitBranchesValue }
  | { ok: false; error: GitHistoryError }

export type GitStatusResult =
  | { ok: true; value: GitStatusValue }
  | { ok: false; error: GitHistoryError }
