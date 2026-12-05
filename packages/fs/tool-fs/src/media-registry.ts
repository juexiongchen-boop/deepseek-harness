/**
 * Per-agent media-display state shared by the explicit `show_image`/`show_video`
 * tools and the automatic turn-boundary scanner. Content-hash dedup (`shown`)
 * is the single coordination point: when either path displays a file, it records
 * the attachment id so the other path never re-displays the same bytes.
 * @module @deepseek-ai/dsh-tool-fs/media-registry
 */

import type { Agent } from '@deepseek-ai/dsh-agent'

/** Per-session state one agent accumulates across its turns. */
export interface MediaDisplayState {
  /** Attachment ids already displayed in this session (content-hash dedup). */
  readonly shown: Set<string>
  /** Media-file fingerprints as of the START of the current turn, keyed by target key. */
  readonly seen: Map<string, string>
}

/**
 * Weak-keyed registry: entries vanish with their agent, so a disposed session
 * never leaks scans or dedup state.
 */
export class MediaDisplayRegistry {
  private readonly states = new WeakMap<Agent, MediaDisplayState>()

  /** The state for one agent, creating it on first use. */
  stateFor(agent: Agent): MediaDisplayState {
    let state = this.states.get(agent)
    if (state === undefined) {
      state = { shown: new Set(), seen: new Map() }
      this.states.set(agent, state)
    }
    return state
  }

  /** Record one displayed attachment id for cross-path dedup. */
  markShown(agent: Agent, attachmentId: string): void {
    this.stateFor(agent).shown.add(attachmentId)
  }
}
