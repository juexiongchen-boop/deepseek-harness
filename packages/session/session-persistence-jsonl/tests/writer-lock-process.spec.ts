import { afterEach, describe, expect, it } from 'vitest'
import { fork, type ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import { sessionDir } from '../src/format.ts'

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const fixture = fileURLToPath(new URL('./writer-process.mjs', import.meta.url))
const backendEntry = process.env.DSH_WRITER_LOCK_ENTRY ?? '../src/index.ts'
const production = backendEntry.endsWith('.js')
const children = new Set<ChildProcess>()
const roots: string[] = []
const sessionId = SessionId('real-two-process-lock')

interface Fixture {
  child: ChildProcess
  diagnostics: () => string
}

function startFixture(mode: 'writer' | 'contender' | 'takeover', root: string): Fixture {
  const env: NodeJS.ProcessEnv = { ...process.env, DSH_WRITER_LOCK_ENTRY: backendEntry }
  if (production) {
    // Production proof must not inject tsx or tsconfig paths that could redirect
    // a lib dependency back to source. Plain Node loads the real built graph.
    delete env.TSX_TSCONFIG_PATH
    delete env.NODE_OPTIONS
  } else {
    env.TSX_TSCONFIG_PATH = join(repoRoot, 'tsconfig.base.json')
  }
  const child = fork(fixture, [mode, root, sessionId], {
    cwd: repoRoot,
    execArgv: production ? [] : ['--import', 'tsx/esm'],
    env,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  children.add(child)
  let stdout = ''
  let stderr = ''
  child.stdout!.setEncoding('utf8')
  child.stderr!.setEncoding('utf8')
  child.stdout!.on('data', (chunk: string) => { stdout += chunk })
  child.stderr!.on('data', (chunk: string) => { stderr += chunk })
  child.once('close', () => { children.delete(child) })
  return {
    child,
    diagnostics: () => `pid ${child.pid}\nstdout:\n${stdout}\nstderr:\n${stderr}`,
  }
}

function waitForMessage(fixture: Fixture, type: string, timeoutMs = 20_000): Promise<Record<string, unknown>> {
  return new Promise((resolveMessage, rejectMessage) => {
    const timer = setTimeout(() => {
      cleanup()
      rejectMessage(new Error(`timed out waiting for ${type}\n${fixture.diagnostics()}`))
    }, timeoutMs)
    const onMessage = (message: unknown) => {
      if (typeof message !== 'object' || message === null) return
      const record = message as Record<string, unknown>
      if (record.type === 'fatal') {
        cleanup()
        rejectMessage(new Error(`fixture fatal: ${String(record.message)}\n${fixture.diagnostics()}`))
      } else if (record.type === type) {
        cleanup()
        resolveMessage(record)
      }
    }
    const onClose = (code: number | null, signal: NodeJS.Signals | null) => {
      cleanup()
      rejectMessage(new Error(`fixture closed before ${type} (code ${code}, signal ${signal})\n${fixture.diagnostics()}`))
    }
    const cleanup = () => {
      clearTimeout(timer)
      fixture.child.off('message', onMessage)
      fixture.child.off('close', onClose)
    }
    fixture.child.on('message', onMessage)
    fixture.child.once('close', onClose)
  })
}

function waitForClose(fixture: Fixture, timeoutMs = 20_000): Promise<void> {
  if (fixture.child.exitCode !== null || fixture.child.signalCode !== null) return Promise.resolve()
  return new Promise((resolveClose, rejectClose) => {
    const timer = setTimeout(() => {
      cleanup()
      rejectClose(new Error(`fixture did not close\n${fixture.diagnostics()}`))
    }, timeoutMs)
    const onClose = () => {
      cleanup()
      resolveClose()
    }
    const cleanup = () => {
      clearTimeout(timer)
      fixture.child.off('close', onClose)
    }
    fixture.child.once('close', onClose)
  })
}

async function newRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-jsonl-two-process-'))
  roots.push(root)
  return root
}

function lockPath(root: string): string {
  return join(sessionDir(root, '/dsh-writer-lock-e2e', sessionId), '.writer.lock')
}

async function verifyContiguousLog(root: string): Promise<void> {
  const { default: JsonlSessionPersistence } = production
    ? await import(new URL(backendEntry, import.meta.url).href) as typeof import('../src/index.ts')
    : await import('../src/index.ts')
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'zstd' })
  try {
    const loaded = await ctx.sessionPersistence.load(sessionId)
    expect(loaded.events.map(event => event.seq)).toEqual([0, 1, 2, 3])
    expect(loaded.events.map(event => event.type)).toEqual([
      'turn/start', 'turn/end', 'turn/start', 'turn/end',
    ])
  } finally {
    await ctx.fiber.dispose()
  }
}

afterEach(async () => {
  for (const child of children) child.kill('SIGKILL')
  children.clear()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe(`real dual-process JSONL writer lock (${production ? 'production lib' : 'source'})`, () => {
  it('keeps a >1h live lock, fences contender dispose, and lets A continue zstd appends', { timeout: 40_000 }, async () => {
    const root = await newRoot()
    const writer = startFixture('writer', root)
    const readyPromise = waitForMessage(writer, 'ready')
    const ready = await readyPromise
    expect(ready.entry).toBe(backendEntry)
    const path = lockPath(root)
    const holder = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    expect(holder.pid).toBe(ready.pid)
    expect(typeof holder.ownerId).toBe('string')
    expect(typeof holder.acquiredAt).toBe('number')
    expect(typeof holder.processStart).toBe('string')
    // Make the verified live lock 25h old without changing its acquisition identity.
    holder.acquiredAt = Date.now() - 25 * 60 * 60 * 1000
    await writeFile(path, JSON.stringify(holder))
    const before = await readFile(path, 'utf8')

    const contender = startFixture('contender', root)
    const contended = await waitForMessage(contender, 'contended')
    expect(contended.message).toContain(`holder pid ${String(ready.pid)}`)
    expect(contended.message).toContain('same exact process-start token')
    expect(contended.message).not.toContain('write-locked by another live dsh')
    await waitForClose(contender)
    // Contender disposal had no owner credential for A and left the lock intact.
    expect(await readFile(path, 'utf8')).toBe(before)

    const appended = waitForMessage(writer, 'appended')
    writer.child.send({ type: 'append' })
    await appended
    const disposed = waitForMessage(writer, 'disposed')
    writer.child.send({ type: 'dispose' })
    await disposed
    await waitForClose(writer)
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    await verifyContiguousLog(root)
  })

  it('reclaims a crashed real process lock and preserves contiguous zstd seqs', { timeout: 40_000 }, async () => {
    const root = await newRoot()
    const writer = startFixture('writer', root)
    await waitForMessage(writer, 'ready')
    const path = lockPath(root)
    const holder = JSON.parse(await readFile(path, 'utf8')) as { pid: number }
    expect(holder.pid).toBe(writer.child.pid)

    writer.child.kill('SIGKILL')
    await waitForClose(writer)
    // Crash bypassed dispose, so the exact old holder remains for the next process.
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ pid: holder.pid })

    const takeover = startFixture('takeover', root)
    await waitForMessage(takeover, 'took-over')
    await waitForClose(takeover)
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    await verifyContiguousLog(root)
  })
})
