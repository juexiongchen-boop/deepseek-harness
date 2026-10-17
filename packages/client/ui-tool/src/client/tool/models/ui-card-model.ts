/**
 * Semantic result cards for tool calls (RichBlocks P1-2):
 * - Curated: a per-tool mapper turns a settled result's rendered text into a
 *   ```ui whitelist payload — the same JSON shape the model authors in a ui
 *   fence — so high-frequency built-in tools render purpose-built cards
 *   instead of raw output. The render path is UiBlock itself: one whitelist,
 *   one error boundary, one token-driven skin story.
 * - Generic fallback: any settled result whose flattened output text IS a
 *   JSON object/array renders as a JsonTree instead of raw text (covers goal
 *   tools, MCP tools, and every other JSON-emitting call without a mapper).
 *
 * The client never sees a tool's structured output value (ToolResultNode
 * carries rendered content blocks only), so both layers work from the
 * rendered text. Pure functions, unit-testable without a DOM.
 */

import type { ToolCallBlock } from '@deepseek-ai/dsh-client-runtime/client'
import { resultText } from './tool-call-model.ts'

/** Curated semantic card: a ```ui payload synthesized from the tool output. */
export interface UiCardModel {
  /** The whitelist payload JSON (array of { component, props } entries). */
  readonly code: string
}

/**
 * Largest output text the generic JSON fallback will parse (characters).
 * Bigger payloads stay raw text: parsing and rendering a multi-hundred-KB
 * tree would cost more than the readability it buys.
 */
export const OUTPUT_JSON_MAX_CHARS = 200_000

/** The settled result's flattened text; null while running or when empty. */
function settledText(block: ToolCallBlock): string | null {
  if (!('kind' in block)) return null
  const text = resultText(block)
  return text === '' ? null : text
}

/** Parse text as a JSON object (not array, not primitive); null on any failure. */
function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
    return null
  } catch {
    return null
  }
}

function asStringField(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  return typeof value === 'string' ? value : ''
}

function asNumberField(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

// ---- goal tools (get_goal / create_goal / update_goal) ----
// Rendered output: JSON.stringify({ goal: {...} | null, activation? }).

function goalUiCard(text: string): UiCardModel | null {
  const value = parseJsonObject(text)
  if (value === null || !('goal' in value)) return null
  const { goal } = value
  if (goal === null) {
    return {
      code: JSON.stringify([
        { component: 'Verdict', props: { title: '当前没有进行中的目标' } },
      ]),
    }
  }
  if (typeof goal !== 'object') return null
  const record = goal as Record<string, unknown>
  const objective = asStringField(record, 'objective')
  const phase = asStringField(record, 'phase')
  const revision = asNumberField(record, 'revision')
  const rounds = asNumberField(record, 'roundsStarted')
  const capRaw = asNumberField(record, 'maxGoalRounds')
  const cap = capRaw > 0 ? capRaw : null
  const blocked = typeof record.blockedReason === 'object' && record.blockedReason !== null
    ? record.blockedReason as Record<string, unknown>
    : null
  const entries: unknown[] = [
    {
      component: 'Verdict',
      props: {
        ...(blocked !== null || phase === 'blocked' ? { tone: 'red' } : {}),
        title: objective === '' ? '当前目标' : objective,
        meta: `${phase === '' ? '未知阶段' : phase} · 修订 ${String(revision)}`,
      },
    },
    {
      component: 'StatRow',
      props: {
        items: [
          { label: '已完成轮次', value: rounds },
          { label: '轮次上限', value: cap === null ? '不限' : cap },
        ],
      },
    },
  ]
  if (cap !== null) {
    entries.push({
      component: 'Progress',
      props: { items: [{ label: '轮次预算', value: Math.min(100, Math.round((rounds / cap) * 100)) }] },
    })
  }
  if (blocked !== null) {
    entries.push({
      component: 'Alert',
      props: { tone: 'red', title: '目标被阻塞', desc: asStringField(blocked, 'message') },
    })
  }
  return { code: JSON.stringify(entries) }
}

/** Per-tool curated mappers; a tool absent here falls through to the generic JSON fallback. */
const UI_CARD_MAPPERS: ReadonlyMap<string, (text: string) => UiCardModel | null> = new Map([
  ['get_goal', goalUiCard],
  ['create_goal', goalUiCard],
  ['update_goal', goalUiCard],
])

/**
 * Derive the curated semantic card for a settled call, when the tool has a
 * registered mapper and its output parses into the expected shape.
 * @param toolName - wire tool name.
 * @param block - RunningToolCall or ToolResultNode off the snapshot caches.
 * @returns the ui payload, or null (running, unmapped tool, or unexpected output).
 */
export function uiCardModel(toolName: string, block: ToolCallBlock): UiCardModel | null {
  const mapper = UI_CARD_MAPPERS.get(toolName)
  if (mapper === undefined) return null
  const text = settledText(block)
  if (text === null) return null
  return mapper(text)
}

/**
 * Generic JSON fallback: a settled output whose whole text is a JSON object
 * or array renders as a JsonTree instead of raw text. Primitives ("123",
 * "true") and oversized payloads stay raw.
 * @param output - the row model's flattened result text.
 * @returns the parsed data for JsonTree, or null.
 */
export function outputJsonModel(output: string | null): Record<string, unknown> | unknown[] | null {
  if (output === null || output.length > OUTPUT_JSON_MAX_CHARS) return null
  const trimmed = output.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  try {
    const value: unknown = JSON.parse(trimmed)
    if (typeof value === 'object' && value !== null) return value as Record<string, unknown> | unknown[]
    return null
  } catch {
    return null
  }
}
