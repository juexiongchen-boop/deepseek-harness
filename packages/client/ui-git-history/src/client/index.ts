/**
 * Git-history overlay plugin, browser half: mounts the host `gitHistory`
 * Remote contribution, then registers one entry into the frame-wide
 * `shell.overlay` list slot. The current session's `cwd` is derived through
 * the sessions list snapshot (the overlay slot is root-scoped, so the
 * session-bound provide channel is not available to it) and handed to the
 * component as the `useCwd` hook via the inject `hooks` compartment.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the `shell.overlay` SlotMap merge.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the `ctx.remote` Context merge.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {
  GitLogResult, GitBranchesResult, GitStatusResult,
} from '@deepseek-ai/dsh-git-history/types'
import { GitHistoryPopup } from './GitHistoryPopup.tsx'

export type { GitLogResult, GitBranchesResult, GitStatusResult } from '@deepseek-ai/dsh-git-history/types'
export type { GitCommit, GitBranchInfo, GitStatusValue, GitLogValue, GitHistoryError } from '@deepseek-ai/dsh-git-history/types'

/** Required services: the slot registry, the sessions runtime, and the Remote carrier. */
export const inject = ['slots', 'sessions', 'remote', 'remote.gitHistory']

/** Injected business face handed to the popup component. */
export interface GitHistoryInjected {
  loadLog: (cwd: string) => Promise<GitLogResult>
  loadBranches: (cwd: string) => Promise<GitBranchesResult>
  loadStatus: (cwd: string) => Promise<GitStatusResult>
}

/**
 * Derive the CURRENT session's cwd as a {@link HostObservable}. It switches
 * whenever the selection (or its cwd) changes, and reads `undefined` while no
 * session is current or the session has no cwd.
 * @param ctx - client root context.
 */
function currentCwd(ctx: ClientContext): HostObservable<string | undefined> {
  const listeners = new Set<() => void>()

  const read = (): string | undefined => {
    const list = ctx.sessions.list.getSnapshot()
    const id = list.current
    if (id === undefined) return undefined
    return list.byId[id]?.cwd
  }

  let snapshot = read()
  ctx.sessions.list.subscribe(() => {
    const next = read()
    if (next === snapshot) return
    snapshot = next
    for (const listener of [...listeners]) listener()
  })

  return {
    getSnapshot: () => snapshot,
    subscribe: (fn: () => void): (() => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
  }
}

/**
 * Client plugin body: mount the Git Remote, then contribute the floating card
 * into `shell.overlay`.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const cwd = currentCwd(ctx)

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'git-history',
    order: 90,
    inject: (): GitHistoryInjected & { hooks: { cwd: HostObservable<string | undefined> } } => ({
      hooks: { cwd },
      loadLog: async (cwd): Promise<GitLogResult> => {
        const carried = await ctx.remote.gitHistory.log({ cwd })
        return carried.ok
          ? carried.value
          : { ok: false, error: { code: 'upstream', message: carried.error.message } }
      },
      loadBranches: async (cwd): Promise<GitBranchesResult> => {
        const carried = await ctx.remote.gitHistory.branches({ cwd })
        return carried.ok
          ? carried.value
          : { ok: false, error: { code: 'upstream', message: carried.error.message } }
      },
      loadStatus: async (cwd): Promise<GitStatusResult> => {
        const carried = await ctx.remote.gitHistory.status({ cwd })
        return carried.ok
          ? carried.value
          : { ok: false, error: { code: 'upstream', message: carried.error.message } }
      },
    }),
  }, GitHistoryPopup))
}
