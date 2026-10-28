// Turn-level process display planning (RichBlocks process area, v2):
// - CLOSED turn: its tool rows collapse into one summary bar ("工作过程 ·
//   全部完成 · N 次工具调用 · M 次编辑 · K 次搜索 · 用时 Xs"); expanding the
//   bar reveals the rows BELOW it (downward growth, bar stays on top).
// - OPEN (running) turn: the SAME single-door rule — one live progress card
//   ("工作过程 · 进行中 · counters · 当前一步") replaces every process row
//   from the start; the raw row list never streams into the flow unless the
//   reader explicitly expands the card (user 拍板 2026-10-18: the process
//   area is a status indicator, not a reading pane — no 流水账).
// Pure functions so the grouping contract is unit-testable without a DOM.

import type { ChatNode } from '../contract/chat-nodes.ts'
import type { TurnLocation } from '@deepseek-ai/dsh-client-runtime/client'

/** Aggregate stats for one turn's process bar (closed or live). */
export interface ProcessTurnStats {
  readonly tools: number
  readonly edits: number
  readonly searches: number
  readonly seconds: number | null
}

/** Owning TurnGroup facts that pinned nodes must not replace with their latest location. */
export interface ProcessTurnOwner {
  readonly turn: number
  readonly boundary: TurnLocation | null
  readonly answerKeys: readonly string[]
}

/** The latest process activity an open turn's live card reports. */
export type ProcessLiveCurrent =
  | { readonly kind: 'tool'; readonly name: string; readonly running: boolean }
  | { readonly kind: 'context' }
  | { readonly kind: 'assistant'; readonly running: boolean }
  | { readonly kind: 'waiting' }

export type ProcessDisplayItem =
  | { readonly type: 'node'; readonly key: string }
  | { readonly type: 'summary'; readonly turn: number; readonly stats: ProcessTurnStats }
  | {
    readonly type: 'live'
    readonly turn: number
    readonly stats: ProcessTurnStats
    readonly current: ProcessLiveCurrent
    /** Logged turn/start time (epoch ms) for the ticking clock; null when outside the window. */
    readonly turnStart: number | null
  }

/** Tool names counted as edits in the summary stats. */
const EDIT_TOOLS: ReadonlySet<string> = new Set(['edit', 'write', 'multi_edit'])
/** Tool names counted as searches in the summary stats. */
const SEARCH_TOOLS: ReadonlySet<string> = new Set(['grep', 'glob', 'web_search'])

/**
 * Chat-node kinds treated as process-area rows: tool calls and context
 * injections both fold into the closed-turn summary bar and the open-turn
 * live card (user-approved: the bar/card is the single door into ALL process
 * content — reasoning rows hide via hideReasoning alongside).
 */
const PROCESS_KINDS: ReadonlySet<string> = new Set(['tool-call', 'context'])

function isProcessNode(node: ChatNode): boolean {
  return PROCESS_KINDS.has(node.kind)
}

function toolNameOf(node: ChatNode): string {
  if (node.kind !== 'tool-call') return ''
  const root = node.data.root
  if ('name' in root && typeof root.name === 'string') return root.name
  if ('call' in root && typeof root.call?.name === 'string') return root.call.name
  return ''
}

/** A tool-call node is running while its root has not settled into a result. */
function toolRunningOf(node: ChatNode): boolean {
  if (node.kind !== 'tool-call') return false
  return !('kind' in node.data.root)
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
 * turn boundary events; null when the turn never closed cleanly (an open
 * turn's live card ticks its own clock instead).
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
 * Turns that have at least one process-area row, i.e. the turns the process
 * display manages (their reasoning rows may hide behind the bar/card). A
 * tool-free chat turn is NOT managed: its reasoning rows stay visible
 * because there is no bar/card door to reveal them through.
 */
export function managedProcessTurns(
  order: readonly string[],
  nodes: ReadonlyMap<string, ChatNode>,
): ReadonlySet<number> {
  const managed = new Set<number>()
  for (const key of order) {
    const node = nodes.get(key)
    if (node === undefined || !isProcessNode(node)) continue
    const turnId = turnIdOf(node)
    if (turnId !== null) managed.add(turnId)
  }
  return managed
}

/** The latest process activity of one turn, for the live card's current-step line. */
function liveCurrentOf(
  processKeys: readonly string[],
  nodes: ReadonlyMap<string, ChatNode>,
  owner: ProcessTurnOwner | null,
): ProcessLiveCurrent {
  // A running tool is the current activity even when a previous assistant
  // step is still provisionally occupying the answer bucket.
  for (let index = processKeys.length - 1; index >= 0; index -= 1) {
    const candidate = nodes.get(processKeys[index] as string)
    if (candidate?.kind === 'tool-call' && toolRunningOf(candidate)) {
      return { kind: 'tool', name: toolNameOf(candidate), running: true }
    }
  }
  // Once the provisional/final answer starts streaming, its current state
  // supersedes the last settled tool or context row.
  const answerKey = owner?.answerKeys[owner.answerKeys.length - 1]
  const answer = answerKey === undefined ? undefined : nodes.get(answerKey)
  if (answer?.kind === 'assistant-step') {
    const data = answer.data as { status?: string }
    if (data.status === 'running') return { kind: 'assistant', running: true }
  }
  const lastKey = processKeys[processKeys.length - 1]
  const last = lastKey === undefined ? undefined : nodes.get(lastKey)
  if (last === undefined) return { kind: 'waiting' }
  if (last.kind === 'assistant-step') {
    const data = last.data as { status?: string }
    return { kind: 'assistant', running: data.status === 'running' }
  }
  if (last.kind === 'context') return { kind: 'context' }
  if (last.kind !== 'tool-call') return { kind: 'waiting' }
  return { kind: 'tool', name: toolNameOf(last), running: toolRunningOf(last) }
}

/** An assistant-step's own settled-node seq (it carries finalNode only once settled). */
function finalSeqOf(node: ChatNode): number | undefined {
  if (node.kind !== 'assistant-step') return undefined
  const data = node.data as { finalNode?: { seq: number } }
  return data.finalNode?.seq
}

/** A turn-tail's closing content-step seq (last finalized content-bearing Assistant of the turn). */
function closingSeqOf(node: ChatNode): { turn: number; seq: number } | undefined {
  if (node.kind !== 'turn-tail') return undefined
  const data = node.data as { turn: number; closing: { finalNode: { seq: number } } | null }
  return data.closing === null ? undefined : { turn: data.turn, seq: data.closing.finalNode.seq }
}

/**
 * Assistant-step keys whose text is mid-turn narration, not the turn's
 * answer (user 拍板 2026-10-18: 中间过程性结论并入过程卡). Per turn, the
 * answer step is the closing content step named by the turn-tail when that
 * is materialized; otherwise the provisionally LAST assistant-step (an open
 * turn cannot know its answer yet, so the latest step's text stays visible
 * until a later step proves it was narration). Every other assistant-step of
 * the turn is narration. Single-step turns narrate nothing.
 */
export function processNarrationKeys(
  order: readonly string[],
  nodes: ReadonlyMap<string, ChatNode>,
): ReadonlySet<string> {
  const stepsByTurn = new Map<number, string[]>()
  const closingSeqByTurn = new Map<number, number>()
  for (const key of order) {
    const node = nodes.get(key)
    if (node === undefined) continue
    if (node.kind === 'assistant-step') {
      const turnId = turnIdOf(node)
      if (turnId === null) continue
      const list = stepsByTurn.get(turnId) ?? []
      list.push(key)
      stepsByTurn.set(turnId, list)
      continue
    }
    const closing = closingSeqOf(node)
    if (closing !== undefined) closingSeqByTurn.set(closing.turn, closing.seq)
  }
  const narration = new Set<string>()
  for (const [turnId, keys] of stepsByTurn) {
    if (keys.length < 2) continue
    const closingSeq = closingSeqByTurn.get(turnId)
    const answerKey = closingSeq !== undefined
      ? keys.find(key => finalSeqOf(nodes.get(key) as ChatNode) === closingSeq) ?? keys[keys.length - 1]
      : keys[keys.length - 1]
    for (const key of keys) {
      if (key !== answerKey) narration.add(key)
    }
  }
  return narration
}

/**
 * Plan the chat flow's display items: the original node order with closed
 * turns' process rows replaced by a summary bar, and open turns' process rows
 * replaced by one live progress card. Rows of either render only when the
 * reader expanded the turn (below the bar/card).
 * @param order - chat node keys in display order.
 * @param nodes - the chat node map (kind + location per key).
 * @param expandedTurns - turns whose process is user-expanded (bar/card + rows below).
 * @param allTurnNodesAreProcess - true when order is already a TurnGroup's
 * processKeys bucket; narration, retries and future process kinds then share
 * the same card door instead of leaking above it.
 * @param owner - owning TurnGroup facts; keeps pinned nodes on their own
 * boundary and lets a streaming answer become the live current step.
 */
export function planProcessDisplay(
  order: readonly string[],
  nodes: ReadonlyMap<string, ChatNode>,
  expandedTurns: ReadonlySet<number>,
  allTurnNodesAreProcess = false,
  owner: ProcessTurnOwner | null = null,
): ProcessDisplayItem[] {
  // First pass: per turn, the process-node keys in display order plus the
  // turn's boundary (status and start/end for stats).
  const turnTools = new Map<number, string[]>()
  const turnBoundary = new Map<number, TurnLocation>()
  for (const key of order) {
    const node = nodes.get(key)
    if (node === undefined) continue
    const turnId = owner?.turn ?? turnIdOf(node)
    if (turnId === null) continue
    const boundary = owner === null ? turnLocationOf(node) : owner.boundary
    if (boundary !== null) turnBoundary.set(turnId, boundary)
    if (!isProcessNode(node) && !allTurnNodesAreProcess) continue
    const list = turnTools.get(turnId) ?? []
    list.push(key)
    turnTools.set(turnId, list)
  }

  const items: ProcessDisplayItem[] = []
  const emittedBar = new Set<number>()

  for (const key of order) {
    const node = nodes.get(key)
    if (node === undefined) continue
    const turnId = owner?.turn ?? turnIdOf(node)
    if (turnId === null || (!isProcessNode(node) && !allTurnNodesAreProcess)) {
      items.push({ type: 'node', key })
      continue
    }

    const boundary = turnBoundary.get(turnId) ?? null
    const tools = turnTools.get(turnId) ?? []

    if (!emittedBar.has(turnId)) {
      emittedBar.add(turnId)
      const toolNodes = tools.map(k => nodes.get(k)).filter((n): n is ChatNode => n !== undefined)
      const stats = computeTurnStats(toolNodes, boundary)
      if (boundary !== null && boundary.status === 'closed') {
        // Closed turn: the summary bar takes the FIRST process row's position.
        items.push({ type: 'summary', turn: turnId, stats })
      } else {
        // Open/unknown turn: one live card, same single-door position.
        items.push({
          type: 'live',
          turn: turnId,
          stats,
          current: liveCurrentOf(tools, nodes, owner),
          turnStart: boundary?.start?.time ?? null,
        })
      }
    }
    // Every process row (closed or open) renders only when the reader
    // expanded the turn — below the bar/card, never at its natural position.
    if (expandedTurns.has(turnId)) items.push({ type: 'node', key })
  }

  return items
}
