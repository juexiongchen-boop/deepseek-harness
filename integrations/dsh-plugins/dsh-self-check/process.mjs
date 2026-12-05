/** Bounded child ownership; captured output is private and never printed verbatim. */
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

/**
 * Run an argv without a shell and await cleanup, including Windows descendants.
 * @param {string} command Executable.
 * @param {string[]} args Literal arguments.
 * @param {object} options Working directory, environment, timeout, signal and optional readiness probe.
 * @returns {Promise<object>} Independent exit, timeout, cancellation and readiness facts.
 */
export async function runProcess(command, args, options) {
  const child = spawn(command, args, {
    cwd: options.cwd, env: options.env ?? process.env,
    windowsHide: true, detached: process.platform !== 'win32',
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  let exited = false
  let spawnFailed = false
  const done = new Promise(resolve => {
    child.on('error', () => { spawnFailed = true })
    child.on('close', (code, signal) => { exited = true; resolve({ code, signal }) })
  })
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue
    stream.setEncoding('utf8')
    stream.on('data', chunk => { output = (output + chunk).slice(-options.outputLimit) })
  }
  const deadline = Date.now() + options.timeoutMs
  let ready = false
  let timedOut = false
  let cancelled = false
  try {
    while (!exited) {
      cancelled = options.signal?.aborted ?? false
      timedOut = Date.now() >= deadline
      if (cancelled || timedOut) break
      if (options.probe && await options.probe(output)) { ready = !exited; break }
      await delay(100)
    }
  } finally {
    if (child.pid) {
      if (process.platform === 'win32' && !exited) {
        const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        const killed = await new Promise(resolve => { killer.on('error', () => resolve(false)); killer.on('close', code => resolve(code === 0)) })
        if (!killed && !exited) { child.kill('SIGKILL'); throw new Error('self-check: could not confirm descendant cleanup') }
      } else if (process.platform !== 'win32') {
        try { process.kill(-child.pid, 'SIGTERM') } catch (error) { if (error.code !== 'ESRCH') throw error }
        await Promise.race([done, delay(options.shutdownMs)])
        try { process.kill(-child.pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error }
      }
    }
  }
  const result = await done
  return { ...result, output, ready, timedOut, cancelled, spawnFailed }
}
