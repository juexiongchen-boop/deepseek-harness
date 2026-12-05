/** Real Loader, tools, persistence and resumed-agent display isolation journey. */
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { boot, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, SessionId, isAppendSurfaceEvent, type SessionEvent } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { requests } from './media-display-model.ts'

const ctx = await boot('media-display-test', resolveConfigPath(process.argv[2]!, undefined))
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')
function media(events: readonly SessionEvent[]) {
  return events.filter(isAppendSurfaceEvent).filter(event => event.type === 'user/message')
    .flatMap(event => event.data.content.filter(block => block.type === 'image' || block.type === 'video')
      .map(block => ({ type: block.type, name: block.attachment.name })))
}
async function turn(agent: Agent, text: string) {
  agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }))
  await agent.whenIdle()
  const end = agent.session.events.at(-1)
  assert(end?.type === 'turn/end')
  assert.equal(end.data.reason.kind, 'completed', JSON.stringify(agent.session.events.slice(-5)))
}
try {
  await writeFile('shown.png', png)
  await writeFile('unreported.png', png)
  // Container signature exercises real video attachment storage without codec-dependent metadata.
  await writeFile('shown.mp4', Buffer.from([0, 0, 0, 12, 102, 116, 121, 112, 105, 115, 111, 109]))
  const options = { agentOptions: { provider: 'media-display', model: 'text-only' }, meta: { cwd: process.cwd() } }
  const a = await ctx.agents.create({ ...options, sessionId: SessionId('display-a') })
  const b = await ctx.agents.create({ ...options, sessionId: SessionId('display-b') })
  const attachment = await ctx.attachments.saveImage({ data: png, mediaType: 'image/png', name: 'legacy.png' })
  a.agent.session.append('user/message', createUserMessage({
    source: { kind: 'plugin', plugin: 'media-autodisplay' }, content: [{ type: 'image', attachment }],
  }), { surfaceOp: 'append' })
  await Promise.all([turn(a.agent, 'show media'), turn(b.agent, 'Only text')])
  await turn(a.agent, 'Continue with text')
  await ctx.sessions.flush(a.agent.session)
  const saved = await ctx.sessionPersistence.load(a.agent.session.id)
  const restored = Session.fromRestore(saved.meta.id, saved.events, saved.meta)
  assert.deepEqual(media(restored.events), media(a.agent.session.events))
  assert.deepEqual(restored.deriveMessages(), a.agent.session.deriveMessages())
  assert.equal(media(b.agent.session.events).length, 0)
  const displayed = media(restored.events)
  assert.deepEqual(displayed.map(item => item.name).sort(), ['legacy.png', 'shown.mp4', 'shown.png'])
  for (const event of saved.events) {
    if (event.type === 'user/message' && event.data.source.kind === 'plugin' && event.data.source.plugin === 'tool-fs') {
      assert.equal(event.data.source.displayOnly, true)
    }
  }
  await a.dispose()
  const resumed = await ctx.agents.resume({ resumeSessionId: saved.meta.id, agentOptions: options.agentOptions })
  await turn(resumed.agent, 'Text after resume')
  assert.deepEqual(media(resumed.agent.session.events), displayed)
  process.stdout.write(JSON.stringify({ displayed, otherSessionMedia: media(b.agent.session.events), requestCount: requests.length, modelMedia: requests.flat().filter(type => type === 'image' || type === 'video'), restored: true }) + '\n')
} finally {
  await ctx.fiber.dispose()
}
