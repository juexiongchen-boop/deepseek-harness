/**
 * Calendar plugin contract: the injected face the sidebar entry component
 * receives from the plugin apply, plus the local wire mirror of the host's
 * `session.artifacts` value (kept package-local so the bundle needs no value
 * import from the apiproxy layer).
 */
import type { SessionId } from '@deepseek-ai/dsh-client-connection/client'

/** Wire value of `session.artifacts` (host contract mirror). */
export interface CalendarArtifacts {
  files: readonly { path: string; op: string; time: number }[]
  lastAssistantText?: string
  lastProductiveAt?: number
}

/** Plugin-injected actions for the calendar entry component. */
export interface CalendarRootInjected {
  /** Scan one session's transcript for produced files and closing text. */
  loadArtifacts: (sessionId: SessionId) => Promise<CalendarArtifacts>
  /** Select the session as current (conversation jump target). */
  openSession: (sessionId: SessionId) => void
}
