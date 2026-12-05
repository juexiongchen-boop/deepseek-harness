/**
 * Model-facing todo-board tools (对话即入口). Four thin verbs over the host
 * `ctx.todoBoard` service so the operator can drive the SAME global board from
 * chat: read the board, record an item, tick one off, star one as today's focus.
 *
 * Deliberate non-goals: no harvest writing (the 积累句 must be the operator's
 * own words — the model never writes the ledger), no card rendering (the UI owns
 * that), no bulk rewrite (the board is append/edit oriented, unlike the
 * session-scoped `todo_write` planning list).
 *
 * @module @deepseek-ai/dsh-tool-todo-board
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
// Type-only: resolves ctx.todoBoard (service declaration + result vocabulary).
import type {} from '@deepseek-ai/dsh-todo-board'
import type { TodoCategory, TodoItem } from '@deepseek-ai/dsh-todo-board/types'

export const name = 'tool-todo-board'
export const inject = ['tools', 'todoBoard']

const CATEGORIES = ['work', 'idea', 'reflection'] as const

/** Today's local date key (mirrors the host's `focus_date`). */
function todayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Unwrap the board's result union or throw the error message. */
function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

/** Compact one item for model output (no timestamps, no internal flags). */
function view(item: TodoItem): { id: string; text: string; category: TodoCategory; done: boolean; focus: boolean } {
  return {
    id: item.id,
    text: item.text,
    category: item.category,
    done: item.done,
    focus: item.focusDate === todayKey(),
  }
}

/** Shared item schema of every tool's output. */
const ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable id; pass it to toggle/focus.' },
    text: { type: 'string', required: true },
    category: { type: 'string', required: true, enum: [...CATEGORIES] },
    done: { type: 'boolean', required: true },
    focus: { type: 'boolean', required: true, description: 'Starred as today\'s focus.' },
  },
} as const

/**
 * Register the four todo-board tools.
 * @param ctx - registrant context carrying the tool registry and the board service.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'todo_board_list',
    description:
      'Read the operator\'s global todo board (the same list the sidebar shows). Use it '
      + 'whenever they ask what is pending, what they focused on today, or want a status '
      + 'recap. Each item carries a category, a done flag and a today-focus flag.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          items: { type: 'array', required: true, items: ITEM_SCHEMA },
          focused: { type: 'integer', required: true, description: 'open items focused today' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.items.length === 0
          ? 'The board is empty.'
          : `Board: ${value.items.filter(i => !i.done).length} open, ${value.items.filter(i => i.done).length} done, ${value.focused} focused today.`,
      }],
    },
    async execute() {
      const { items } = unwrap(await ctx.todoBoard.list({}))
      const views = items.map(view)
      return { items: views, focused: views.filter(i => i.focus).length }
    },
    presentCall: () => ({ card: 'generic', title: 'Read todo board', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'todo_board_add',
    description:
      'Record one item on the operator\'s todo board (same board the sidebar shows). Use it '
      + 'when they dictate something to remember — a task, an idea, or a reflection. Keep the '
      + 'text as THEIR wording; pick the category that fits (work / idea / reflection).',
    parameters: {
      text: { type: 'string', required: true, description: 'The item, phrased the way the operator said it.' },
      category: {
        type: 'string',
        enum: [...CATEGORIES],
        description: 'work (default) / idea / reflection.',
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { item: { ...ITEM_SCHEMA, required: true } } },
      render: (_args, value) => [{ type: 'text', text: `Recorded: ${value.item.text}` }],
    },
    async execute(args) {
      const item = unwrap(await ctx.todoBoard.add(args.category !== undefined
        ? { text: args.text, category: args.category }
        : { text: args.text }))
      return { item: view(item.item) }
    },
    presentCall: args => ({ card: 'generic', title: 'Add todo', kind: 'other', rawInput: args }),
  }))

  ctx.tools.register(defineTool({
    name: 'todo_board_toggle',
    description:
      'Flip one board item between done and not done. Use it when the operator says they '
      + 'finished (or un-finished) something named on the board. Completion writes the day\'s '
      + 'ledger entry on the host — the record survives later cleanups.',
    parameters: {
      id: { type: 'string', required: true, description: 'Item id from todo_board_list.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { item: { ...ITEM_SCHEMA, required: true } } },
      render: (_args, value) => [{ type: 'text', text: `${value.item.text} → ${value.item.done ? 'done' : 'not done'}` }],
    },
    async execute(args) {
      const item = unwrap(await ctx.todoBoard.toggle({ id: args.id }))
      return { item: view(item.item) }
    },
    presentCall: args => ({ card: 'generic', title: 'Toggle todo', kind: 'other', rawInput: args }),
  }))

  ctx.tools.register(defineTool({
    name: 'todo_board_focus',
    description:
      'Star or unstar one board item as TODAY\'s focus (at most three open items per day). '
      + 'Use it when the operator says what today\'s priorities are. The host rejects a fourth '
      + 'item with an error — surface that instead of retrying.',
    parameters: {
      id: { type: 'string', required: true, description: 'Item id from todo_board_list.' },
      focused: { type: 'boolean', required: true, description: 'true = star, false = unstar.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          item: { ...ITEM_SCHEMA, required: true },
          focusCount: { type: 'integer', required: true, description: 'open items focused today after the change' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${value.item.text} → ${value.item.focus ? 'focused' : 'not focused'} (${value.focusCount}/3 today)`,
      }],
    },
    async execute(args) {
      const result = unwrap(await ctx.todoBoard.setFocus({ id: args.id, focused: args.focused }))
      return { item: view(result.item), focusCount: result.focusCount }
    },
    presentCall: args => ({ card: 'generic', title: 'Focus todo', kind: 'other', rawInput: args }),
  }))
}
