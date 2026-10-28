// Turn grouping (对话体验重构 P0, spec R1/R2/R9): fold the flat chat node
// stream into per-turn containers — question (user) / answer (document body)
// / process (folded section) / tail, plus breakpoint markers for resumed
// turns (路线 B turn/resume: an aborted turn-tail stays mid-group as the
// breakpoint record, later steps of the SAME turn number group into the same
// container, and the latest closed turn with a resumable ending is flagged).
// Pure functions so the contract is unit-testable without a DOM.

import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ConversationTimelineSnapshot, TurnLocation } from '@deepseek-ai/dsh-client-runtime/client'

/** One turn's render-ready node buckets, in display order per bucket. */
export interface TurnGroup {
  readonly turn: number
  /** Owning turn's own boundary; a pinned node cannot replace it with a later turn's. */
  readonly boundary: TurnLocation | null
  /** Boundary status from the event log; 'unknown' when the turn opened outside the loaded window. */
  readonly status: 'open' | 'closed' | 'unknown'
  /** Closing reason kind when closed (completed/aborted/error/interrupted/max-tokens/blocked); null while open. */
  readonly endKind: string | null
  /**
   * The latest turn in the window, closed with a resumable ending — the only
   * turn a 从断点续跑 entry may target (spec RB4: starting a fresh turn seals
   * every earlier interruption).
   */
  readonly resumable: boolean
  /** Latest `turn/resume` time when this turn was reopened at a breakpoint, else null. */
  readonly resumedAt: number | null
  /** Question-area keys: user prompts, steering bubbles, manual commands. */
  readonly userKeys: readonly string[]
  /** Answer-area keys: the turn's closing assistant-step(s), narration excluded. */
  readonly answerKeys: readonly string[]
  /** Process-section keys: tool calls, context injections, retries, compaction,
   * turn error/max-token markers, unknowns, and narration assistant-steps. */
  readonly processKeys: readonly string[]
  /** The latest turn-tail key when materialized. */
  readonly tailKey: string | null
  /** Mid-group turn-tail keys of a resumed turn — one breakpoint marker per interruption. */
  readonly breakpointKeys: readonly string[]
  /** Every member key in display order (fallback rendering and tests). */
  readonly memberKeys: readonly string[]
  /** Anchor seq of the group's first member — orders groups against loose rows and compaction markers. */
  readonly firstAnchorSeq: number
  /** Active seconds: boundary span, or only the post-breakpoint segment on a resumed turn; null while open. */
  readonly seconds: number | null
}

/** A node belonging to no turn (session-scoped or unresolved location). */
export interface LooseChatRow {
  readonly key: string
  /** Turn whose container this row precedes; null when it follows every turn group. */
  readonly beforeTurn: number | null
}

export interface ChatTurnGrouping {
  /** Turn groups in first-appearance order. */
  readonly turns: readonly TurnGroup[]
  /** Turn-less rows with their position relative to the groups. */
  readonly loose: readonly LooseChatRow[]
}

/** Turn-ending kinds after which the turn may be resumed (spec RB2/XB3). */
export const RESUMABLE_TURN_END_KINDS: ReadonlySet<string> = new Set([
  'aborted',
  'error',
  'interrupted',
  'max-tokens',
])

/** Kinds rendered in the question area (the turn header's summary source). */
const USER_KINDS: ReadonlySet<string> = new Set(['user', 'steering', 'command', 'manual-compaction'])

/** Turn id a chat node belongs to, or null for session-scoped/unresolved rows. */
function turnIdOf(node: ChatNode): number | null {
  if (node.location.kind === 'turn' || node.location.kind === 'step') return node.location.turn.turn
  return null
}

function turnLocationOf(node: ChatNode): TurnLocation | null {
  if (node.location.kind === 'turn' || node.location.kind === 'step') return node.location.turn
  return null
}

/** Closing reason kind of a closed turn, when its boundary end event is in the window. */
function endKindOf(turn: TurnLocation | null): string | null {
  // Fixtures may carry a bare boundary without event data; read it defensively.
  const reason = (turn?.end as { data?: { reason?: unknown } } | undefined)?.data?.reason
  if (reason === null || typeof reason !== 'object') return null
  const kind = (reason as { kind?: unknown }).kind
  return typeof kind === 'string' ? kind : null
}

/** An assistant-step's own settled-node seq (it carries finalNode only once settled). */
function finalSeqOf(node: ChatNode): number | undefined {
  if (node.kind !== 'assistant-step') return undefined
  const data = node.data as { finalNode?: { seq: number } }
  return data.finalNode?.seq
}

/** A turn-tail's closing content-step seq (last finalized content-bearing Assistant of the turn). */
function closingSeqOf(node: ChatNode): number | undefined {
  if (node.kind !== 'turn-tail') return undefined
  const data = node.data as { closing: { finalNode: { seq: number } } | null }
  return data.closing === null ? undefined : data.closing.finalNode.seq
}

interface TurnBucket {
  boundary: TurnLocation | null
  userKeys: string[]
  stepKeys: string[]
  processKeys: string[]
  tailKeys: string[]
  memberKeys: string[]
  firstAnchorSeq: number
}

/**
 * Fold the flat chat node stream into per-turn groups.
 * @param order - chat node keys in display order.
 * @param nodes - the chat node map (kind + location per key).
 * @param pinned - first-seen turn membership per key (ChatView keeps it across
 * renders): a node NEVER moves between turn containers once grouped, so its
 * seat keeps its DOM parent and never remounts (retry chains whose latest
 * attempt opens a new turn, running tools settling into session-scoped log
 * order). Locations are immutable in production, so pins only ever engage on
 * history-rewriting fixtures and the settle transition.
 * @param timeline - authoritative owning-turn boundaries; unlike node
 * locations, it cannot lose a closed turn when every member is session-scoped.
 */
export function groupChatTurns(
  order: readonly string[],
  nodes: ReadonlyMap<string, ChatNode>,
  pinned?: ReadonlyMap<string, number>,
  timeline?: ConversationTimelineSnapshot,
): ChatTurnGrouping {
  const buckets = new Map<number, TurnBucket>()
  const looseKeys: string[] = []
  const looseAnchor = new Map<string, number>()

  for (const key of order) {
    const node = nodes.get(key)
    if (node === undefined) continue
    // Pins win over the live location whenever present: ChatView only records
    // a pin for keys first seen WITH a turn, so a session-scoped sighting is
    // always re-evaluated (a node that gains its turn later still groups).
    const turnId = pinned?.get(key) ?? turnIdOf(node)
    if (turnId === null) {
      looseKeys.push(key)
      looseAnchor.set(key, node.anchorSeq)
      continue
    }
    let bucket = buckets.get(turnId)
    if (bucket === undefined) {
      bucket = {
        boundary: null, userKeys: [], stepKeys: [], processKeys: [], tailKeys: [],
        memberKeys: [], firstAnchorSeq: node.anchorSeq,
      }
      buckets.set(turnId, bucket)
    }
    const boundary = turnLocationOf(node)
    const timelineBoundary = timeline?.turns.get(turnId)
    if (timelineBoundary !== undefined) bucket.boundary = timelineBoundary
    else if (boundary !== null && boundary.turn === turnId) bucket.boundary = boundary
    bucket.memberKeys.push(key)

    if (node.kind === 'turn-tail') {
      bucket.tailKeys.push(key)
    } else if (USER_KINDS.has(node.kind)) {
      bucket.userKeys.push(key)
    } else if (node.kind === 'assistant-step') {
      bucket.stepKeys.push(key)
    } else {
      // PROCESS_KINDS and any future kind: the process section is the safe
      // default — content stays reachable instead of dropping out of the flow.
      bucket.processKeys.push(key)
    }
  }

  // First pass: answer/narration split per turn — the closing content step
  // named by the LATEST turn-tail wins; without one, the provisionally last
  // assistant-step is the answer (same contract as process-display's
  // narration rule, so the two plannings never disagree).
  const groups: TurnGroup[] = []
  for (const [turnId, bucket] of buckets) {
    const latestTailKey = bucket.tailKeys[bucket.tailKeys.length - 1] ?? null
    const closingSeq = latestTailKey === null ? undefined : closingSeqOf(nodes.get(latestTailKey) as ChatNode)
    let answerKey: string | null = null
    const lastStepKey = bucket.stepKeys[bucket.stepKeys.length - 1]
    if (lastStepKey !== undefined) {
      answerKey = closingSeq !== undefined
        ? bucket.stepKeys.find(key => finalSeqOf(nodes.get(key) as ChatNode) === closingSeq)
          ?? lastStepKey
        : lastStepKey
    }
    const answerKeys: string[] = []
    for (const key of bucket.stepKeys) {
      if (key === answerKey) answerKeys.push(key)
      else bucket.processKeys.push(key)
    }
    // Process rows keep display order: member order filtered to the bucket.
    const processSet = new Set(bucket.processKeys)
    const processKeys = bucket.memberKeys.filter(key => processSet.has(key))

    const boundary = bucket.boundary
    const startTime = boundary?.start?.time
    const endTime = boundary?.end?.time
    // Breakpoint continuation: the turn was reopened by `turn/resume`, so the
    // elapsed figure counts only the post-breakpoint segment — the wait between
    // the interruption and the resume is not turn work.
    const lastTailKey = bucket.tailKeys[bucket.tailKeys.length - 1]
    const resumedAt = lastTailKey === undefined
      ? undefined
      : (nodes.get(lastTailKey)?.data as { resumedAt?: number } | undefined)?.resumedAt
    const segmentStart = startTime === undefined
      ? undefined
      : resumedAt === undefined ? startTime : Math.max(startTime, resumedAt)
    groups.push({
      turn: turnId,
      boundary,
      status: boundary?.status ?? 'unknown',
      endKind: endKindOf(boundary),
      resumable: false,
      resumedAt: resumedAt ?? null,
      userKeys: bucket.userKeys,
      answerKeys,
      processKeys,
      tailKey: latestTailKey,
      breakpointKeys: bucket.tailKeys.slice(0, -1),
      memberKeys: bucket.memberKeys,
      firstAnchorSeq: bucket.firstAnchorSeq,
      seconds: boundary?.status === 'closed' && segmentStart !== undefined && endTime !== undefined
        ? Math.max(0, Math.round((endTime - segmentStart) / 1000))
        : null,
    })
  }

  // Resume eligibility: only the LAST group, closed with a resumable ending.
  const last = groups[groups.length - 1]
  if (last !== undefined && last.status === 'closed' && last.endKind !== null && RESUMABLE_TURN_END_KINDS.has(last.endKind)) {
    groups[groups.length - 1] = { ...last, resumable: true }
  }

  // Loose rows anchor before the first turn whose opening member sits past them.
  const firstAnchorByTurn = new Map<number, number>()
  for (const [turnId, bucket] of buckets) firstAnchorByTurn.set(turnId, bucket.firstAnchorSeq)
  const loose: LooseChatRow[] = looseKeys.map((key) => {
    const anchor = looseAnchor.get(key) ?? 0
    let beforeTurn: number | null = null
    for (const group of groups) {
      const first = firstAnchorByTurn.get(group.turn) ?? Number.POSITIVE_INFINITY
      if (anchor < first) { beforeTurn = group.turn; break }
    }
    return { key, beforeTurn }
  })

  return { turns: groups, loose }
}
