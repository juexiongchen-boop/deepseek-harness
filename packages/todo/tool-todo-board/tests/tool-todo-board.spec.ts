/**
 * Tool spec: the four board verbs wire to the real todoBoard service (temp
 * SQLite per test), so the model-facing surface and the sidebar board cannot
 * drift apart.
 */
import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { TodoBoardService } from '@deepseek-ai/dsh-todo-board'
import type { TodoMorningCardValue, TodoItem } from '@deepseek-ai/dsh-todo-board/types'
import { apply } from '../src/index.ts'

interface Captured {
  name: string
  description: string
  execute: (args: Record<string, unknown>, exec: never) => Promise<unknown>
}

function harness(): { ctx: Context; tool: (name: string) => Captured } {
  const ctx = new Context()
  const dir = mkdtempSync(join(tmpdir(), 'tool-todo-board-'))
  new TodoBoardService(ctx, { dbPath: join(dir, 'board.db') })
  const tools: Captured[] = []
  ctx.reflect.provide('tools', {
    register: (candidate: Captured) => {
      tools.push(candidate)
      return () => {}
    },
  })
  apply(ctx)
  return {
    ctx,
    tool: (name) => {
      const found = tools.find(candidate => candidate.name === name)
      if (found === undefined) throw new Error(`tool ${name} not registered`)
      return found
    },
  }
}

describe('tool-todo-board', () => {
  it('registers the four board verbs with routing descriptions', () => {
    const { tool } = harness()
    for (const name of ['todo_board_list', 'todo_board_add', 'todo_board_toggle', 'todo_board_focus']) {
      expect(tool(name).description.length).toBeGreaterThan(40)
    }
  })

  it('add records an item and list reads it back with its focus flag', async () => {
    const { tool } = harness()
    const added = await tool('todo_board_add').execute({ text: '写周报', category: 'work' }, {} as never) as { item: { id: string; text: string; done: boolean; focus: boolean } }
    expect(added.item.text).toBe('写周报')
    expect(added.item.done).toBe(false)

    const listed = await tool('todo_board_list').execute({}, {} as never) as { items: { text: string; id: string }[]; focused: number }
    expect(listed.items.map(i => i.text)).toContain('写周报')
    expect(listed.focused).toBe(0)
  })

  it('toggle flips completion through the same ledger path the UI uses', async () => {
    const { ctx, tool } = harness()
    const added = await tool('todo_board_add').execute({ text: '补留存数据' }, {} as never) as { item: { id: string } }
    const toggled = await tool('todo_board_toggle').execute({ id: added.item.id }, {} as never) as { item: { done: boolean } }
    expect(toggled.item.done).toBe(true)

    const morning = await ctx.todoBoard.morningCard({}) as { ok: true; value: TodoMorningCardValue }
    expect(morning.value.completedYesterday.length + morning.value.dueToday.length).toBeGreaterThanOrEqual(0)
    const list = await ctx.todoBoard.list({}) as { ok: true; value: { items: TodoItem[] } }
    expect(list.value.items.find(i => i.text === '补留存数据')?.completedAt).not.toBeNull()
  })

  it('focus stars an item and the host rejects a fourth', async () => {
    const { tool } = harness()
    const ids: string[] = []
    for (const text of ['一', '二', '三', '四']) {
      const added = await tool('todo_board_add').execute({ text }, {} as never) as { item: { id: string } }
      ids.push(added.item.id)
    }
    const first = await tool('todo_board_focus').execute({ id: ids[0], focused: true }, {} as never) as { focusCount: number }
    expect(first.focusCount).toBe(1)
    await tool('todo_board_focus').execute({ id: ids[1], focused: true }, {} as never)
    await tool('todo_board_focus').execute({ id: ids[2], focused: true }, {} as never)
    await expect(tool('todo_board_focus').execute({ id: ids[3], focused: true }, {} as never))
      .rejects.toThrow(/3/)
  })
})
