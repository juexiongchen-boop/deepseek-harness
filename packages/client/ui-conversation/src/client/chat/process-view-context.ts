// Process-view context: lets every part of a turn (ChatView's summary bar,
// AssistantMarkdown's reasoning rows) agree on whether the turn's process
// area is collapsed. Closed turns default to collapsed (bar only); clicking
// the bar expands. Reasoning rows hide while their turn is collapsed — the
// bar is the single door into the whole process.

import { createContext, useContext } from 'react'

export interface ProcessViewState {
  /** True when a closed turn's process area is collapsed to its summary bar. */
  isTurnCollapsed: (turn: number) => boolean
}

const DEFAULT_STATE: ProcessViewState = { isTurnCollapsed: () => false }

export const ProcessViewContext = createContext<ProcessViewState>(DEFAULT_STATE)

export function useProcessView(): ProcessViewState {
  return useContext(ProcessViewContext)
}
