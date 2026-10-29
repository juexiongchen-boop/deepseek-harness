/**
 * dsh-open-pencil host plugin: two routes support the embedded design workflow.
 *
 *   GET  /open-pencil/status  — live probe of the editor process
 *      (http://127.0.0.1:1420) and the MCP automation server
 *      (http://127.0.0.1:7600/health). The client panel polls this to render
 *      「编辑器在线 / AI 已连接」 badges.
 *
 *   POST /open-pencil/save {name?} — saves the live editor document to the
 *      design directory via the MCP `save_file` tool. The browser iframe
 *      cannot use the File System Access API (pickers are top-level-only),
 *      so saving goes through the automation channel instead: this route is a
 *      minimal streamable-HTTP MCP client that reads the newest discovery
 *      file (%TEMP%/open-pencil-mcp/<runtime>/mcp.json) for port + rotating
 *      auth token, initializes a session, and calls save_file with a path
 *      inside the configured design root.
 *
 *   POST /open-pencil/autosave — triggers one autosave inspection pass
 *      immediately (the client panel fires this on pagehide as a last-resort
 *      flush; the periodic loop below runs it every 15s anyway).
 *
 *   自动保存巡检（每 15s，第二层兜底；第一层是编辑器内 autosave 默认开启）：
 *      - 有路径的文档：编辑器自身 autosave 每 3s 防抖落盘，本层跳过；
 *      - Untitled 且有内容的文档：自动绑定到 <designRoot>/autosave/<名>.pen，
 *        此后由编辑器 autosave 持续落盘；
 *      - Untitled 空文档 + 同名存档存在：自动 open_file 接回上次内容
 *        （每个文档每进程只做一次，避免重复打开）。
 *      巡检结果快照挂在 /open-pencil/status 的 autosave 字段上供面板徽标展示。
 *
 * The MCP `/health` endpoint needs no auth and reports `status: "ok"` once a
 * browser editor tab is connected over its automation WebSocket, or
 * `"no_app"` when only the server is up.
 */

import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

export const name = 'dsh-open-pencil'
export const inject = ['webServer']

// 测试钩子：允许独立脚本直接驱动自动保存巡检（dsh web 未重启时也能验证逻辑）。
// getter 延迟求值，避开模块求值时 autosaveState 的 TDZ。
export const __testing = {
  runAutosavePass,
  get autosaveState() {
    return autosaveState
  },
}

const EDITOR_URL = 'http://127.0.0.1:1420/'
const MCP_HEALTH_URL = 'http://127.0.0.1:7600/health'
const PROBE_TIMEOUT_MS = 4000
const DEFAULT_DESIGN_ROOT = 'F:/DeepseekHarness/Design/Pencil'
const AUTOSAVE_INTERVAL_MS = 15000
const AUTOSAVE_DIR = 'autosave'

// 最近一次自动保存巡检结果（/status 透出给面板徽标）。
// restoredOnce：每个文档 id 每进程最多自动接回一次，防止空文档每 15s 重复 open_file。
const autosaveState = { running: false, lastRun: null }
const restoredOnce = new Set()

async function probe(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    return { ok: res.ok, status: res.status }
  } catch {
    return { ok: false, status: 0 }
  } finally {
    clearTimeout(timer)
  }
}

async function probeMcp() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  try {
    const res = await fetch(MCP_HEALTH_URL, { signal: controller.signal })
    if (!res.ok) return { ok: false, appConnected: false, status: 'http_' + res.status }
    const body = await res.json()
    return {
      ok: true,
      appConnected: body.status === 'ok',
      status: typeof body.status === 'string' ? body.status : 'unknown',
      version: typeof body.version === 'string' ? body.version : '',
    }
  } catch {
    return { ok: false, appConnected: false, status: 'down' }
  } finally {
    clearTimeout(timer)
  }
}

/** Newest MCP discovery file written by the running automation server. */
async function readDiscovery() {
  const base = join(tmpdir(), 'open-pencil-mcp')
  let entries
  try {
    entries = await readdir(base)
  } catch {
    return null
  }
  const candidates = []
  for (const entry of entries) {
    try {
      const file = join(base, entry, 'mcp.json')
      const raw = JSON.parse(await readFile(file, 'utf8'))
      candidates.push(raw)
    } catch {
      // Incomplete or non-discovery entry — skip.
    }
  }
  if (candidates.length === 0) return null
  candidates.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
  return candidates[0]
}

/** Minimal MCP streamable-HTTP call: initialize (if needed) + tools/call. */
async function mcpToolCall(discovery, toolName, args) {
  const endpoint = `http://127.0.0.1:${discovery.httpPort}/mcp`
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  }
  if (discovery.authRequired && discovery.authToken) {
    headers.authorization = `Bearer ${discovery.authToken}`
  }
  const post = async (payload, sessionId) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: sessionId ? { ...headers, 'mcp-session-id': sessionId } : headers,
      body: JSON.stringify(payload),
    })
    const sid = res.headers.get('mcp-session-id') || sessionId
    const text = await res.text()
    const dataLine = text.split('\n').find((l) => l.startsWith('data: '))
    const body = JSON.parse(dataLine ? dataLine.slice(6) : text)
    return { sessionId: sid, body }
  }
  const init = await post({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'dsh-open-pencil', version: '0.1' } },
  })
  return post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: toolName, arguments: args } }, init.sessionId)
}

/** Initialize one MCP session and run multiple tool calls on it (autosave pass). */
async function withMcpSession(discovery, fn) {
  const endpoint = `http://127.0.0.1:${discovery.httpPort}/mcp`
  const baseHeaders = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  }
  if (discovery.authRequired && discovery.authToken) {
    baseHeaders.authorization = `Bearer ${discovery.authToken}`
  }
  let sessionId = null
  let nextId = 1
  const post = async (payload) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: sessionId ? { ...baseHeaders, 'mcp-session-id': sessionId } : baseHeaders,
      body: JSON.stringify(payload),
    })
    sessionId = res.headers.get('mcp-session-id') || sessionId
    const text = await res.text()
    const dataLine = text.split('\n').find((l) => l.startsWith('data: '))
    return JSON.parse(dataLine ? dataLine.slice(6) : text)
  }
  await post({
    jsonrpc: '2.0', id: nextId++, method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'dsh-open-pencil', version: '0.1' } },
  })
  const call = (toolName, args) =>
    post({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name: toolName, arguments: args } })
  return fn(call)
}

/** Extract the JSON payload from a tools/call result's first text content. */
function extractToolJson(body) {
  const text = body?.result?.content?.[0]?.text
  if (typeof text !== 'string' || !text.trim()) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** A page tree "has content" when any top-level node exists on any page. */
function treeHasContent(parsed) {
  if (Array.isArray(parsed)) return parsed.length > 0
  if (parsed && Array.isArray(parsed.children)) return parsed.children.length > 0
  if (parsed && Array.isArray(parsed.nodes)) return parsed.nodes.length > 0
  if (parsed && Array.isArray(parsed.pages)) {
    return parsed.pages.some(
      (p) =>
        (Array.isArray(p.children) && p.children.length > 0) ||
        (Array.isArray(p.nodes) && p.nodes.length > 0)
    )
  }
  return false
}

function docIdentity(doc) {
  const id = doc?.id ?? doc?.documentId ?? doc?.document_id ?? null
  const name = typeof doc?.name === 'string' && doc.name.trim() ? doc.name.trim() : 'untitled'
  const rawPath = doc?.path ?? doc?.filePath ?? doc?.file_path ?? null
  return { id, name, path: typeof rawPath === 'string' && rawPath ? rawPath : null }
}

/**
 * 自动保存巡检一轮。结果始终写入 autosaveState.lastRun（含早退），供 /status 展示。
 * 永不抛出：巡检失败只记录在案，不影响宿主其他路由。
 */
async function runAutosavePass(designRoot) {
  if (autosaveState.running) return
  autosaveState.running = true
  const result = { at: new Date().toISOString(), bound: [], restored: [], skipped: 0, error: null }
  try {
    const discovery = await readDiscovery()
    if (!discovery) {
      result.error = 'no-mcp'
      return
    }
    const health = await probeMcp()
    if (!health.ok || !health.appConnected) {
      result.error = health.ok ? 'no-app' : 'mcp-down'
      return
    }
    await withMcpSession(discovery, async (call) => {
      const listBody = await call('list_documents', {})
      const parsed = extractToolJson(listBody)
      const docs = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.documents)
          ? parsed.documents
          : null
      if (!docs) {
        result.error = 'list-unparseable'
        return
      }
      await mkdir(join(designRoot, AUTOSAVE_DIR), { recursive: true })
      for (const raw of docs) {
        const doc = docIdentity(raw)
        if (doc.path) {
          result.skipped++ // 已有文件身份：编辑器内 autosave（默认开）持续落盘
          continue
        }
        const treeBody = await call('get_page_tree', {
          document_id: doc.id ?? undefined,
          depth: 1,
        })
        const hasContent = treeHasContent(extractToolJson(treeBody))
        const target = resolveSavePath(join(designRoot, AUTOSAVE_DIR), doc.name)
        if (hasContent) {
          await call('save_file', {
            document_id: doc.id ?? undefined,
            path: target.replace(/\\/g, '/'),
          })
          result.bound.push(target)
          continue
        }
        // 空 Untitled 文档：同名存档存在则自动接回上次内容（每进程每文档一次）
        if (doc.id && restoredOnce.has(doc.id)) continue
        let exists = false
        try {
          await stat(target)
          exists = true
        } catch {
          exists = false
        }
        if (!exists) continue
        if (doc.id) restoredOnce.add(doc.id)
        await call('open_file', { path: target.replace(/\\/g, '/') })
        result.restored.push(target)
      }
    })
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
  } finally {
    autosaveState.running = false
    autosaveState.lastRun = result
  }
}

/** Sanitize a user-provided file name into a safe `<name>.pen` under the root. */
function resolveSavePath(root, rawName) {
  const base = String(rawName || '').trim().replace(/[\\/:*?"<>|]/g, '').replace(/^\.+/, '') || 'untitled'
  const withExt = base.toLowerCase().endsWith('.pen') || base.toLowerCase().endsWith('.fig') ? base : `${base}.pen`
  return join(root, withExt)
}

/**
 * Resolve an absolute path the editor asks to read/write, refusing anything
 * outside the configured design root. The editor is reachable from any local
 * page, so this check — not the caller — is the security boundary.
 */
function resolveWithinRoot(root, rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null
  const resolved = resolve(rawPath)
  const rootResolved = resolve(root)
  if (resolved !== rootResolved && !resolved.startsWith(rootResolved + sep)) return null
  return resolved
}

const FILE_CORS = {
  'access-control-allow-origin': 'http://127.0.0.1:1420',
  'access-control-allow-methods': 'GET,PUT,OPTIONS',
  'access-control-allow-headers': 'content-type',
}

export function apply(ctx, config) {
  const designRoot = (config && typeof config.designRoot === 'string' && config.designRoot) || DEFAULT_DESIGN_ROOT

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/open-pencil',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')

      if (url.pathname === '/open-pencil/status' && (req.method === 'GET' || req.method === 'HEAD')) {
        const [editor, mcp] = await Promise.all([probe(EDITOR_URL), probeMcp()])
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' })
        res.end(JSON.stringify({
          editor: { ok: editor.ok, url: EDITOR_URL },
          mcp,
          autosave: { intervalMs: AUTOSAVE_INTERVAL_MS, lastRun: autosaveState.lastRun },
          checkedAt: new Date().toISOString(),
        }))
        return
      }

      // 手动/兜底触发一轮自动保存巡检（客户端 pagehide beacon 也打这里）。
      // 立即 202：巡检在后台异步完成，调用方不等结果。
      if (url.pathname === '/open-pencil/autosave' && req.method === 'POST') {
        req.resume()
        res.writeHead(202, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: true, accepted: true }))
        void runAutosavePass(designRoot)
        return
      }

      if (url.pathname === '/open-pencil/save' && req.method === 'POST') {
        const fail = (status, message) => {
          res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: message }))
        }
        let bodyText = ''
        req.on('data', (chunk) => { bodyText += chunk })
        req.on('end', async () => {
          try {
            const payload = bodyText ? JSON.parse(bodyText) : {}
            const discovery = await readDiscovery()
            if (!discovery) return fail(503, 'MCP 服务器未发现：请先启动 open-pencil 编辑器/自动化服务')
            const health = await probeMcp()
            if (!health.ok) return fail(503, 'MCP 服务器不可达')
            if (!health.appConnected) return fail(409, '编辑器尚未连接自动化通道：请先在面板里打开设计稿')
            const savePath = resolveSavePath(designRoot, payload.name)
            const result = await mcpToolCall(discovery, 'save_file', { path: savePath.replace(/\\/g, '/') })
            const text = result.body?.result?.content?.[0]?.text ?? ''
            if (result.body?.error || /"error"/.test(text)) {
              return fail(500, `save_file 失败：${result.body?.error?.message || text.slice(0, 200)}`)
            }
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ ok: true, path: savePath, detail: text.slice(0, 300) }))
          } catch (error) {
            fail(500, error instanceof Error ? error.message : String(error))
          }
        })
        return
      }

      // File bridge for the embedded editor: the web build cannot touch local
      // paths (iframe has no File System Access API), so its save/open flow
      // PUTs/GETs bytes here. Both are scoped to the design root.
      if (url.pathname.startsWith('/open-pencil/read/') || url.pathname.startsWith('/open-pencil/write/')) {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, FILE_CORS)
          res.end()
          return
        }
        const target = resolveWithinRoot(designRoot, url.searchParams.get('path'))
        if (!target) {
          res.writeHead(403, { ...FILE_CORS, 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: 'path outside design root' }))
          return
        }
        if (url.pathname.startsWith('/open-pencil/read/') && req.method === 'GET') {
          try {
            const data = await readFile(target)
            res.writeHead(200, { ...FILE_CORS, 'content-type': 'application/octet-stream' })
            res.end(data)
          } catch {
            res.writeHead(404, FILE_CORS)
            res.end()
          }
          return
        }
        if (url.pathname.startsWith('/open-pencil/write/') && req.method === 'PUT') {
          const chunks = []
          req.on('data', (c) => chunks.push(c))
          req.on('end', async () => {
            try {
              await writeFile(target, Buffer.concat(chunks))
              res.writeHead(200, { ...FILE_CORS, 'content-type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: true, path: target }))
            } catch (error) {
              res.writeHead(500, { ...FILE_CORS, 'content-type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
            }
          })
          return
        }
        res.writeHead(405, FILE_CORS)
        res.end()
        return
      }

      res.writeHead(404)
      res.end()
    },
  }), 'open-pencil: status+save routes')

  // 自动保存巡检循环：独立于面板是否打开，只要 dsh web 在跑就持续兜底。
  ctx.effect(() => {
    const timer = setInterval(() => {
      void runAutosavePass(designRoot)
    }, AUTOSAVE_INTERVAL_MS)
    return () => clearInterval(timer)
  }, 'open-pencil: autosave loop')
}
