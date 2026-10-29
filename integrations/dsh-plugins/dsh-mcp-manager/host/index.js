/**
 * dsh-mcp-manager host plugin: a unified manager for every
 * `@deepseek-ai/dsh-mcp-client` loader entry in this profile.
 *
 * Reads project the live Loader tree (entry id, evaluated config, disabled
 * flag, fiber phase) plus the tool registry (public `mcp__<serverName>__*`
 * names) into one status snapshot. Writes are block-level text surgery on the
 * profile's cordis patch files (comments and `!!js` secret indirections are
 * preserved); every profile boot already live-watches those files through
 * app-boot's `watchUserPatches`, so a file write hot-applies transactionally
 * and a rejected change keeps the last good tree — no DSH restart.
 *
 * Routes (under `/mcp-manager`):
 *   GET  /mcp-manager/list                 → status snapshot for the panel
 *   POST /mcp-manager/set-enabled          → { id, enabled }
 *   POST /mcp-manager/reconnect            → { id } rebuild one fiber
 *   POST /mcp-manager/upsert               → { entry } add or replace an entry
 *   POST /mcp-manager/remove               → { id }
 *
 * config.patchPaths lists the cordis patch files this manager may edit.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { findEntryBlocks, rawMapping, rawScalar, removeEntry, setEntryDisabled, upsertEntry } from './patch-file.js'
import { entryToYaml } from './entry-yaml.js'

export const name = 'dsh-mcp-manager'
export const inject = ['loader', 'webServer', 'tools']

const MCP_CLIENT_MODULE = '@deepseek-ai/dsh-mcp-client'

/** Runtime mirror of cordis FiberState (cross-package const enum). */
const FIBER_PHASE = {
  0: 'pending',
  1: 'loading',
  2: 'active',
  3: 'failed',
  4: null, // disposed
  5: 'unloading',
}

/** Read a JSON request body (small payloads only). */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try {
        resolve(chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' })
  res.end(JSON.stringify(payload))
}

/** Count registered public tools under one server namespace. */
function countServerTools(ctx, serverName) {
  const prefix = `mcp__${serverName}__`
  // dsh-tools' only enumeration export is `schemas(scope?)`; a registry API
  // change degrades to `-1` (unknown) instead of throwing the snapshot away.
  try {
    return ctx.tools.schemas().filter((s) => s.name.startsWith(prefix)).length
  } catch {
    return -1
  }
}

/** Sleep helper for loader polling. */
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function apply(ctx, config) {
  const patchPaths = Array.isArray(config.patchPaths) ? config.patchPaths : []

  /** Map every managed entry id to the patch file that declares it. */
  async function locateEntry(entryId) {
    for (const path of patchPaths) {
      let text
      try {
        text = await readFile(path, 'utf8')
      } catch {
        continue
      }
      const block = findEntryBlocks(text).find((b) => b.id === entryId)
      if (block) return { path, text, block }
    }
    return null
  }

  /**
   * Poll the loader until `predicate` accepts the entry (or its absence), so
   * write actions can report whether the file watcher actually hot-applied
   * the change. Times out to `false` instead of throwing — the response then
   * tells the panel the change lands on the next restart.
   */
  async function waitForEntry(entryId, predicate, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const entry = [...ctx.loader.entries()].find((e) => e.options.id === entryId)
      try {
        if (predicate(entry)) return true
      } catch {
        // predicate keeps polling on transient entry shapes
      }
      await delay(200)
    }
    return false
  }

  /**
   * Rewrite one patch file; app-boot's watchUserPatches hot-applies the
   * change transactionally. Returns whether the loader reflected the change
   * within the wait window.
   */
  async function applyPatch(path, nextText, entryId, predicate) {
    await writeFile(path, nextText, 'utf8')
    return waitForEntry(entryId, predicate)
  }

  /**
   * applyPatch with retries: watcher events can be lost on Windows, and a
   * lost event leaves the file and the loader diverged. Re-writing the same
   * content is harmless and re-triggers the watch, so every mutating action
   * goes through this loop.
   */
  async function writeUntilApplied(path, text, entryId, predicate, attempts = 3) {
    for (let i = 0; i < attempts; i++) {
      const applied = await applyPatch(path, text, entryId, predicate)
      if (applied) return true
    }
    return false
  }

  /** Current status snapshot for the panel. */
  async function list() {
    const entries = []
    for (const entry of ctx.loader.entries()) {
      if (entry.options.group) continue
      if (entry.options.name !== MCP_CLIENT_MODULE) continue
      const cfg = entry.options.config ?? {}
      const file = await locateEntry(entry.options.id)
      const record = {
        id: entry.options.id,
        serverName: cfg.serverName ?? '',
        transport: cfg.transport ?? 'stdio',
        enabled: !entry.disabled,
        fiberPhase: entry.fiber === undefined ? null : (FIBER_PHASE[entry.fiber.state] ?? null),
        toolCount: cfg.serverName ? countServerTools(ctx, cfg.serverName) : -1,
        file: file?.path ?? null,
        config: {
          command: cfg.command,
          args: cfg.args,
          url: cfg.url,
          env: cfg.env,
          headers: cfg.headers,
          failOnStartupError: cfg.failOnStartupError === true,
        },
      }
      // Raw (unevaluated) secrets from the file keep `!!js` indirections
      // editable without baking resolved values back into the patch.
      if (file) {
        record.rawEnv = rawMapping(file.text, record.id, 'env') ?? undefined
        record.rawHeaders = rawMapping(file.text, record.id, 'headers') ?? undefined
        record.rawUrl = rawScalar(file.text, record.id, 'url') ?? undefined
      }
      entries.push(record)
    }
    return { entries, patchPaths }
  }

  async function setEnabled({ id, enabled }) {
    const found = await locateEntry(id)
    if (!found) throw new Error(`unknown entry "${id}" in managed patch files`)
    const disable = enabled === false
    const next = setEntryDisabled(found.text, id, disable)
    if (next === null) throw new Error(`entry "${id}" not found in ${found.path}`)
    const hotApplied = await writeUntilApplied(found.path, next, id, (entry) => !!entry && entry.disabled === disable)
    return { ok: true, hotApplied }
  }

  async function reconnect({ id }) {
    // A same-config loader.update is a no-op (the loader diff is empty, so
    // the fiber is never rebuilt). The reliable restart is a disable→enable
    // round-trip through the patch file: the watcher disposes the fiber on
    // the first write and mounts a fresh one on the second. Watcher events
    // can be lost on Windows, so every leg retries its write until the
    // loader reflects it, and the file always ends back in the enabled
    // state no matter where the round-trip gives up.
    const found = await locateEntry(id)
    if (!found) throw new Error(`unknown entry "${id}" in managed patch files`)
    const disabled = setEntryDisabled(found.text, id, true)
    const enabledText = setEntryDisabled(disabled, id, false)

    const offApplied = await writeUntilApplied(found.path, disabled, id, (entry) => !entry || entry.disabled === true, 2)
    if (!offApplied) {
      await writeUntilApplied(found.path, enabledText, id, (entry) => !!entry && entry.disabled !== true, 2)
      return { ok: true, hotApplied: false }
    }
    const onApplied = await writeUntilApplied(found.path, enabledText, id, (entry) => !!entry && entry.disabled !== true, 3)
    return { ok: true, hotApplied: onApplied }
  }

  async function upsert({ entry }) {
    if (!entry || typeof entry.id !== 'string' || typeof entry.serverName !== 'string') {
      throw new Error('entry.id and entry.serverName are required')
    }
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(entry.serverName)) {
      throw new Error(`invalid serverName "${entry.serverName}"`)
    }
    const blockText = entryToYaml(entry)
    const found = await locateEntry(entry.id)
    const expectDisabled = entry.disabled === true
    let hotApplied
    if (found) {
      const next = upsertEntry(found.text, entry.id, blockText)
      hotApplied = await writeUntilApplied(found.path, next, entry.id, (e) => !!e && e.disabled === expectDisabled)
    } else {
      // New entries land in the first (profile-level) patch file.
      const path = patchPaths[0]
      const text = await readFile(path, 'utf8')
      hotApplied = await writeUntilApplied(path, upsertEntry(text, entry.id, blockText), entry.id, (e) => !!e)
    }
    return { ok: true, hotApplied }
  }

  async function remove({ id }) {
    const found = await locateEntry(id)
    if (!found) throw new Error(`unknown entry "${id}" in managed patch files`)
    const next = removeEntry(found.text, id)
    if (next === null) throw new Error(`entry "${id}" not found in ${found.path}`)
    const hotApplied = await writeUntilApplied(found.path, next, id, (entry) => entry === undefined)
    return { ok: true, hotApplied }
  }

  const ACTIONS = {
    'set-enabled': setEnabled,
    'reconnect': reconnect,
    'upsert': upsert,
    'remove': remove,
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/mcp-manager',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      try {
        if (url.pathname === '/mcp-manager/list' && req.method === 'GET') {
          sendJson(res, 200, await list())
          return
        }
        const action = /^\/mcp-manager\/([a-z-]+)$/.exec(url.pathname)?.[1]
        if (action && ACTIONS[action] && req.method === 'POST') {
          sendJson(res, 200, await ACTIONS[action](await readBody(req)))
          return
        }
        sendJson(res, 404, { error: 'not found' })
      } catch (error) {
        sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    },
  }), 'mcp-manager: routes')
}
