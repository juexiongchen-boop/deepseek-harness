/** Regression coverage for missing env, private diagnostics and child lifetime. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectEnvironment, explainFailure, readConfig } from '../checks.mjs'
import { runProcess } from '../process.mjs'
import { fileURLToPath } from 'node:url'

const options = { cwd: process.cwd(), timeoutMs: 3000, shutdownMs: 300, outputLimit: 4096 }

test('missing direct env mapping fails; disabled and fallback expressions do not', () => {
  const config = { env: { FIGMA_API_KEY: { expression: 'process.env.FIGMA_API_KEY' } } }
  assert.deepEqual(inspectEnvironment([{ id: 'figma', config }], {}).map(row => row.status), ['FAIL'])
  assert.deepEqual(inspectEnvironment([{ id: 'figma', config, disabled: true }], {}), [])
  assert.deepEqual(inspectEnvironment([{ id: 'figma', config }], { FIGMA_API_KEY: 'private-value' }), [])
  assert.equal(inspectEnvironment([{ id: 'figma', config, disabled: { expression: 'customCondition' } }], {})[0].status, 'WARN')
  assert.deepEqual(inspectEnvironment([{ config: { env: { OPTIONAL: { expression: "process.env.OPTIONAL ?? ''" } } } }], {}), [])
})

test('public diagnostics never echo captured credentials', () => {
  const message = explainFailure({ output: 'invalid config {"FIGMA_API_KEY":"private-value"}', code: 1 })
  assert.match(message, /configuration was rejected/)
  assert.ok(!message.includes('private-value'))
})

test('default config resolves every explicit check entrypoint', async () => {
  const config = readConfig(fileURLToPath(new URL('../self-check.config.json', import.meta.url)))
  assert.equal(config.profile, 'web')
  assert.ok(config.checks.length > 0)
})

test('nonzero exit remains failed', async () => {
  const result = await runProcess(process.execPath, ['-e', 'process.exit(7)'], options)
  assert.equal(result.code, 7)
  assert.equal(result.ready, false)
})

test('timeout terminates and awaits a persistent child', async () => {
  const result = await runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { ...options, timeoutMs: 200 })
  assert.equal(result.timedOut, true)
  assert.equal(result.ready, false)
})

test('readiness can span stdout chunks and stops the owned process', async () => {
  const result = await runProcess(process.execPath, ['-e', "process.stdout.write('REA'); setTimeout(() => process.stdout.write('DY'), 100); setInterval(() => {}, 1000)"], { ...options, probe: output => output.includes('READY') })
  assert.equal(result.ready, true)
  assert.equal(result.timedOut, false)
})

test('abort cannot be reported as success', async () => {
  const controller = new AbortController()
  controller.abort()
  const result = await runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { ...options, signal: controller.signal })
  assert.equal(result.cancelled, true)
  assert.equal(result.ready, false)
})
