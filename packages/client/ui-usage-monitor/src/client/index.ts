/**
 * Usage-monitor overlay plugin, browser half: mounts the host `usageMonitor`
 * Remote contribution, then registers one entry into the frame-wide
 * `shell.overlay` list slot. The current session's `tokenUsage` projection is
 * read through a derived observable over `ctx.sessions.currentProvideInfo`
 * (the overlay slot is root-scoped, so the session-bound `useProjection` hook
 * is not available to it) and handed to the component as the `useUsage` hook
 * via the inject `hooks` compartment. Balance arrives from the host Remote.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the `shell.overlay` SlotMap merge.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the `ctx.remote` Context merge.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { UsageMonitorBalanceResult } from '@deepseek-ai/dsh-usage-monitor/types'
import { UsageMonitorPopup } from './UsageMonitorPopup.tsx'

export type { UsageMonitorBalanceResult } from '@deepseek-ai/dsh-usage-monitor/types'

/** Required services: the slot registry, the sessions runtime, and the Remote carrier. */
export const inject = ['slots', 'sessions', 'remote', 'remote.usageMonitor']

/** Injected business face handed to the popup component (plus the `useUsage` hook from the `hooks` compartment). */
export interface UsageMonitorInjected {
  /** Query the DeepSeek account balance through the host Remote. */
  loadBalance: () => Promise<UsageMonitorBalanceResult>
}

/**
 * Derive one projection key's value for the CURRENT session as a
 * {@link HostObservable}. It switches subscription whenever the current
 * session (or its projection face) changes, and reads `undefined` while no
 * session is current or the key has never been carried.
 * @param ctx - client root context.
 * @param key - projection key (`tokenUsage`, `contextPressure`, …).
 * @returns a bare observable of the current value.
 */
function currentSessionProjection(ctx: ClientContext, key: string): HostObservable<unknown> {
  const listeners = new Set<() => void>()
  let face: HostObservable<unknown> | undefined
  let unsubFace: (() => void) | undefined

  const publish = (): void => {
    for (const listener of [...listeners]) listener()
  }

  const reconcile = (): void => {
    const info = ctx.sessions.currentProvideInfo.getSnapshot()
    const next = info.projections?.faceOf(key)
    if (next !== face) {
      unsubFace?.()
      unsubFace = undefined
      face = next
      if (face !== undefined) unsubFace = face.subscribe(publish)
      publish()
    }
  }

  ctx.sessions.currentProvideInfo.subscribe(reconcile)
  reconcile()

  return {
    getSnapshot: () => face?.getSnapshot(),
    subscribe: (fn: () => void): (() => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
  }
}

/**
 * Client plugin body: mount the balance Remote, then contribute the floating
 * card into `shell.overlay`.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const usage = currentSessionProjection(ctx, 'tokenUsage')

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'usage-monitor',
    order: 100,
    inject: (): UsageMonitorInjected & { hooks: { usage: HostObservable<unknown> } } => ({
      hooks: { usage },
      loadBalance: async (): Promise<UsageMonitorBalanceResult> => {
        const carried = await ctx.remote.usageMonitor.balance({})
        if (!carried.ok) {
          return { ok: false, error: { code: 'upstream', message: carried.error.message } }
        }
        return carried.value
      },
    }),
  }, UsageMonitorPopup))
}
