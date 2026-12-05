/**
 * Voice input host half: lifecycle supervisor for the local ASR sidecar.
 *
 * The browser client streams 16kHz PCM to `ws://127.0.0.1:6035`, served by a
 * small Node process running sherpa-onnx-node with a streaming zh-en model.
 * The sidecar runtime (server.js + node_modules + ONNX models) lives under
 * `${DSH_HOME}/voice-asr/` — deployment-local data, never part of the
 * repository.
 *
 * Supervision contract (2026-10-18):
 * 1. Adopt-or-spawn: activation probes the health endpoint first; an already
 *    healthy instance (started by an earlier host, another profile, or by
 *    hand) is adopted untouched instead of fighting it for the port.
 * 2. Backoff respawn: when OUR child dies, it is respawned after 2s / 5s /
 *    then a steady 15s; a child that survived 60s+ resets the ladder (its
 *    death reads as an accident, not a boot loop). Before respawning, the
 *    health endpoint is probed again — another host may have won the port in
 *    the meantime, in which case we adopt it instead.
 * 3. Health patrol: every 30s the endpoint is re-probed. An adopted instance
 *    that disappeared is replaced by our own child; our own child that is
 *    alive but not answering is terminated (its done handler then schedules
 *    the backoff respawn).
 *
 * The sidecar is a deliberate out-of-process component: the native addon
 * cannot live inside this plugin bundle, and process isolation keeps model
 * memory reclaimable without a host restart.
 */
import { homedir } from 'node:os'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-subprocess'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'

export const name = 'voice-input'

/** Fixed localhost port the browser client connects to. */
export const VOICE_SIDECAR_PORT = 6035

/** Default model subdirectory inside the sidecar root. */
const MODEL_DIR_NAME = 'sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05'

const HEALTH_URL = `http://127.0.0.1:${VOICE_SIDECAR_PORT}/health`
const PROBE_TIMEOUT_MS = 1500
const PATROL_INTERVAL_MS = 30_000
/** Respawn delays after our child's death; the last one repeats. */
const RESPAWN_BACKOFF_MS = [2_000, 5_000, 15_000] as const
/** A child surviving this long resets the backoff ladder when it dies. */
const STABLE_RESET_MS = 60_000

function dshHome(): string {
  return process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
}

/** `${DSH_HOME}/voice-asr` — server.js, node_modules, and the models/ tree. */
export function sidecarRoot(): string {
  return join(dshHome(), 'voice-asr')
}

/** Append one diagnostic line to the sidecar root's host-plugin.log. */
function trace(root: string, message: string): void {
  try {
    appendFileSync(join(root, 'host-plugin.log'), `${new Date().toISOString()} ${message}\n`)
  } catch {
    /* diagnostics must never break the plugin */
  }
}

/** One liveness probe of the sidecar's HTTP health endpoint. */
export async function sidecarHealthy(timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' })
    return res.ok
  } catch {
    return false
  }
}

export const inject = ['subprocess']

/**
 * Adopt-or-spawn the sidecar, respawn our child with backoff when it dies,
 * and patrol the health endpoint for the plugin's whole lifetime. Only a
 * child we spawned is ever terminated on dispose; an adopted instance is
 * left running.
 */
export function apply(ctx: Context): void {
  const logger = ctx.logger('voice-input')
  const root = sidecarRoot()
  const script = join(root, 'server.js')
  const modelDir = join(root, 'models', MODEL_DIR_NAME)
  trace(root, `apply: root=${root}`)

  if (!existsSync(script)) {
    trace(root, 'apply: sidecar script missing, giving up')
    logger.warn('voice input sidecar not found at %s; the composer mic button will report the service as offline', script)
    return
  }
  if (!existsSync(modelDir)) {
    trace(root, 'apply: model dir missing, spawning anyway')
    logger.warn('voice input model not found at %s; the sidecar will fail to load', modelDir)
  }

  let handle: SubprocessHandle | null = null
  let disposed = false
  let spawning = false
  let busy = false
  let failures = 0
  let spawnedAt = 0
  let adopted = false
  let respawnTimer: ReturnType<typeof setTimeout> | null = null
  let patrolTimer: ReturnType<typeof setInterval> | null = null

  const clearRespawn = (): void => {
    if (respawnTimer !== null) {
      clearTimeout(respawnTimer)
      respawnTimer = null
    }
  }

  const spawn = async (): Promise<void> => {
    if (disposed || spawning) return
    spawning = true
    try {
      let node: string
      try {
        node = await ctx.subprocess.resolveExecutable('node')
      } catch {
        // The provider's scrubbed PATH may not include node (e.g. launched
        // from a pnpm shim with a minimal environment): the DSH process's
        // own executable is always a valid fallback.
        node = process.execPath
        trace(root, `spawn: resolveExecutable failed, using execPath=${node}`)
      }
      trace(root, `spawn: node=${node}`)
      handle = ctx.subprocess.spawn({
        argv: [node, script, '--port', String(VOICE_SIDECAR_PORT), '--model-dir', modelDir],
        cwd: root,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: 32 * 1024 },
          stderr: { maxBytes: 32 * 1024 },
        },
        graceMs: 5000,
      })
      adopted = false
      spawnedAt = Date.now()
      trace(root, `spawn: pid=${handle.pid}`)
      logger.info('voice-asr sidecar spawned (pid %d) on ws://127.0.0.1:%d', handle.pid, VOICE_SIDECAR_PORT)
      void handle.done.then((outcome) => {
        if (disposed) return
        const lived = Date.now() - spawnedAt
        handle = null
        failures = lived >= STABLE_RESET_MS ? 1 : failures + 1
        const detail = outcome.exitCode !== null
          ? `exit ${outcome.exitCode}`
          : `signal ${String(outcome.signal)}`
        trace(root, `done: ${detail} (lived ${lived}ms, failure #${failures})`)
        logger.warn('voice-asr sidecar exited (%s); respawning after backoff', detail)
        const delay = RESPAWN_BACKOFF_MS[Math.min(failures - 1, RESPAWN_BACKOFF_MS.length - 1)]
        clearRespawn()
        respawnTimer = setTimeout(() => {
          respawnTimer = null
          void ensureAlive('respawn')
        }, delay)
      })
    } catch (error) {
      trace(root, `spawn-failed: ${String(error)}`)
      logger.warn('failed to spawn voice-asr sidecar: %s', String(error))
    } finally {
      spawning = false
    }
  }

  /**
   * The one decision point for who serves the port: a healthy instance —
   * ours or anyone else's — is kept as-is; a hung child of ours is put down
   * (its done handler schedules the respawn); nothing healthy and nothing of
   * ours alive means we spawn.
   */
  const ensureAlive = async (reason: string): Promise<void> => {
    if (disposed || busy || spawning) return
    busy = true
    try {
      if (await sidecarHealthy()) {
        if (handle === null) {
          if (!adopted) {
            adopted = true
            trace(root, `ensureAlive(${reason}): healthy instance present, adopting`)
            logger.info('voice-asr sidecar already healthy on ws://127.0.0.1:%d; adopted instead of spawning', VOICE_SIDECAR_PORT)
          }
          failures = 0
        }
        return
      }
      adopted = false
      if (handle !== null) {
        trace(root, `ensureAlive(${reason}): child alive but not answering health, terminating`)
        handle.terminate()
        return
      }
      trace(root, `ensureAlive(${reason}): no healthy instance, spawning`)
      void spawn()
    } finally {
      busy = false
    }
  }

  void ensureAlive('apply')
  patrolTimer = setInterval(() => { void ensureAlive('patrol') }, PATROL_INTERVAL_MS)

  ctx.effect(() => () => {
    disposed = true
    clearRespawn()
    if (patrolTimer !== null) {
      clearInterval(patrolTimer)
      patrolTimer = null
    }
    handle?.terminate()
    handle = null
    trace(root, 'dispose: sidecar terminated')
  }, 'voice-input: sidecar supervision')
}
