#!/usr/bin/env node
/** Independent local diagnostics, serialized watch runs and checked Web launch. */
import { existsSync, mkdirSync, watch, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readConfig, runChecks } from './checks.mjs'
import { runProcess } from './process.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const args = process.argv.slice(2)
const accepted = new Set(['--quick', '--watch', '--launch'])
if (args.some(arg => !accepted.has(arg)) || args.length > 1) {
  console.error('Usage: pnpm run doctor [--quick | --watch | --launch]')
  process.exitCode = 2
} else {
  const controller = new AbortController()
  const watchers = []
  let timer
  const stop = () => { controller.abort(); clearTimeout(timer); for (const watcher of watchers) watcher.close() }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const reportDir = join(root, '.artifacts', 'self-check')
  const configPath = fileURLToPath(new URL('./self-check.config.json', import.meta.url))
  let running = false
  let pending = false
  const execute = async () => {
    if (running) { pending = true; return }
    running = true
    try {
      const config = readConfig(configPath)
      // Use the CLI's own env precedence and validation; never emulate it or pull registry secrets silently.
      const { loadLayeredEnv } = await import(pathToFileURL(join(root, 'packages/boot/app-boot/src/index.ts')).href)
      const inherited = { ...process.env }
      let report
      try {
        loadLayeredEnv('self-check', root, () => {})
        const mode = args.includes('--quick') || args.includes('--launch') ? 'quick' : 'full'
        report = await runChecks({ root, config, mode, signal: controller.signal, progress: row => console.log(`[${row.status}] ${row.id}: ${row.message}`) })
        mkdirSync(reportDir, { recursive: true })
        writeFileSync(join(reportDir, 'latest.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
        console.log(`${report.ok ? 'PASS' : 'FAIL'} (${mode}); report: .artifacts/self-check/latest.json`)
        if (report.ok && args.includes('--launch') && !controller.signal.aborted) {
          const overlay = join(reportDir, 'plugin.patch.json')
          writeFileSync(overlay, JSON.stringify([{ insert: [{ id: 'local-self-check', name: new URL('./index.mjs', import.meta.url).href }] }]) + '\n')
          const launchArgs = ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', '--profile', config.profile]
          for (const patch of config.patches) launchArgs.push('--patch', patch)
          launchArgs.push('--patch', overlay)
          const launch = await runProcess(process.execPath, launchArgs, { cwd: root, timeoutMs: Infinity, shutdownMs: config.shutdownMs, outputLimit: config.outputLimit, signal: controller.signal, inherit: true })
          process.exitCode = launch.cancelled ? 130 : launch.code ?? 1
        } else if (!args.includes('--watch')) process.exitCode = report.ok ? 0 : 1
      } finally {
        for (const key of Object.keys(process.env)) if (!(key in inherited)) delete process.env[key]
        Object.assign(process.env, inherited)
      }
    } catch {
      const message = 'Self-check initialization failed; verify installed dependencies and self-check.config.json, then run pnpm dsh web for private startup diagnostics.'
      console.error(`FAIL: ${message}`)
      mkdirSync(reportDir, { recursive: true })
      writeFileSync(join(reportDir, 'latest.json'), JSON.stringify({ version: 1, ok: false, time: new Date().toISOString(), results: [{ id: 'initialization', status: 'FAIL', message }] }, null, 2) + '\n', { mode: 0o600 })
      if (!args.includes('--watch')) process.exitCode = 1
    } finally {
      running = false
      if (pending && !controller.signal.aborted) { pending = false; void execute() }
    }
  }
  if (args.includes('--watch')) {
    const config = readConfig(configPath)
    const paths = [...config.watchRoots.map(path => resolve(root, path))]
    const home = process.env.DSH_HOME ?? join(process.env.USERPROFILE ?? process.env.HOME, '.dsh')
    paths.push(join(home, '.env'), join(home, 'cordis.patch.yml'), join(home, 'profiles', config.profile, 'cordis.patch.yml'), join(home, 'profiles', config.profile, 'package.json'), join(root, '.env'))
    for (const path of paths) {
      if (!existsSync(path)) continue
      watchers.push(watch(path, { recursive: true }, (_event, filename) => {
        const file = String(filename ?? '').replaceAll('\\', '/')
        if (/(^|\/)(node_modules|lib|dist|\.git|\.artifacts|sessions|logs)(\/|$)|\.tsbuildinfo$/.test(file)) return
        if (!/\.(?:[cm]?[jt]sx?|json|ya?ml|css)$|(^|\/)\.env$/.test(file)) return
        clearTimeout(timer)
        timer = setTimeout(() => void execute(), config.debounceMs)
      }))
    }
    console.log('Watching source and existing Harness-home configuration; checks run serially after changes settle.')
  }
  await execute()
}
