/** Shared diagnostic runner for the independent CLI and Cordis command. */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { runProcess } from './process.mjs'

/**
 * Inspect direct environment mappings without evaluating arbitrary config expressions.
 * @param {unknown[]} rows Composed Loader rows.
 * @param {object} env Effective launching environment.
 * @returns {object[]} Missing mappings; conditional rows remain warnings until a real boot.
 */
export function inspectEnvironment(rows, env) {
  const results = []
  for (const row of rows) {
    if (row.disabled === true) continue
    for (const [key, value] of Object.entries(row.config?.env ?? {})) {
      const expression = value?.expression
      const match = typeof expression === 'string'
        ? /^\s*process\.env(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[['"]([A-Za-z_][A-Za-z0-9_]*)['"]\])\s*$/.exec(expression)
        : undefined
      const variable = match?.[1] ?? match?.[2]
      if (variable && !env[variable]) results.push({
        id: `environment:${row.id}:${key}`,
        status: row.disabled === undefined || row.disabled === false ? 'FAIL' : 'WARN',
        message: `${row.id}: missing ${variable} in the launching environment; refresh the terminal or configure the variable in the supported .env layer.`,
      })
    }
  }
  return results
}

/**
 * Classify private child diagnostics without copying configuration or secret values.
 * @param {object} result Process outcome.
 * @returns {string} Public correction.
 */
export function explainFailure(result) {
  if (result.cancelled) return 'Check cancelled; no success was established.'
  if (result.timedOut) return 'Timed out; inspect plugin connectivity or increase the configured timeout.'
  if (result.spawnFailed) return 'Executable could not start; check installation and PATH.'
  if (/invalid config/i.test(result.output)) return 'Plugin configuration was rejected; inspect the enabled plugins and required environment mappings.'
  if (/ERR_MODULE_NOT_FOUND|Cannot find (?:package|module)|ENOENT/.test(result.output)) return 'A module or file is missing; check declared dependencies and regenerate the affected build outputs.'
  if (/EADDRINUSE/.test(result.output)) return 'A plugin port is already occupied; stop the conflicting instance or configure its port.'
  return `Process exited with code ${String(result.code)}; run the named check directly for private diagnostics.`
}

/**
 * Validate the source checkout and actual profile; full mode also boots a new Web process.
 * @param {object} options Resolved config, mode, optional signal and progress callback.
 * @returns {Promise<object>} Report containing only public diagnostic messages.
 */
export async function runChecks(options) {
  const { root, config, mode = 'quick', signal, progress = () => {} } = options
  const results = []
  const add = (id, status, message) => { const row = { id, status, message }; results.push(row); progress(row) }
  const finish = () => ({ version: 1, mode, time: new Date().toISOString(), ok: !results.some(row => row.status === 'FAIL'), results })
  for (const path of ['node_modules/tsx/package.json', 'apps/cli/src/bin.ts', ...(mode === 'full' ? [] : ['apps/web/dist/index.html'])]) {
    add(`file:${path}`, existsSync(join(root, path)) ? 'PASS' : 'FAIL', path)
  }
  if (results.some(row => row.status === 'FAIL')) return finish()
  const processOptions = { cwd: root, timeoutMs: config.timeoutMs, shutdownMs: config.shutdownMs, outputLimit: config.outputLimit, signal }
  const cliArgs = ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', '--profile', config.profile]
  for (const patch of config.patches) cliArgs.push('--patch', patch)
  const dump = await runProcess(process.execPath, [...cliArgs, '--dump-config'], processOptions)
  if (dump.code !== 0 || dump.timedOut || dump.cancelled || dump.spawnFailed) {
    add('composition', 'FAIL', explainFailure(dump)); return finish()
  }
  const require = createRequire(join(root, 'package.json'))
  const yaml = require('js-yaml')
  try {
    const schema = yaml.JSON_SCHEMA.extend(new yaml.Type('tag:yaml.org,2002:js', {
      kind: 'scalar', construct: expression => ({ expression }),
    }))
    const rows = yaml.load(dump.output, { schema })
    if (!Array.isArray(rows)) throw new Error('Expected composed row array')
    add('composition', 'PASS', `Profile ${config.profile} composed successfully.`)
    for (const item of inspectEnvironment(rows, process.env)) add(item.id, item.status, item.message)
  } catch {
    add('composition-format', 'FAIL', 'Could not parse the complete config dump; check the dump format or increase outputLimit.')
  }
  for (const variable of config.requiredEnv) {
    add(`environment:${variable}`, process.env[variable] ? 'PASS' : 'FAIL', `${variable}: ${process.env[variable] ? 'present' : 'missing in the launching environment'}`)
  }
  if (mode !== 'full' || !finish().ok) return finish()
  for (const check of config.checks) {
    if (signal?.aborted) { add('cancelled', 'FAIL', 'Check cancelled.'); return finish() }
    const result = await runProcess(process.execPath, check.args, { ...processOptions, timeoutMs: check.timeoutMs })
    add(check.id, result.code === 0 && !result.timedOut && !result.cancelled && !result.spawnFailed ? 'PASS' : 'FAIL', result.code === 0 && !result.timedOut && !result.cancelled ? check.id : explainFailure(result))
    if (!finish().ok) return finish()
  }
  if (!finish().ok) return finish()
  const result = await runProcess(process.execPath, [...cliArgs, '--host', '127.0.0.1', '--port', '0'], {
    ...processOptions,
    probe: async output => {
      const url = /dsh web: (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1]
      if (!url) return false
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(config.httpTimeoutMs) })
        return response.status === 200 && (await response.text()).includes('window.__DSH_BOOT__')
      } catch { return false }
    },
  })
  add('web-startup', result.ready && !result.cancelled && !result.timedOut ? 'PASS' : 'FAIL', result.ready ? 'Fresh Web process settled and served the boot document.' : explainFailure(result))
  return finish()
}

/**
 * Read and validate deployment tunables before any check spawns a process.
 * @param {string} path JSON configuration filename.
 * @returns {object} Validated configuration.
 */
export function readConfig(path) {
  const config = JSON.parse(readFileSync(path, 'utf8'))
  for (const key of ['timeoutMs', 'shutdownMs', 'httpTimeoutMs', 'outputLimit', 'debounceMs']) {
    if (!Number.isSafeInteger(config[key]) || config[key] <= 0) throw new Error(`self-check: ${key} must be a positive integer`)
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(config.profile)) throw new Error('self-check: invalid profile')
  for (const key of ['patches', 'requiredEnv', 'watchRoots']) {
    if (!Array.isArray(config[key]) || !config[key].every(item => typeof item === 'string')) throw new Error(`self-check: ${key} must be a string array`)
  }
  if (!Array.isArray(config.checks) || !config.checks.every(check => typeof check.id === 'string' && Array.isArray(check.args) && check.args.every(arg => typeof arg === 'string') && Number.isSafeInteger(check.timeoutMs) && check.timeoutMs > 0)) throw new Error('self-check: invalid checks')
  return config
}
