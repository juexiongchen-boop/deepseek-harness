/**
 * dsh-knowledge-graph host plugin: scans an LLM Wiki vault's `knowledge/**`
 * markdown into a wikilink graph, watches the vault for content add/remove/
 * change, and streams the live graph over an SSE route
 * (`/knowledge-graph/stream`). The change-detection boundary is the vault
 * itself: the watcher diffs the vault's own markdown content (file set + mtime
 * + size + content hash), never a global filesystem diff, so edits made by
 * other processes elsewhere are never misattributed to the knowledge base.
 *
 * Watching is belt-and-suspenders: `fs.watch` (recursive) fires immediately on
 * most edits, and a poll re-scans and compares a fingerprint so Windows
 * `fs.watch` gaps (rename bursts, network mounts) cannot silently miss a
 * change. A re-scan that produces an unchanged graph is not pushed.
 */

import { watch } from 'node:fs'
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanGraph } from './graph.js'

/** 3D 渲染器依赖的 UMD vendor 文件（客户端通过 /knowledge-graph/vendor/<name> 拉取）。 */
const VENDOR_FILES = new Set(['three.min.js', 'three-spritetext.min.js', '3d-force-graph.min.js'])
const VENDOR_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor')

export const name = 'dsh-knowledge-graph'
export const inject = ['webServer']

/** Hash a string as a short hex digest. */
function sha1(text) {
  return createHash('sha1').update(text).end().digest('hex')
}

/** Recursively list `.md` files under a root (relative paths, `/`-joined). */
async function listMarkdownFiles(root) {
  const out = []
  const walk = async (dir) => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) await walk(abs)
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        out.push(relative(root, abs).split(sep).join('/'))
      }
    }
  }
  await walk(root)
  return out
}

/** Fingerprint the vault's markdown content (path → stamp). */
async function stampVault(root) {
  const stamps = new Map()
  for (const relPath of await listMarkdownFiles(root)) {
    const abs = join(root, relPath.split('/').join(sep))
    let info
    let text = ''
    try {
      ;[info, text] = await Promise.all([stat(abs), readFile(abs, 'utf8')])
    } catch {
      continue
    }
    stamps.set(relPath, { path: relPath, mtimeMs: info.mtimeMs, size: info.size, hash: sha1(text) })
  }
  return stamps
}

/** Diff two vault stamps into a change list (`+add`, `~modify`, `-remove`). */
function diffStamps(before, after) {
  const changes = []
  for (const [path, stamp] of after) {
    const prev = before.get(path)
    if (prev === undefined) changes.push(`+${path}`)
    else if (prev.hash !== stamp.hash || prev.mtimeMs !== stamp.mtimeMs || prev.size !== stamp.size) {
      changes.push(`~${path}`)
    }
  }
  for (const path of before.keys()) {
    if (!after.has(path)) changes.push(`-${path}`)
  }
  return changes
}

/**
 * Graph change-detection service: keeps the authoritative graph and stamps,
 * fans change notifications out to every subscribed SSE connection. The graph
 * and the detected changes are separate facts — the graph is the resolved
 * knowledge projection, the changes are the vault-diff deltas.
 */
class GraphWatch {
  constructor(vaultRoot, pollIntervalMs) {
    this.vaultRoot = vaultRoot
    this.pollIntervalMs = pollIntervalMs ?? 3000
    this.clients = new Set()
    this.graph = { nodes: [], edges: [] }
    this.stamps = new Map()
    this.watcher = undefined
    this.pollTimer = undefined
    this.rescanTimer = undefined
    this.disposed = false
  }

  subscribe(listener) {
    this.clients.add(listener)
    listener({ type: 'snapshot', graph: this.graph, changedAt: new Date().toISOString() })
    return () => { this.clients.delete(listener) }
  }

  start() {
    if (this.disposed) return
    void this.rescan(true)
    this.startFsWatch()
    this.pollTimer = setInterval(() => { void this.rescan(false) }, this.pollIntervalMs)
  }

  stop() {
    this.disposed = true
    if (this.watcher !== undefined) this.watcher.close()
    this.watcher = undefined
    if (this.pollTimer !== undefined) clearInterval(this.pollTimer)
    if (this.rescanTimer !== undefined) clearTimeout(this.rescanTimer)
    this.clients.clear()
  }

  startFsWatch() {
    if (this.disposed) return
    try {
      this.watcher = watch(this.vaultRoot, { recursive: true }, () => {
        if (this.rescanTimer !== undefined) clearTimeout(this.rescanTimer)
        this.rescanTimer = setTimeout(() => { void this.rescan(false) }, 250)
      })
      this.watcher.on('error', () => {
        // Watcher error degrades to poll-only; the interval already re-scans.
      })
    } catch {
      // fs.watch unavailable → poll-only fallback.
    }
  }

  async rescan(initial) {
    if (this.disposed) return
    const before = this.stamps
    let after
    let graph
    try {
      // Sequential, not concurrent: stamp first (authoritative change signal),
      // then scan. Scanning after stamping means the graph reflects a file set
      // at least as new as the stamp diff, so an "added" change never ships
      // alongside a graph that still lacks the added node.
      after = await stampVault(this.vaultRoot)
      graph = await scanGraph({ vaultRoot: this.vaultRoot })
    } catch (error) {
      void error
      return
    }
    const changes = initial ? [] : diffStamps(before, after)
    this.stamps = after
    // Change detection keys on the vault's own stamp diff: the graph is a
    // derived projection of those same files, so a stamp change is the
    // authoritative "the knowledge base changed" signal. Comparing graph JSON
    // as a second source of truth would race the concurrent stamp/scan reads
    // and push spurious empty-update frames.
    const changed = changes.length > 0
    this.graph = graph
    if (initial) {
      this.broadcast({ type: 'snapshot', graph, changedAt: new Date().toISOString() })
    } else if (changed) {
      this.broadcast({ type: 'update', graph, changedAt: new Date().toISOString(), changes })
    }
  }

  broadcast(push) {
    for (const client of this.clients) {
      try {
        client(push)
      } catch {
        // A throwing client is dropped by its own unsubscribe on socket close.
      }
    }
  }
}

/** SSE write of one JSON frame. */
function writeSse(res, push) {
  res.write(`data: ${JSON.stringify(push)}\n\n`)
}

/**
 * Register the `/knowledge-graph/stream` SSE route and start watching.
 */
export function apply(ctx, config) {
  const vaultRoot = config.vaultRoot
  const watchService = new GraphWatch(vaultRoot, config.pollIntervalMs)
  ctx.effect(() => {
    watchService.start()
    return () => { watchService.stop() }
  }, 'knowledge-graph: watcher')

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/knowledge-graph',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      // 3D vendor 静态文件：白名单文件名，直接读插件目录下的 vendor/
      const vendorMatch = /^\/knowledge-graph\/vendor\/([\w.-]+)$/.exec(url.pathname)
      if (vendorMatch !== null && VENDOR_FILES.has(vendorMatch[1]) && (req.method === 'GET' || req.method === 'HEAD')) {
        try {
          const body = await readFile(join(VENDOR_DIR, vendorMatch[1]))
          res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' })
          res.end(body)
        } catch {
          res.writeHead(404)
          res.end()
        }
        return
      }
      if (url.pathname !== '/knowledge-graph/stream' || (req.method !== 'GET' && req.method !== 'HEAD')) {
        res.writeHead(404)
        res.end()
        return
      }
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        'connection': 'keep-alive',
      })
      res.write(': connected\n\n')
      const unsubscribe = watchService.subscribe((push) => { writeSse(res, push) })
      res.on('close', unsubscribe)
    },
  }), 'knowledge-graph: SSE route')
}
