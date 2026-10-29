/**
 * dsh-pet host plugin:
 *   1. Serves the pet's static assets (alpha WebM state animations + base PNG)
 *      at /pet/assets/<name> through the DSH web server (whitelist only).
 *   2. Hosts the local TTS process (edge-tts HTTP service, server/pet-tts-server.py,
 *      port 8377) inside the DSH lifecycle: an already-live instance is adopted
 *      and never touched; otherwise it is spawned with output appended to
 *      server/pet-tts-hosted.log, and killed on dispose. Adopt-or-spawn pattern
 *      mirrors local-mcp-host.
 *
 *   3. LLM distill endpoint POST /pet/distill: the client ships a truncated
 *      transcript (from /api/session.history) and gets back a four-part JSON
 *      summary {doing, progress, guess, next}. Follows the official aux-LLM
 *      pattern (review distiller / session-title): ctx.llm.stream() with
 *      provider/model resolved from plugin config first, then folded from the
 *      target session's requestHeader, then agent options. Keys/routing/retry
 *      are owned by the llm service; this plugin never touches credentials.
 *
 * The client bundle calls the TTS service directly at http://127.0.0.1:8377
 * (the service answers with Access-Control-Allow-Origin: *) and degrades
 * edge-tts -> speechSynthesis -> silent when the service is down, so this
 * plugin never blocks the pet UI on TTS availability. The same goes for
 * /pet/distill: any failure falls back to the client's offline heuristic.
 */

import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-pet'
export const inject = ['webServer', 'llm', 'agents']

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const ASSETS_DIR = join(PLUGIN_DIR, 'assets')
const SERVER_DIR = join(PLUGIN_DIR, 'server')

const ASSET_TYPES = new Map([
  ['.webm', 'video/webm'],
  ['.png', 'image/png'],
])
const TTS_HEALTH = 'http://127.0.0.1:8377/health'
const PROBE_TIMEOUT_MS = 1500
const STARTUP_WAIT_MS = 60_000

async function ttsAlive() {
  try {
    const res = await fetch(TTS_HEALTH, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), redirect: 'manual' })
    return res.ok
  } catch {
    return false
  }
}

export function apply(ctx, config = {}) {
  const logger = ctx.logger?.('dsh-pet') ?? console

  // ---- static assets: /pet/assets/<file> (whitelist: .webm / .png at top level) ----
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/pet',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const match = /^\/pet\/assets\/([\w.-]+)$/.exec(url.pathname)
      if (match === null || (req.method !== 'GET' && req.method !== 'HEAD')) {
        res.writeHead(404)
        res.end()
        return
      }
      const ext = match[1].slice(match[1].lastIndexOf('.'))
      const type = ASSET_TYPES.get(ext)
      if (type === undefined) {
        res.writeHead(404)
        res.end()
        return
      }
      try {
        const body = await readFile(join(ASSETS_DIR, match[1]))
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' })
        res.end(body)
      } catch {
        res.writeHead(404)
        res.end()
      }
    },
  }), 'pet: asset route')

  // ---- LLM distill: POST /pet/distill {sessionId?, title?, text} -> {doing,progress,guess,next} ----
  const DISTILL_SYSTEM = [
    '你是对话纪要蒸馏器。输入是一段用户与 AI 助手的对话记录（User:/Assistant: 交替，可能有截断）。',
    '输出且仅输出一个 JSON 对象（不要 markdown 围栏，不要任何多余文字），四个字段：',
    '"doing": 这个对话在做什么，40字以内',
    '"progress": 目前进展到哪一步，50字以内',
    '"guess": 推测用户接下来想干什么，40字以内，以「我猜」开头',
    '"next": 建议的下一步动作，40字以内，以「建议」开头',
  ].join('\n')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/pet/distill',
    handler: async (req, res) => {
      const send = (code, obj) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(obj))
      }
      if (req.method !== 'POST') { send(405, { error: 'method-not-allowed' }); return }
      let body = ''
      req.on('data', (chunk) => { body += chunk; if (body.length > 65536) req.destroy() })
      await new Promise((resolve) => { req.on('end', resolve); req.on('close', resolve) })
      let payload
      try { payload = JSON.parse(body) } catch { send(400, { error: 'bad-json-body' }); return }

      // 诊断模式：回报 folding 各环节实况（冒烟调试用，不影响正常路径）
      if (payload.debug === true) {
        const diag = { hasAgents: !!ctx.agents, hasLlm: !!ctx.llm, agentsCount: null, sessionAgent: null }
        try {
          if (ctx.agents && typeof ctx.agents.list === 'function') diag.agentsCount = ctx.agents.list().length
          if (ctx.agents && payload.sessionId) {
            const agent = ctx.agents.get(payload.sessionId)
            diag.sessionAgent = {
              found: !!agent,
              hasRequestHeaderFn: !!(agent && agent.session && typeof agent.session.requestHeader === 'function'),
              header: agent ? (agent.session?.requestHeader?.()?.config ?? null) : null,
              options: agent ? { provider: agent.options?.provider ?? null, model: agent.options?.model ?? null } : null,
            }
          }
        } catch (error) { diag.error = String(error?.message ?? error) }
        send(200, diag)
        return
      }
      const text = String(payload.text ?? '').slice(0, 6000)
      if (text.trim() === '') { send(400, { error: 'empty-text' }); return }

      // 模型路由三级回退（review distiller 同范式）：插件 config → 会话 requestHeader → agent options
      let target = null
      const cfgProvider = typeof config.provider === 'string' ? config.provider : ''
      const cfgModel = typeof config.model === 'string' ? config.model : ''
      if (cfgProvider !== '' && cfgModel !== '') target = { provider: cfgProvider, model: cfgModel }
      if (target === null && payload.sessionId && ctx.agents) {
        try {
          const agent = ctx.agents.get(payload.sessionId)
          const routed = agent?.session?.requestHeader?.()?.config
          if (routed && routed.provider && routed.model) {
            target = { provider: routed.provider, model: routed.model }
          } else if (agent?.options?.provider && agent?.options?.model) {
            target = { provider: agent.options.provider, model: agent.options.model }
          }
        } catch { /* folding is best-effort */ }
      }
      if (target === null && ctx.agents && typeof ctx.agents.list === 'function') {
        // 冷会话兜底：向任意存活 agent 借一条已配模型的路由（先 requestHeader 后 options）
        try {
          const live = ctx.agents.list()
          for (const agent of live) {
            const routed = agent?.session?.requestHeader?.()?.config
            if (routed && routed.provider && routed.model) { target = { provider: routed.provider, model: routed.model }; break }
          }
          if (target === null) {
            for (const agent of live) {
              if (agent?.options?.provider && agent?.options?.model) {
                target = { provider: agent.options.provider, model: agent.options.model }
                break
              }
            }
          }
        } catch { /* best-effort */ }
      }
      if (target === null) {
        send(400, { error: 'unrouted', hint: 'set provider/model in the pet config row of cordis.patch.yml' })
        return
      }

      const prompt = `对话标题：${String(payload.title ?? '未命名对话')}\n\n对话记录（可能截断）：\n${text}`
      const message = {
        id: crypto.randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: prompt }],
        source: { kind: 'plugin', plugin: 'dsh-pet' },
      }
      try {
        const texts = new Map()
        let finish = null
        for await (const chunk of ctx.llm.stream({
          provider: target.provider,
          model: target.model,
          system: DISTILL_SYSTEM,
          messages: [message],
          maxTokens: 600,
          ...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
        })) {
          if (chunk.type === 'text-delta') {
            texts.set(chunk.index, (texts.get(chunk.index) ?? '') + chunk.text)
          } else if (chunk.type === 'finish') {
            finish = chunk.reason
          }
        }
        const kind = finish?.kind
        if (kind !== 'stop' && kind !== 'max-tokens') {
          send(502, { error: kind ?? 'no-finish', detail: finish?.failure?.message })
          return
        }
        const raw = [...texts.values()].join('').trim()
        const match = /\{[\s\S]*\}/.exec(raw)
        if (match === null) { send(502, { error: 'no-json', raw: raw.slice(0, 200) }); return }
        let parsed
        try { parsed = JSON.parse(match[0]) } catch { send(502, { error: 'bad-json', raw: raw.slice(0, 200) }); return }
        send(200, {
          doing: String(parsed.doing ?? '').slice(0, 80),
          progress: String(parsed.progress ?? '').slice(0, 100),
          guess: String(parsed.guess ?? '').slice(0, 80),
          next: String(parsed.next ?? '').slice(0, 80),
          distilled: true,
        })
      } catch (error) {
        send(502, { error: 'stream-failed', detail: String(error?.message ?? error).slice(0, 300) })
      }
    },
  }), 'pet: distill route')

  // ---- 积累句草稿: POST /pet/harvest-draft {todoText} -> { draft } ----
  // 收尾卡的输入框先给一句「agent 写的草稿」（虚线灰字）。用户改过才算他的话；
  // 未动过的草稿收工时不存档（内容铁律的「字体即归属」），所以这里只产出建议。
  const HARVEST_SYSTEM = [
    '你是「积累句」起草器。用户刚完成一件事，要写一句「从这件事里带走了什么」。',
    '输入是这件事的名称。输出一句候选句：第一人称、30 字以内、具体不空洞、不要引号、不要前缀说明。',
    '如果实在写不出，输出空字符串。只输出这一句，不要任何解释。',
  ].join('\n')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/pet/harvest-draft',
    handler: async (req, res) => {
      const send = (code, obj) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(obj))
      }
      if (req.method !== 'POST') { send(405, { error: 'method-not-allowed' }); return }
      let body = ''
      req.on('data', (chunk) => { body += chunk; if (body.length > 8192) req.destroy() })
      await new Promise((resolve) => { req.on('end', resolve); req.on('close', resolve) })
      let payload
      try { payload = JSON.parse(body) } catch { send(400, { error: 'bad-json-body' }); return }
      const todoText = String(payload.todoText ?? '').slice(0, 200).trim()
      if (todoText === '') { send(400, { error: 'empty-todo' }); return }

      // 路由三级回退（与 /pet/distill 同范式，只是冷会话时直接借任意存活 agent）
      let target = null
      if (typeof config.provider === 'string' && typeof config.model === 'string' && config.provider !== '' && config.model !== '') {
        target = { provider: config.provider, model: config.model }
      }
      if (target === null && ctx.agents && typeof ctx.agents.list === 'function') {
        try {
          for (const agent of ctx.agents.list()) {
            const routed = agent?.session?.requestHeader?.()?.config
            if (routed && routed.provider && routed.model) { target = { provider: routed.provider, model: routed.model }; break }
          }
          if (target === null) {
            for (const agent of ctx.agents.list()) {
              if (agent?.options?.provider && agent?.options?.model) {
                target = { provider: agent.options.provider, model: agent.options.model }
                break
              }
            }
          }
        } catch { /* best-effort */ }
      }
      if (target === null) { send(400, { error: 'unrouted' }); return }

      const message = {
        id: crypto.randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: `刚完成：${todoText}` }],
        source: { kind: 'plugin', plugin: 'dsh-pet' },
      }
      try {
        const texts = new Map()
        for await (const chunk of ctx.llm.stream({
          provider: target.provider,
          model: target.model,
          system: HARVEST_SYSTEM,
          messages: [message],
          maxTokens: 160,
        })) {
          if (chunk.type === 'text-delta') texts.set(chunk.index, (texts.get(chunk.index) ?? '') + chunk.text)
        }
        const draft = [...texts.values()].join('').trim().replace(/^["「]|["」]$/g, '').slice(0, 60)
        send(200, { draft })
      } catch (error) {
        send(502, { error: 'stream-failed', detail: String(error?.message ?? error).slice(0, 300) })
      }
    },
  }), 'pet: harvest-draft route')


  // ---- TTS process: adopt a live instance, otherwise spawn + poll + kill on dispose ----
  ctx.effect(() => {
    let child = null
    let disposed = false
    ;(async () => {
      if (await ttsAlive()) {
        logger.info('[pet-tts] already live at :8377; external instance adopted, not managed')
        return
      }
      const logPath = join(SERVER_DIR, 'pet-tts-hosted.log')
      let fd
      try {
        fd = openSync(logPath, 'a')
      } catch (error) {
        logger.warn(`[pet-tts] cannot open log ${logPath}: ${error.message}; not started`)
        return
      }
      logger.info('[pet-tts] spawning python pet-tts-server.py (port 8377)')
      child = spawn('python', ['pet-tts-server.py'], {
        cwd: SERVER_DIR,
        env: { ...process.env },
        stdio: ['ignore', fd, fd],
        windowsHide: true,
      })
      closeSync(fd)
      child.on('error', (error) => logger.warn(`[pet-tts] spawn error: ${error.message}`))
      child.on('exit', (code, signal) => {
        child = null
        if (!disposed) logger.warn(`[pet-tts] exited unexpectedly (code=${code}, signal=${signal}); see ${logPath}`)
      })

      const deadline = Date.now() + STARTUP_WAIT_MS
      while (!disposed && child !== null && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        if (child !== null && (await ttsAlive())) {
          logger.info('[pet-tts] is up at :8377')
          return
        }
      }
      if (!disposed && child !== null) {
        logger.warn(`[pet-tts] probe not passing after ${STARTUP_WAIT_MS / 1000}s; see ${logPath}`)
      }
    })()

    return () => {
      disposed = true
      if (child !== null) {
        logger.info('[pet-tts] stopping managed process')
        try { child.kill() } catch {}
        child = null
      }
    }
  }, 'pet: tts process')
}
