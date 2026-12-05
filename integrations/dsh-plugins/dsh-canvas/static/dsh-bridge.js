/* dsh-canvas host bridge: adapts the Cowart widget frontend (window.cowartMcp /
   window.openai contract) to the DeepSeek Harness Web GUI. Classic script,
   loaded before the app module so the bridge exists at first use. */
(() => {
  'use strict'

  const params = new URLSearchParams(window.location.search)
  const sessionId = params.get('sessionId') || ''
  const projectDir = params.get('projectDir') || ''
  const canvasDir = params.get('canvasDir') || ''
  const title = params.get('title') || 'DSH Canvas'

  const toolOutput = {
    projectDir,
    canvasDir,
    title,
    rendering: 'dsh-canvas',
    preferredDisplayMode: 'fullscreen',
  }

  const hostCapabilities = { message: { image: true } }

  function publishGlobals() {
    window.openai = Object.assign(window.openai || {}, {
      toolOutput,
      hostCapabilities,
      displayMode: 'fullscreen',
      availableDisplayModes: ['fullscreen'],
    })
    window.dispatchEvent(new CustomEvent('openai:set_globals', {
      detail: { globals: window.openai },
    }))
  }

  async function callServerTool(request, options = {}) {
    const name = request && request.name
    const args = (request && request.arguments) || {}
    let response
    try {
      response = await window.fetch(`/canvas/api/tool/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(args),
        signal: options.signal,
      })
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: `画布服务不可达：${error instanceof Error ? error.message : String(error)}` }] }
    }
    const result = await response.json().catch(() => null)
    if (!response.ok || result === null) {
      const message = result && typeof result.error === 'string'
        ? result.error
        : `Canvas tool ${name} failed with HTTP ${response.status}.`
      return { isError: true, content: [{ type: 'text', text: message }] }
    }
    return result
  }

  function promptFromMessage(message) {
    if (typeof message === 'string') return message
    if (message && message.prompt) return String(message.prompt)
    if (message && typeof message.content === 'string') return message.content
    return ''
  }

  function contentFromMessage(message, prompt) {
    const raw = message && Array.isArray(message.content)
      ? message.content
      : [{ type: 'text', text: prompt }]
    return raw.map((part) => {
      if (part && part.type === 'image') {
        return {
          type: 'image',
          mediaType: part.mediaType || part.mimeType || 'image/png',
          data: String(part.data || ''),
          ...(part.name ? { name: String(part.name) } : {}),
        }
      }
      return { type: 'text', text: String(part && part.text !== undefined ? part.text : '') }
    })
  }

  async function sendFollowUpMessage(message) {
    const prompt = promptFromMessage(message)
    if (!prompt) throw new Error('Missing follow-up prompt.')
    if (!sessionId) {
      throw new Error('当前画布没有关联的 DSH 会话（缺少 sessionId）。请关闭后从侧边栏的「画布」按钮重新打开。')
    }
    const rpcId = window.crypto && typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`
    const response = await window.fetch('/api/session.prompt', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request',
        rpcId,
        method: 'session.prompt',
        payload: {
          sessionId,
          mode: 'queue',
          content: contentFromMessage(message, prompt),
          clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      }),
    })
    const envelope = await response.json().catch(() => null)
    if (!response.ok || !envelope || !envelope.result) {
      throw new Error(`DSH 会话消息发送失败（HTTP ${response.status}）。`)
    }
    if (envelope.result.ok !== true) {
      const error = envelope.result.error || {}
      throw new Error(error.message || 'DSH 会话拒绝了画布消息。')
    }
    return envelope.result.value || {}
  }

  window.cowartMcp = {
    callServerTool,
    sendFollowUpMessage,
    getHostCapabilities: () => hostCapabilities,
  }

  publishGlobals()
})()
