import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, expect, it, onTestFailed } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, SessionId, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { ImageAttachmentRef, VideoAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { launchWebScaffold, seedSession, type WebScaffold } from './scaffold.ts'
import { newEnglishPage, REPO_ROOT } from './support.ts'

let scaffold: WebScaffold
let browser: Browser
function fixture(title: string, images: ImageAttachmentRef[], video?: VideoAttachmentRef): string {
  const session = Session.create(SessionId('media-browser-seed'))
  session.append('turn/start', { turn: 1 })
  const prompt = session.append('user/message', createUserMessage({
    source: { kind: 'user' }, content: [{ type: 'text', text: title }],
  }), { surfaceOp: 'append' })
  session.append('session/title', { title, messageSeqs: [prompt.seq], source: { kind: 'fallback' } })
  for (const [index, attachment] of images.entries()) {
    session.append('user/message', createUserMessage({
      source: index === 0 ? { kind: 'plugin', plugin: 'media-autodisplay' } : { kind: 'plugin', plugin: 'tool-fs', displayOnly: true },
      content: [{ type: 'image', attachment }],
    }), { surfaceOp: 'append' })
  }
  if (video !== undefined) {
    session.append('user/message', createUserMessage({
      source: { kind: 'plugin', plugin: 'tool-fs', displayOnly: true },
      content: [{ type: 'video', attachment: video }],
    }), { surfaceOp: 'append' })
  }
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  return [JSON.stringify({ type: 'session', version: SESSION_FORMAT_VERSION, id: '{{sessionId}}', createdAt: 0, cwd: '{{cwd}}' }), ...session.events.map(event => JSON.stringify(event)), ''].join('\n')
}
async function openSession(page: Page, title: string) {
  await page.goto(scaffold.baseUrl, { waitUntil: 'load' })
  const group = page.locator('[role="treeitem"]').first()
  await group.waitFor({ timeout: 30_000 })
  if (await group.getAttribute('aria-expanded') !== 'true') await group.click()
  // The sidebar's default label is the workspace; seeds are ordered newest first.
  await page.getByRole('treeitem').nth(title.endsWith('A') ? 2 : 1).click()
  await page.getByText(title, { exact: true }).last().waitFor({ timeout: 15_000 })
}
beforeAll(async () => {
  scaffold = await launchWebScaffold({})
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')
  const legacy = await scaffold.ctx.attachments.saveImage({ data: png, mediaType: 'image/png', name: 'legacy-display.png' })
  const explicit = await scaffold.ctx.attachments.saveImage({ data: png, mediaType: 'image/png', name: 'explicit-display.png' })
  browser = await chromium.launch()
  const encoder = await browser.newPage()
  const videoBytes = await encoder.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    const painter = canvas.getContext('2d')!
    const stream = canvas.captureStream(10)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => { chunks.push(event.data) }
    const stopped = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => { resolve() }
      recorder.onerror = () => { reject(new Error('Fixture video recording failed')) }
    })
    recorder.start()
    let frame = 0
    const interval = setInterval(() => {
      painter.fillStyle = frame++ % 2 === 0 ? '#2563eb' : '#06b6d4'
      painter.fillRect(0, 0, 160, 90)
    }, 50)
    await new Promise<void>(resolve => setTimeout(resolve, 600))
    recorder.stop()
    await stopped
    clearInterval(interval)
    for (const track of stream.getTracks()) track.stop()
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
  })
  await encoder.close()
  const video = await scaffold.ctx.attachments.saveVideo({ data: new Uint8Array(videoBytes), mediaType: 'video/webm', name: 'explicit-display.webm' })
  await seedSession(scaffold, fixture('Media isolation A', [legacy, explicit], video), 'media-browser-a')
  await seedSession(scaffold, fixture('Media isolation B', []), 'media-browser-b')
}, 120_000)
afterAll(async () => {
  await browser?.close()
  await scaffold?.close()
})
it('loads legacy and explicit images only in their owning browser session and preserves them on reload', async () => {
  const a = await newEnglishPage(browser)
  const b = await newEnglishPage(browser)
  onTestFailed(async () => {
    await mkdir(join(REPO_ROOT, '.artifacts'), { recursive: true })
    await a.screenshot({ path: join(REPO_ROOT, '.artifacts/media-browser-failure.png'), fullPage: true })
    console.log(await a.locator('[role=tree]').innerText())
  })
  await Promise.all([openSession(a, 'Media isolation A'), openSession(b, 'Media isolation B')])
  async function assertImages() {
    const process = a.getByRole('button', { name: /Work process/ })
    await process.waitFor({ timeout: 15_000 })
    if (await process.getAttribute('aria-expanded') !== 'true') await process.click()
    for (const name of ['legacy-display.png', 'explicit-display.png']) {
      const image = a.getByRole('img', { name, exact: true })
      await image.waitFor({ timeout: 15_000 })
      await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
      expect(await b.getByRole('img', { name, exact: true }).count()).toBe(0)
    }
    const player = a.locator('video')
    await player.waitFor({ timeout: 10_000 })
    await player.evaluate(async (node) => {
      const element = node as HTMLVideoElement
      element.muted = true
      element.currentTime = 0
      await element.play()
    })
    await expect.poll(() => player.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
    expect(await b.locator('video').count()).toBe(0)
  }
  await assertImages()
  await a.reload({ waitUntil: 'load' })
  await assertImages()
  await mkdir(join(REPO_ROOT, '.artifacts'), { recursive: true })
  await a.screenshot({ path: join(REPO_ROOT, '.artifacts/media-isolation-browser-a.png'), fullPage: true })
  await b.screenshot({ path: join(REPO_ROOT, '.artifacts/media-isolation-browser-b.png'), fullPage: true })
})
