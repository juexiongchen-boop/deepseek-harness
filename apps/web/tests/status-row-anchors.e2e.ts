// Browser regression: expanding a long process detail must not let the 1px
// screen-reader status labels extend the outer chat scroll height. The seed is
// a closed turn with many failed tool calls; failed ToolRows keep those labels
// in the DOM even after the turn settles, so the bug is deterministic without a
// live model stream.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  CallId,
  createAssistantMessage,
  createToolResultMessage,
  createUserMessage,
} from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@deepseek-ai/dsh-session'
// Carries the session/title event declaration into this fixture builder.
import type {} from '@deepseek-ai/dsh-session-title'
import {
  launchWebScaffold,
  seedSession,
  watchConsole,
  type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const SEED_ID = 'status-row-anchors-web-e2e'
const TITLE = 'STATUS_ROW_ANCHORS long process detail'
const CALL_COUNT = 36

function text(value: string): { type: 'text'; text: string }[] {
  return [{ type: 'text', text: value }]
}

/** One closed turn whose process detail is much taller than its 180px window. */
function buildSeed(): string {
  const session = Session.create(SessionId('status-row-anchors-template'))
  session.append('turn/start', { turn: 1 })
  const user = session.append('user/message', createUserMessage({
    content: text('Run forty diagnostics and then summarize them.'),
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  session.append('session/title', {
    title: TITLE,
    messageSeqs: [user.seq],
    source: { kind: 'fallback' },
  })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('request/header', {
    header: {
      config: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
      system: 'Synthetic status-row containment fixture.',
    },
    reason: 'initial',
  })

  const calls = Array.from({ length: CALL_COUNT }, (_, index) => {
    const callId = CallId(`status-row-anchor-${String(index + 1).padStart(2, '0')}`)
    const marker = `STATUS_ROW_ANCHOR_CALL_${String(index + 1).padStart(2, '0')}`
    return {
      callId,
      marker,
      args: JSON.stringify({ command: `printf '${marker}\\n'`, description: marker }),
    }
  })

  session.append('assistant/message', {
    turn: 1,
    step: 1,
    message: createAssistantMessage({
      content: [
        { type: 'reasoning', text: 'Inspecting every failed diagnostic before the final summary.' },
        ...calls.map(call => ({
          type: 'tool-call' as const,
          id: call.callId,
          name: 'bash',
          arguments: call.args,
        })),
      ],
      source: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
    }),
    usage: { inputTokens: 2_000, outputTokens: 480, reasoningTokens: 40 },
  }, { surfaceOp: 'append' })

  for (const call of calls) {
    const source = session.append('tool/call', {
      turn: 1,
      step: 1,
      callId: call.callId,
      name: 'bash',
      arguments: call.args,
    })
    session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId: call.callId,
        content: text(`${call.marker} failed while inspecting the scroll geometry.`),
        isError: true,
      }),
    }, { surfaceOp: 'append', sourceEventSeqs: [source.seq] })
  }
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

  return [
    JSON.stringify({
      type: 'session',
      version: SESSION_FORMAT_VERSION,
      id: '{{sessionId}}',
      createdAt: Date.now() - 60_000,
      cwd: '{{cwd}}',
      delegationDepth: 0,
    }),
    ...session.events.map(event => JSON.stringify(event)),
    '',
  ].join('\n')
}

interface Geometry {
  readonly viewAreaHeight: number
  readonly viewAreaScrollHeight: number
  readonly outerScrollHeight: number
  readonly composerHeight: number
  readonly viewportHeight: number
  readonly viewportScrollHeight: number
  readonly hiddenStatusText: string
  readonly hiddenStatusParentPosition: string
}

describe.skipIf(process.env.DSH_SNAPSHOT === 'record')('web e2e: status-row containment', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let scratch: string

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'dsh-status-row-anchors-'))
    scaffold = await launchWebScaffold({})
    await seedSession(scaffold, buildSeed(), SEED_ID)
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.baseUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })

    const groupRow = page.locator('[role="treeitem"]').first()
    await groupRow.waitFor({ timeout: 15_000 })
    await groupRow.click()
    const sessionRow = page.locator('[role="treeitem"]').nth(1)
    await sessionRow.waitFor({ timeout: 10_000 })
    await sessionRow.click()
    await page.locator('[data-process-card]').waitFor({ timeout: 15_000 })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    await rm(scratch, { recursive: true, force: true })
  })

  function geometry(): Promise<Geometry> {
    return page.evaluate(() => {
      const scroller = document.querySelector<HTMLElement>('[data-conversation-scroll]')
      const viewArea = document.querySelector<HTMLElement>('[data-slot="conversation.session"] [class*="viewArea"]')
      const composer = document.querySelector<HTMLElement>('[data-composer-seat]')
      const viewport = document.querySelector<HTMLElement>('[data-process-detail-viewport]')
      const hidden = document.querySelector<HTMLElement>('[data-process-detail-viewport] [class*="visuallyHidden"]')
      if (scroller === null || viewArea === null || composer === null || viewport === null || hidden === null) {
        throw new Error('status-row geometry targets are missing')
      }
      const parent = hidden.parentElement
      return {
        viewAreaHeight: viewArea.getBoundingClientRect().height,
        viewAreaScrollHeight: viewArea.scrollHeight,
        outerScrollHeight: scroller.scrollHeight,
        composerHeight: composer.getBoundingClientRect().height,
        viewportHeight: viewport.clientHeight,
        viewportScrollHeight: viewport.scrollHeight,
        hiddenStatusText: (hidden.textContent ?? '').trim(),
        hiddenStatusParentPosition: parent === null ? '' : getComputedStyle(parent).position,
      }
    })
  }

  /** Outer geometry only: a collapsed card has no detail viewport or hidden row. */
  function outerGeometry(): Promise<Pick<Geometry, 'viewAreaHeight' | 'viewAreaScrollHeight' | 'outerScrollHeight' | 'composerHeight'>> {
    return page.evaluate(() => {
      const scroller = document.querySelector<HTMLElement>('[data-conversation-scroll]')
      const viewArea = document.querySelector<HTMLElement>('[data-slot="conversation.session"] [class*="viewArea"]')
      const composer = document.querySelector<HTMLElement>('[data-composer-seat]')
      if (scroller === null || viewArea === null || composer === null) {
        throw new Error('outer status-row geometry targets are missing')
      }
      return {
        viewAreaHeight: viewArea.getBoundingClientRect().height,
        viewAreaScrollHeight: viewArea.scrollHeight,
        outerScrollHeight: scroller.scrollHeight,
        composerHeight: composer.getBoundingClientRect().height,
      }
    })
  }

  it('keeps the expanded long detail inside its own 180px scroll window', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-status-row-anchors'))
    const processCard = page.locator('[data-process-card]').first()
    const toggle = processCard.locator('button').first()
    await expect.poll(() => toggle.getAttribute('aria-expanded')).toBe('false')
    await toggle.click()
    await page.locator('[data-process-detail-viewport]').waitFor({ timeout: 10_000 })

    const expanded = await geometry()
    expect(expanded.viewportHeight).toBe(180)
    expect(expanded.viewportScrollHeight).toBeGreaterThan(expanded.viewportHeight)
    expect(expanded.hiddenStatusText).not.toBe('')
    expect(expanded.hiddenStatusParentPosition).toBe('relative')
    // The outer view never inherits the detail list's overflow. The only
    // additional scroll height belongs to the sticky composer.
    expect(expanded.viewAreaScrollHeight).toBeLessThanOrEqual(expanded.viewAreaHeight + 1)
    expect(expanded.outerScrollHeight).toBeLessThanOrEqual(
      expanded.viewAreaHeight + expanded.composerHeight + 40,
    )

    await toggle.click()
    await expect.poll(() => toggle.getAttribute('aria-expanded')).toBe('false')
    const collapsed = await outerGeometry()
    expect(collapsed.viewAreaScrollHeight).toBeLessThanOrEqual(collapsed.viewAreaHeight + 1)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)
})
