// Turn-level process display planning (RichBlocks process area):
// - CLOSED turn: its tool rows collapse into one summary bar ("工作过程 ·
//   全部完成 · N 次工具调用 · M 次编辑 · K 次搜索 · 用时 Xs"); expanding the
//   bar reveals the rows BELOW it (downward growth, bar stays on top).
// - OPEN (running) turn: tool rows stay visible, but only the latest 4;
//   earlier rows fold behind a divider that always trails the visible list
//   and expands downward ("更早的 N 步 · 点击展开").
// Pure functions so the grouping contract is unit-testable without a DOM.

import type { ChatNode } from '../contract/chat-nodes.ts'
import type { TurnLocation } from '@deepseek-ai/dsh-client-runtime/client'

/** Aggregate stats for one closed turn's process summary bar. */
export interface ProcessTurnStats {
  readonly tools: number
  readonly edits: number
  readonly searches: number
  readonly seconds: number | null
}

export type ProcessDisplayItem =
  | { readonly type: 'node'; readonly key: string }
  | { readonly type: 'summary'; readonly turn: number; readonly stats: ProcessTurnStats }
  | { readonly type: 'earlier-divider'; readonly turn: number; readonly hidden: number }

/** Tool names counted as edits in the summary stats. */
const EDIT_TOOLS: ReadonlySet<string> = new Set(['edit', 'write', 'multi_edit'])
/** Tool names counted as searches in the summary stats. */
const SEARCH_TOOLS: ReadonlySet<string> = new Set(['grep', 'glob', 'web_search'])

/**
 * Chat-node kinds treated as process-area rows: tool calls and context
 * injections both fold into the closed-turn summary bar and the open-turn
 * earlier-fold (user-approved: the collapsed bar is the single door into ALL
 * process content — reasoning rows hide via hideReasoning alongside).
 */
const PROCESS_KINDS: ReadonlySet<string> = new Set(['tool-call', 'context'])

function isProcessNode(node: ChatNode): boolean {
  return PROCESS_KINDS.has(node.kind)
}

function toolNameOf(node: ChatNode): string {
  if (node.kind !== 'tool-call') return ''
  const root = node.data.root
  return 'name' in root && typeof root.name === 'string' ? root.name : ''
}

/** Turn id a chat node belongs to, or null for session-scoped rows. */
function turnIdOf(node: ChatNode): number | null {
  if (node.location.kind === 'turn' || node.location.kind === 'step') return node.location.turn.turn
  return null
}

function turnLocationOf(node: ChatNode): TurnLocation | null {
  if (node.location.kind === 'turn' || node.location.kind === 'step') return node.location.turn
  return null
}

/**
 * Aggregate one turn's tool rows into summary stats. Duration comes from the
 * turn boundary events; null when the turn never closed cleanly.
 */
export function computeTurnStats(toolNodes: readonly ChatNode[], turn: TurnLocation | null): ProcessTurnStats {
  let edits = 0
  let searches = 0
  let calls = 0
  for (const node of toolNodes) {
    if (node.kind !== 'tool-call') continue
    calls += 1
    const name = toolNameOf(node)
    if (EDIT_TOOLS.has(name)) edits += 1
    if (SEARCH_TOOLS.has(name)) searches += 1
  }
  const start = turn?.start?.time
  const end = turn?.end?.time
  const seconds = typeof start === 'number' && typeof end === 'number' && end >= start
    ? Math.round((end - start) / 1000)
    : null
  return { tools: calls, edits, searches, seconds }
}

/**
 * Plan the chat flow's display items: the original node order with closed
 * turns' tool rows replaced by a summary bar, and open turns' older tool
 * rows folded behind a trailing divider.
 * @param order - chat node keys in display order.
 * @param nodes - the chat node map (kind + location per key).
 * @param expandedTurns - closed turns whose process is user-expanded (bar + rows below).
 * @param earlierOpen - open turns whose earlier-step fold is user-expanded.
 */
export function planProcessDisplay(
  order: readonly string[],
  nodes: ReadonlyMap<string, ChatNode>,
  expandedTurns: ReadonlySet<number>,
  earlierOpen: ReadonlySet<number>,
): ProcessDisplayItem[] {
  // First pass: per turn, the tool-node keys in display order plus the turn's
  // boundary (status and start/end for stats).
  const turnTools = new Map<number, string[]>()
  const turnBoundary = new Map<number, TurnLocation>()
  for (const key of order) {
    const node = nodes.get(key)
    if (node === undefined) continue
    const turnId = turnIdOf(node)
    if (turnId === null) continue
    const boundary = turnLocationOf(node)
    if (boundary !== null) turnBoundary.set(turnId, boundary)
    if (!isProcessNode(node)) continue
    const list = turnTools.get(turnId) ?? []
    list.push(key)
    turnTools.set(turnId, list)
  }

  const items: ProcessDisplayItem[] = []
  const emittedSummary = new Set<number>()
  const emittedDivider = new Set<number>()

  for (const key of order) {
    const node = nodes.get(key)
    if (node === undefined) continue
    const turnId = turnIdOf(node)
    if (turnId === null || !isProcessNode(node)) {
      items.push({ type: 'node', key })
      continue
    }

    const boundary = turnBoundary.get(turnId) ?? null
    const tools = turnTools.get(turnId) ?? []

    if (boundary !== null && boundary.status === 'closed') {
      // Closed turn: the summary bar takes the FIRST tool row's position;
      // every tool row renders only when the turn is expanded (below the bar).
      if (!emittedSummary.has(turnId)) {
        emittedSummary.add(turnId)
        items.push({ type: 'summary', turn: turnId, stats: computeTurnStats(tools.map(k => nodes.get(k)).filter((n): n is ChatNode => n !== undefined), boundary) })
      }
      if (expandedTurns.has(turnId)) items.push({ type: 'node', key })
      continue
    }

    // Open/unknown turn: only the latest 4 tool rows stay visible at their
    // natural positions. The older rows never render at their natural
    // position — when the fold opens they appear BELOW the divider, and the
    // divider always trails the LAST visible tool row of the turn.
    const visibleFrom = Math.max(0, tools.length - 4)
    const index = tools.indexOf(key)
    if (index < visibleFrom) continue
    items.push({ type: 'node', key })
    if (visibleFrom > 0 && index === tools.length - 1 && !emittedDivider.has(turnId)) {
      emittedDivider.add(turnId)
      items.push({ type: 'earlier-divider', turn: turnId, hidden: visibleFrom })
      if (earlierOpen.has(turnId)) {
        for (const hiddenKey of tools.slice(0, visibleFrom)) items.push({ type: 'node', key: hiddenKey })
      }
    }
  }

  return items
}
