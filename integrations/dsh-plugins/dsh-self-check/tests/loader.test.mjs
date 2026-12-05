/** Keyless source composition verifies the public command and Loader-owned disposal. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boot } from '../../../../packages/boot/app-boot/src/index.ts'

test('real Loader composition exposes the command and removes it on unload', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-self-check-'))
  const config = join(directory, 'loader.json')
  const rows = JSON.parse(readFileSync(new URL('./loader.json', import.meta.url), 'utf8'))
  writeFileSync(config, JSON.stringify(rows.map(row => ({ ...row, name: new URL(row.name, import.meta.url).href }))))
  const ctx = await boot('self-check-example', config, [])
  try {
    const agent = { ctx }
    const command = ctx.commands.find(agent, 'doctor')
    assert.ok(command)
    const result = await command.handler({ signal: new AbortController().signal, rawInput: 'unexpected' })
    const transcript = JSON.stringify({ commands: ctx.commands.list(agent), result }, null, 2) + '\n'
    assert.equal(transcript, readFileSync(new URL('./command.snapshot.json', import.meta.url), 'utf8'))
    const entry = [...ctx.loader.entries()].find(entry => entry.options.id === 'doctor')
    await entry.parent.remove(entry.options.id)
    assert.equal(ctx.commands.find(agent, 'doctor'), undefined)
  } finally {
    await ctx.fiber.dispose()
    rmSync(directory, { recursive: true, force: true })
  }
})
