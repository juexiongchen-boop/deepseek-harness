/**
 * local-mcp-host: runs local MCP upstream processes (HTTP bridges, native
 * servers) as child processes of dsh web, so streamable-http MCP entries are
 * reachable whenever DSH is running — no manual foreground terminals needed.
 *
 * Per-process lifecycle (config.processes[]):
 *   mount   → probe first; an already-live instance (e.g. started by the user
 *             manually) is adopted and never touched. Otherwise spawn with
 *             stdout/stderr appended to <cwd>/<name>-hosted.log, then poll
 *             until the probe passes (bounded by STARTUP_WAIT_MS).
 *   dispose → kill only the children this fiber spawned.
 *
 * MCP entries use failOnStartupError: false, so they retry until the upstream
 * opens its port — startup order does not matter. Patch-file hot reloads
 * dispose and remount every fiber, which bounces managed processes once; the
 * MCP clients reconnect on their own.
 *
 * Boundary: this plugin only manages PROCESSES. The hosted programs and their
 * configs are owned by the user and must not be modified by the agent.
 *
 * config.processes[] fields:
 *   name       log file stem and log prefix (required)
 *   command    executable; the literal 'node' resolves to process.execPath (required)
 *   args       string array (default [])
 *   cwd        working directory, also where <name>-hosted.log is written (default: plugin cwd)
 *   env        extra env merged over the parent env (default {})
 *   healthUrl  probe: GET, any 2xx means alive
 *   anyUrl     probe: GET, ANY HTTP response means alive (for servers without a health route)
 *   tcpPort    probe: TCP connect on 127.0.0.1 / ::1 means alive
 *   Exactly one probe is required per process.
 */

import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { connect } from 'node:net'
import path from 'node:path'

export const name = 'local-mcp-host'

const PROBE_TIMEOUT_MS = 1500
const STARTUP_WAIT_MS = 90_000

function probeHttp(url, expectOk) {
  return async () => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), redirect: 'manual' })
      return expectOk ? res.ok : true
    } catch {
      return false
    }
  }
}

function probeTcpOnce(host, port) {
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    const done = (ok) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(PROBE_TIMEOUT_MS)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

function probeTcp(port) {
  return async () => (await probeTcpOnce('127.0.0.1', port)) || (await probeTcpOnce('::1', port))
}

function buildProbe(spec) {
  if (spec.healthUrl) return { probe: probeHttp(spec.healthUrl, true), target: spec.healthUrl }
  if (spec.anyUrl) return { probe: probeHttp(spec.anyUrl, false), target: spec.anyUrl }
  if (spec.tcpPort) return { probe: probeTcp(Number(spec.tcpPort)), target: `tcp:${spec.tcpPort}` }
  throw new Error(`local-mcp-host: process "${spec.name}" needs exactly one of healthUrl / anyUrl / tcpPort`)
}

export function apply(ctx, config = {}) {
  const specs = config.processes
  if (!Array.isArray(specs) || specs.length === 0) {
    throw new Error('local-mcp-host: config.processes must be a non-empty array')
  }
  const logger = ctx.logger?.('local-mcp-host') ?? console

  ctx.effect(() => {
    /** @type {Map<string, import('node:child_process').ChildProcess>} */
    const children = new Map()
    let disposed = false

    for (const spec of specs) {
      if (!spec || typeof spec.name !== 'string' || typeof spec.command !== 'string') {
        throw new Error('local-mcp-host: every process needs name and command strings')
      }
      const { probe, target } = buildProbe(spec)
      const command = spec.command === 'node' ? process.execPath : spec.command
      const args = Array.isArray(spec.args) ? spec.args.map(String) : []
      const cwd = spec.cwd ?? process.cwd()
      const logPath = path.join(cwd, `${spec.name}-hosted.log`)

      ;(async () => {
        if (await probe()) {
          logger.info(`[${spec.name}] already live at ${target}; external instance adopted, not managed`)
          return
        }
        let fd
        try {
          fd = openSync(logPath, 'a')
        } catch (error) {
          logger.warn(`[${spec.name}] cannot open log ${logPath}: ${error.message}; not started`)
          return
        }
        logger.info(`[${spec.name}] spawning: ${command} ${args.join(' ')} (cwd=${cwd})`)
        const child = spawn(command, args, {
          cwd,
          env: { ...process.env, ...(spec.env ?? {}) },
          stdio: ['ignore', fd, fd],
          windowsHide: true,
        })
        closeSync(fd)
        children.set(spec.name, child)

        child.on('error', (error) => logger.warn(`[${spec.name}] spawn error: ${error.message}`))
        child.on('exit', (code, signal) => {
          children.delete(spec.name)
          if (!disposed) {
            logger.warn(`[${spec.name}] exited unexpectedly (code=${code}, signal=${signal}); see ${logPath}`)
          }
        })

        const deadline = Date.now() + STARTUP_WAIT_MS
        while (!disposed && children.has(spec.name) && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 1000))
          if (children.has(spec.name) && (await probe())) {
            logger.info(`[${spec.name}] is up at ${target}`)
            return
          }
        }
        if (!disposed && children.has(spec.name)) {
          logger.warn(`[${spec.name}] probe not passing after ${STARTUP_WAIT_MS / 1000}s; see ${logPath}`)
        }
      })()
    }

    return () => {
      disposed = true
      for (const [childName, child] of children) {
        logger.info(`[${childName}] stopping managed process`)
        try {
          child.kill()
        } catch {}
      }
      children.clear()
    }
  }, 'local-mcp-host: managed processes')
}
