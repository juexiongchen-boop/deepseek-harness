/** Real independent-process fixture for writer-lock e2e; never uses a live root. */

import { Context } from '@deepseek-ai/cordis'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'

const backendEntry = process.env.DSH_WRITER_LOCK_ENTRY ?? '../src/index.ts'
// Kept as a real URL import so ../lib/index.js executes the shipped backend,
// while the default source mode is interpreted by the parent's tsx launcher.
const { default: JsonlSessionPersistence } = await import(new URL(backendEntry, import.meta.url).href)

const [mode, root, rawId] = process.argv.slice(2)
if ((mode !== 'writer' && mode !== 'contender' && mode !== 'takeover') || !root || !rawId) {
  throw new Error('usage: writer-process.mjs <writer|contender|takeover> <temporary-root> <session-id>')
}

const id = SessionId(rawId)
const header = {
  version: 0,
  id,
  createdAt: 1,
  cwd: '/dsh-writer-lock-e2e',
  delegationDepth: 0,
}
const ctx = new Context()
await ctx.plugin(SessionStore)
await ctx.plugin(JsonlSessionPersistence, { root, compression: 'zstd', writeBatchMaxDelayMs: 1 })

function turn(fromSeq, turnNumber) {
  return [
    { type: 'turn/start', seq: fromSeq, time: fromSeq + 1, data: { turn: turnNumber } },
    {
      type: 'turn/end',
      seq: fromSeq + 1,
      time: fromSeq + 2,
      data: { turn: turnNumber, reason: { kind: 'completed' } },
    },
  ]
}

function errorMessage(error) {
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : 'non-Error fixture failure'
}

function send(message, exitCode) {
  if (!process.send) throw new Error('fixture requires an IPC channel')
  const report = { ...message, entry: backendEntry }
  if (exitCode === undefined) {
    process.send(report)
  } else {
    process.send(report, () => process.exit(exitCode))
  }
}

async function dispose() {
  await ctx.fiber.dispose()
}

async function fail(error) {
  await dispose().catch(() => {})
  send({
    type: 'fatal',
    message: errorMessage(error),
  }, 1)
}

process.on('message', (raw) => {
  void (async () => {
    if (raw.type === 'hold-write') {
      const persistence = ctx.sessionPersistence
      persistence.encodeEventBatch = async () => {
        send({ type: 'holding-write' })
        await new Promise(() => {})
      }
      await persistence.append(id, turn(2, 2))
    }
    if (raw.type === 'dispose') {
      await dispose()
      send({ type: 'disposed', pid: process.pid }, 0)
    }
  })().catch(fail)
})

try {
  if (mode === 'writer') {
    await ctx.sessionPersistence.create(header)
    await ctx.sessionPersistence.append(id, turn(0, 1))
    send({ type: 'ready', pid: process.pid })
  } else {
    // Unknown-id append adopts the stored durable prefix before its first write.
    const failure = await ctx.sessionPersistence.append(id, turn(2, 2))
      .then(() => undefined, error => error)
    if (mode === 'contender') {
      if (failure === undefined) throw new Error('contender unexpectedly advanced the shared log')
      await dispose()
      send({
        type: 'contended',
        pid: process.pid,
        name: failure instanceof Error ? failure.name : '',
        message: errorMessage(failure),
      }, 0)
    } else {
      if (failure !== undefined) throw failure
      await dispose()
      send({ type: 'took-over', pid: process.pid }, 0)
    }
  }
} catch (error) {
  await fail(error)
}
