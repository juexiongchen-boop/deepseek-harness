/**
 * Assembly smoke for the idea-incubator host plugin: cordis apply with the
 * declared `tools` injection resolved, Config schema validation (defaults
 * filled, invalid tunables rejected), timer arm/disarm on apply/dispose, and
 * one requested pass's graceful degradation when no model route or agent
 * registry exists on the host.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as ideaIncubator from '@deepseek-ai/dsh-idea-incubator'
import { openBoard } from '../src/store.ts'

/** Minimal root tool registry double: records registrations, nothing more. */
function stubTools(): { register: ReturnType<typeof vi.fn> } {
  return { register: vi.fn() }
}

describe('dsh-idea-incubator assembly smoke', () => {
  const dirs: string[] = []
  const contexts: Context[] = []

  afterEach(async () => {
    vi.restoreAllMocks()
    for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'incubator-apply-'))
    dirs.push(dir)
    return dir
  }

  function newContext(): Context {
    const ctx = new Context()
    contexts.push(ctx)
    return ctx
  }

  it('declares stable plugin metadata and the tools injection', () => {
    expect(ideaIncubator.name).toBe('idea-incubator')
    expect(ideaIncubator.inject).toEqual(['tools'])
  })

  it('validates Config with defaults filled and rejects out-of-range tunables', async () => {
    const resolved = ideaIncubator.Config({})
    expect(resolved).toEqual({
      enabled: true,
      intervalMinutes: 720,
      startupDelayMs: 30000,
      staleIncubatingMinutes: 120,
      sessionId: 'idea-incubator',
      dbPath: '',
      cwd: '',
      provider: '',
      model: '',
    })
    // cordis applies the schema on ctx.plugin; out-of-range values fail the fiber.
    const ctx = newContext()
    ctx.provide('tools', stubTools())
    await expect(ctx.plugin(ideaIncubator, { intervalMinutes: 1 })).rejects.toThrow()
    await expect(ctx.plugin(ideaIncubator, { startupDelayMs: 10 })).rejects.toThrow()
  })

  it('applies without throwing, registers both model tools, arms and clears the timers', async () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval')
    const ctx = newContext()
    const tools = stubTools()
    ctx.provide('tools', tools)
    const dbPath = join(tempDir(), 'todo-board.db')
    const fiber = await ctx.plugin(ideaIncubator, {
      dbPath,
      // Distinctive delays so the armed timers are identifiable among any
      // timers the host setup schedules.
      startupDelayMs: 432100,
      intervalMinutes: 6,
    })
    expect(fiber).toBeDefined()

    const registeredNames = tools.register.mock.calls.map(([tool]) => (tool as { name: string }).name)
    expect(registeredNames).toEqual(['incubator_pick', 'incubator_submit_proposal'])

    const startupCall = setTimeoutSpy.mock.calls.find(([, delay]) => delay === 432100)
    const intervalCall = setIntervalSpy.mock.calls.find(([, delay]) => delay === 6 * 60_000)
    expect(startupCall, 'startup catch-up timer armed').toBeDefined()
    expect(intervalCall, 'interval timer armed').toBeDefined()
    const startupHandle = setTimeoutSpy.mock.results.at(setTimeoutSpy.mock.calls.indexOf(startupCall!))?.value
    const intervalHandle = setIntervalSpy.mock.results.at(setIntervalSpy.mock.calls.indexOf(intervalCall!))?.value

    // The request listener is wired: a pass runs (opening the board) even
    // when nothing is pickable, without throwing.
    ctx.emit('idea-incubator/requested', { todoId: 'nonexistent' })
    await vi.waitFor(() => { expect(existsSync(dbPath)).toBe(true) })

    await fiber.dispose()
    expect(clearTimeoutSpy.mock.calls.some(([handle]) => handle === startupHandle)).toBe(true)
    expect(clearIntervalSpy.mock.calls.some(([handle]) => handle === intervalHandle)).toBe(true)
  })

  it('registers the tools but arms no timer when disabled', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    const ctx = newContext()
    const tools = stubTools()
    ctx.provide('tools', tools)
    const fiber = await ctx.plugin(ideaIncubator, {
      enabled: false,
      dbPath: join(tempDir(), 'todo-board.db'),
      intervalMinutes: 7,
    })
    expect(tools.register).toHaveBeenCalledTimes(2)
    expect(setIntervalSpy.mock.calls.some(([, delay]) => delay === 7 * 60_000)).toBe(false)
    await fiber.dispose()
  })

  it('releases the claim when the host has no model route or agent registry', async () => {
    const ctx = newContext()
    ctx.provide('tools', stubTools())
    const dbPath = join(tempDir(), 'todo-board.db')
    const seed = openBoard(dbPath)
    seed.prepare('INSERT INTO todos (id, text, done, created_at) VALUES (?, ?, 0, ?)').run('idea-1', '做一个关卡编辑器', Date.now())
    seed.prepare("INSERT INTO thoughts (id, todo_id, text, source, created_at) VALUES ('th-1', 'idea-1', '支持撤销重做', 'user', ?)").run(Date.now())
    seed.close()

    const fiber = await ctx.plugin(ideaIncubator, { dbPath, startupDelayMs: 432100 })
    // No agentDefaultModel/agents provided: the pass must claim, notice the
    // missing route, and hand the idea back to the pool rather than wedge it.
    ctx.emit('idea-incubator/requested', { todoId: 'idea-1' })
    await vi.waitFor(() => {
      const db = openBoard(dbPath)
      try {
        const row = db.prepare('SELECT incubation_status AS s FROM todos WHERE id = ?').get('idea-1') as { s: string } | undefined
        expect(row?.s).toBe('pending')
      } finally {
        db.close()
      }
    })
    await fiber.dispose()
  })
})
