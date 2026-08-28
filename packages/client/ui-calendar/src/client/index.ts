/**
 * 成果日历 plugin, browser half: one `sidebar.footer.action` list entry that
 * renders the trigger row plus, while open, two viewport-anchored floating
 * layers — the heat-map calendar card and the per-day results popover.
 * Data comes from the global sessions snapshot (every slot component already
 * receives `useSessions`) and the host's `session.artifacts` scan, loaded
 * lazily per expanded card.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
// Type-only: pulls the ui-sidebar SlotMap merge ('sidebar.footer.action').
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { CalendarRootInjected } from './contract.ts'
import { CalendarRoot } from './CalendarRoot.tsx'

export type {
  CalendarArtifacts, CalendarRootInjected,
} from './contract.ts'

/**
 * Required services: the footer-action slot (declared by ui-sidebar, whose
 * apply order is unconstrained — the registration rides slots.inject) and
 * the sessions runtime.
 */
export const inject = ['slots', 'sessions', 'connection']

/**
 * Register the calendar entry into the sidebar footer action list.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const connection = ctx.get('connection') as ConnectionHandle
  const injected = (): CalendarRootInjected => ({
    loadArtifacts: async (sessionId) => {
      const response = await connection.api.sessions.artifacts({ sessionId })
      if (!response.result.ok) throw new Error(response.result.error.message)
      return response.result.value
    },
    openSession: (sessionId) => { ctx.sessions.open(sessionId) },
  })
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action',
    id: 'calendar',
    order: 0,
    inject: injected,
  }, CalendarRoot))
}
