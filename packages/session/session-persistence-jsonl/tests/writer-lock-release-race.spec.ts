import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const roots: string[] = []

afterEach(async () => {
  vi.doUnmock('node:fs/promises')
  vi.resetModules()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

it('release re-reads the full holder and preserves a replacement written after its first read', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-release-race-'))
  roots.push(dir)
  const path = join(dir, '.writer.lock')
  const oldHolder = {
    pid: process.pid,
    processStart: 'exact-self-token',
    ownerId: 'old-owner',
    acquiredAt: 100,
  }
  const newHolder = { ...oldHolder, ownerId: 'new-owner', acquiredAt: 200 }
  await writeFile(path, JSON.stringify(oldHolder))

  vi.resetModules()
  vi.doMock('node:fs/promises', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs/promises')>()
    let lockReads = 0
    return {
      ...actual,
      readFile: (async (...args: Parameters<typeof actual.readFile>) => {
        const result = await actual.readFile(...args)
        if (args[0] === path && lockReads++ === 0) {
          // The first release read returns the old bytes, but the new owner is
          // already durable before removeIfUnchanged performs its second read.
          await actual.writeFile(path, JSON.stringify(newHolder))
        }
        return result
      }) as typeof actual.readFile,
    }
  })
  const { releaseWriterLock } = await import('../src/writer-lock.ts')

  await releaseWriterLock(dir, {
    ownerId: oldHolder.ownerId,
    processStart: oldHolder.processStart,
  })

  expect(await readFile(path, 'utf8')).toBe(JSON.stringify(newHolder))
})
