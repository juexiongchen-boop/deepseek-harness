/**
 * Host-side read-only Git repository queries over the Typert Remote boundary.
 * @module @deepseek-ai/dsh-git-history
 */

import { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {
  GitLogRequest,
  GitLogResult,
  GitLogValue,
  GitCwdRequest,
  GitBranchesResult,
  GitBranchesValue,
  GitBranchInfo,
  GitStatusResult,
  GitStatusValue,
  GitCommit,
} from './types.ts'

export type * from './types.ts'

/** Field separator for git pretty-format output (unit separator; never in human fields). */
const SEP = '\x1f'

/** In-memory cap per collected stream (1 MiB); history views stay far below this. */
const MAX_OUTPUT_BYTES = 1024 * 1024

/** Default commit count when a request omits `limit`. */
const DEFAULT_LIMIT = 50

declare module '@deepseek-ai/cordis' {
  interface Context {
    gitHistory: GitHistoryService
  }
}

/** One git invocation's collected result. */
interface GitRun {
  stdout: string
  stderr: string
  exitCode: number | null
}

/** Host service exposing the `gitHistory` Remote namespace. */
export class GitHistoryService extends TypertRemoteService {
  static inject = ['subprocess']

  constructor(ctx: Context) {
    super(ctx, 'gitHistory')
  }

  /**
   * Run one git command with collected stdio and no shell interpretation.
   * @param cwd - working directory for the child.
   * @param args - git arguments (after `git`).
   */
  private async runGit(cwd: string, args: string[]): Promise<GitRun> {
    let git: string
    try {
      git = await this.ctx.subprocess.resolveExecutable('git')
    } catch {
      return { stdout: '', stderr: 'git executable not found on PATH', exitCode: null }
    }
    const handle = this.ctx.subprocess.spawn({
      argv: [git, ...args],
      cwd,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: MAX_OUTPUT_BYTES },
        stderr: { maxBytes: MAX_OUTPUT_BYTES },
      },
      graceMs: 5000,
    })
    const outcome = await handle.done
    return {
      stdout: handle.collected.stdout?.readFrom(0).text ?? '',
      stderr: handle.collected.stderr?.readFrom(0).text ?? '',
      exitCode: outcome.exitCode,
    }
  }

  /**
   * Classify a failed git run. A non-zero exit from `git -C <cwd>` almost
   * always means the directory is not a repository (git prints that on stderr);
   * the spawn-level failure (exitCode null) means git itself is unavailable.
   */
  private failure(run: GitRun): { ok: false; error: { code: 'not-a-repo' | 'git-unavailable'; message: string } } {
    if (run.exitCode === null) {
      return { ok: false, error: { code: 'git-unavailable', message: run.stderr.trim() || 'git unavailable' } }
    }
    const message = run.stderr.trim()
    return {
      ok: false,
      error: {
        code: 'not-a-repo',
        message: message === '' ? `git exited ${String(run.exitCode)}` : message,
      },
    }
  }

  private async isShallow(cwd: string): Promise<boolean> {
    const run = await this.runGit(cwd, ['rev-parse', '--is-shallow-repository'])
    return run.exitCode === 0 && run.stdout.trim() === 'true'
  }

  /** Read the current shallow-clone fact once, ignoring failure. */
  private async shallowFact(cwd: string): Promise<boolean> {
    try {
      return await this.isShallow(cwd)
    } catch {
      return false
    }
  }

  /**
   * Read the commit history for a working directory.
   * @param request - absolute `cwd` and optional `limit`.
   */
  @Remote('log')
  async log(request: GitLogRequest): Promise<GitLogResult> {
    const { cwd, limit } = request
    const pretty = ['%H', '%h', '%P', '%s', '%an', '%ae', '%aI', '%D'].join(SEP)
    const run = await this.runGit(cwd, [
      'log',
      `--pretty=format:${pretty}`,
      '-n',
      String(typeof limit === 'number' && limit > 0 ? limit : DEFAULT_LIMIT),
    ])
    if (run.exitCode !== 0) {
      // A freshly initialized repository (`git init` with no commits yet) has no
      // history; surface it as an empty log instead of a fatal git error. git
      // reports it as `fatal: your current branch '<name>' does not have any
      // commits yet` (exit 128), which is a valid state, not a failure.
      if (/does not have any commits yet/i.test(run.stderr)) {
        return { ok: true, value: { commits: [], isShallow: false } }
      }
      return this.failure(run)
    }

    const commits: GitCommit[] = []
    for (const line of run.stdout.split('\n')) {
      if (line === '') continue
      const [hash, abbrevHash, parents, subject, author, authorEmail, date, refs] = line.split(SEP)
      if (hash === undefined) continue
      commits.push({
        hash: hash,
        abbrevHash: abbrevHash ?? hash.slice(0, 7),
        parents: parents === undefined || parents === '' ? [] : parents.split(' '),
        subject: subject ?? '',
        author: author ?? '',
        authorEmail: authorEmail ?? '',
        date: date ?? '',
        refs: refs === undefined || refs === '' ? [] : refs.split(', '),
      })
    }

    const value: GitLogValue = { commits, isShallow: await this.shallowFact(cwd) }
    return { ok: true, value }
  }

  /** Read the local branch list with upstream tracking facts. */
  @Remote('branches')
  async branches(_request: GitCwdRequest): Promise<GitBranchesResult> {
    const { cwd } = _request
    const format = ['%(HEAD)', '%(refname:short)', '%(upstream:short)', '%(upstream:track)'].join(SEP)
    const run = await this.runGit(cwd, ['for-each-ref', `--format=${format}`, 'refs/heads'])
    if (run.exitCode !== 0) return this.failure(run)

    const branches: GitBranchInfo[] = []
    for (const line of run.stdout.split('\n')) {
      if (line === '') continue
      const [head, name, upstream, track] = line.split(SEP)
      if (name === undefined || name === '') continue
      const parsed = parseTrack(track ?? '')
      branches.push({
        name,
        current: head === '*',
        ...(upstream === undefined || upstream === '' ? {} : { upstream }),
        ...(parsed === undefined ? {} : { ahead: parsed.ahead, behind: parsed.behind }),
      })
    }

    const value: GitBranchesValue = { branches }
    return { ok: true, value }
  }

  /** Read the current branch and worktree status (staged/unstaged/untracked). */
  @Remote('status')
  async status(_request: GitCwdRequest): Promise<GitStatusResult> {
    const { cwd } = _request
    const run = await this.runGit(cwd, ['status', '--porcelain=v1', '--branch'])
    if (run.exitCode !== 0) return this.failure(run)

    const value: GitStatusValue = {
      ahead: 0,
      behind: 0,
      staged: [],
      unstaged: [],
      untracked: [],
      clean: true,
      isShallow: await this.shallowFact(cwd),
    }

    for (const line of run.stdout.split('\n')) {
      if (line.startsWith('## ')) {
        const parsed = parseBranchHeader(line.slice(3))
        if (parsed.branch !== undefined) value.branch = parsed.branch
        value.ahead = parsed.ahead
        value.behind = parsed.behind
        continue
      }
      if (line.length < 4) continue
      const xy = line.slice(0, 2)
      const path = line.slice(3)
      if (xy === '??') {
        value.untracked.push(path)
        value.clean = false
        continue
      }
      const x = xy[0] ?? ' '
      const y = xy[1] ?? ' '
      if (x !== ' ' && x !== '?') { value.staged.push(path); value.clean = false }
      if (y !== ' ' && y !== '?') { value.unstaged.push(path); value.clean = false }
    }

    return { ok: true, value }
  }
}

/** Parse `[ahead 1, behind 2]` / `[gone]` tracking text. */
function parseTrack(track: string): { ahead: number; behind: number } | undefined {
  const ahead = /ahead (\d+)/.exec(track)
  const behind = /behind (\d+)/.exec(track)
  if (ahead === null && behind === null) return undefined
  return {
    ahead: ahead === null ? 0 : Number(ahead[1]),
    behind: behind === null ? 0 : Number(behind[1]),
  }
}

/** Parse the `## <branch>...<upstream> [ahead N, behind M]` status header. */
function parseBranchHeader(header: string): { branch?: string; ahead: number; behind: number } {
  let branch: string | undefined
  let ahead = 0
  let behind = 0

  // Unborn branch (repo initialized but no commits): `## No commits yet on <branch>`.
  const unborn = /^No commits yet on (.+)$/.exec(header)
  if (unborn !== null) {
    const name = unborn[1]
    branch = name === undefined || name === '' ? undefined : name
  } else {
    const ellipsis = header.indexOf('...')
    if (ellipsis >= 0) {
      const name = header.slice(0, ellipsis)
      branch = name === '' ? undefined : name
    } else {
      const name = header.split(' ')[0] ?? ''
      branch = name === '' || name === 'HEAD' ? undefined : name
    }
  }

  const a = /ahead (\d+)/.exec(header)
  const b = /behind (\d+)/.exec(header)
  if (a !== null) ahead = Number(a[1])
  if (b !== null) behind = Number(b[1])
  return { ...(branch === undefined ? {} : { branch }), ahead, behind }
}

export default GitHistoryService
