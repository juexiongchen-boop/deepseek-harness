// Process-view context: lets every part of a turn (ChatView's summary bar /
// live card, AssistantMarkdown's reasoning rows and narration text) agree on
// whether the turn's process area is collapsed. Turns default to collapsed
// (card only); clicking the card expands. Reasoning rows and non-final
// narration text hide while their turn is collapsed — the card is the single
// door into the whole process.

import { createContext, useContext } from 'react'

export interface ProcessViewState {
  /** True when a managed turn's process area is collapsed to its bar/card. */
  isTurnCollapsed: (turn: number) => boolean
  /**
   * True for an assistant-step whose text is mid-turn narration, not the
   * turn's answer: every step except the closing content step (or, while the
   * turn is open, the provisionally last step — its text stays visible until
   * a later step proves it was narration, user 拍板 2026-10-18).
   */
  isNarrationStep: (key: string) => boolean
}

const DEFAULT_STATE: ProcessViewState = { isTurnCollapsed: () => false, isNarrationStep: () => false }

export const ProcessViewContext = createContext<ProcessViewState>(DEFAULT_STATE)

export function useProcessView(): ProcessViewState {
  return useContext(ProcessViewContext)
}
