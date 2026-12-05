// dsh-mcp-audit —— DSH 统一 MCP 工具调用审计插件
// 监听 tools/pre-execute + tools/result，对所有 mcp__* 工具调用落一份审计日志。
// 与 DMS 桥接器的「SQL 拦截」互补：桥接器挡危险操作，本插件做调用留痕（含结果摘要）。
//
// 挂载：cordis.patch.yml 里 - { id: mcp-audit, name: 'dsh-mcp-audit', config: {...} }
// config 可选：
//   logPath   审计日志路径，默认 ~/.dsh/mcp-audit.jsonl
//   logResult 是否记录结果摘要，默认 true
//   argsCap   参数摘要截断长度，默认 300
//   resultCap 结果摘要截断长度，默认 1000

import { appendFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const name = 'mcp-audit'

const MCP_PREFIX = /^mcp__/

/** 字符串摘要：截断，避免把大段内容整段写进审计。 */
function summarize(value, cap = 300) {
  try {
    const s = JSON.stringify(value)
    if (s === undefined) return ''
    if (s.length > cap) return `${s.slice(0, cap)}…(+${s.length - cap})`
    return s
  } catch {
    return String(value)
  }
}

/** 从结果对象提取可读文本（成功取 content 的 text 块，失败取 error 信息）。 */
function extractResultText(result) {
  if (!result) return ''
  if (result.isError) {
    try {
      const msg = result.error && typeof result.error === 'object'
        ? (result.error.message || JSON.stringify(result.error))
        : String(result.error)
      return `ERROR: ${msg}`
    } catch {
      return 'ERROR'
    }
  }
  try {
    const texts = []
    for (const block of result.content || []) {
      if (block && block.type === 'text' && block.text != null) texts.push(block.text)
    }
    return texts.join('\n')
  } catch {
    return ''
  }
}

export function apply(ctx, config = {}) {
  const logPath = config.logPath || path.join(os.homedir(), '.dsh', 'mcp-audit.jsonl')
  const logResult = config.logResult !== false
  const argsCap = config.argsCap || 300
  const resultCap = config.resultCap || 1000

  const isMcp = (toolName) => typeof toolName === 'string' && MCP_PREFIX.test(toolName)

  function write(entry) {
    try {
      appendFileSync(logPath, `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`)
    } catch {
      // 审计日志写失败绝不能阻塞工具调用，静默丢弃。
    }
  }

  // 调用前：记录工具名 + 参数摘要（waterfall，只观察、不拦截）
  ctx.on('tools/pre-execute', (exec, next) => {
    if (isMcp(exec.name)) {
      write({ phase: 'start', tool: exec.name, args: summarize(exec.arguments, argsCap) })
    }
    return next()
  })

  // 最终结果：记录成功/失败 + 结果摘要（emit，纯观察）
  ctx.on('tools/result', (exec, result) => {
    if (isMcp(exec.name)) {
      const entry = {
        phase: 'done',
        tool: exec.name,
        isError: result ? result.isError === true : false,
      }
      if (logResult) {
        const text = extractResultText(result)
        if (text) entry.result = summarize(text, resultCap)
      }
      write(entry)
    }
  })
}
