import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as reviewHost from '@deepseek-ai/dsh-review-host'

/** Minimal llm stub: the reviewer never streams when no sessions exist. */
function stubLlm(): object {
  return {
    stream: vi.fn(async function* () { yield { kind: 'finish' } }),
  }
}

describe('dsh-review-host plugin', () => {
  it('declares stable plugin metadata', () => {
    expect(reviewHost.name).toBe('review-host')
    expect(reviewHost.inject).toEqual(['llm'])
  })

  it('applies and disposes cleanly in scheduled mode', async () => {
    const ctx = new Context()
    ctx.provide('llm', stubLlm())
    ctx.provide('appExit', () => {})
    const fiber = await ctx.plugin(reviewHost, {
      dshHome: mkdtempSync(join(tmpdir(), 'review-host-')),
      intervalMinutes: 5,
    })
    await fiber.dispose()
  })

  it('requests app exit after one pass in one-shot mode', async () => {
    let exited = -1
    const dshHome = mkdtempSync(join(tmpdir(), 'review-host-once-'))
    const ctx = new Context()
    ctx.provide('llm', stubLlm())
    ctx.provide('appExit', (code: number) => { exited = code })
    await ctx.plugin(reviewHost, {
      dshHome,
      startupDelayMs: 100,
      once: true,
    })
    await vi.waitFor(() => { expect(exited).toBe(0) })
    // The pass leaves durable evidence beside its bookmark file: the console a
    // background leg was started from cannot be read after a restart.
    const log = readFileSync(join(dshHome, 'review.log'), 'utf8')
    expect(log).toContain('review pass started')
    expect(log).toContain('review pass inspected 0')
  })

  it('rejects invalid tunables', async () => {
    const ctx = new Context()
    ctx.provide('llm', stubLlm())
    ctx.provide('appExit', () => {})
    await expect(ctx.plugin(reviewHost, { intervalMinutes: 1 })).rejects.toThrow('intervalMinutes')
    await expect(ctx.plugin(reviewHost, { startupDelayMs: 10 })).rejects.toThrow('startupDelayMs')
  })
})
