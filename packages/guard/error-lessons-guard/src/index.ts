/**
 * Error-lessons guard: point-of-action reminders for pitfalls already
 * distilled into the global error whiteboard's lessons table
 * (`~/.dsh/errors.db`, CLI `errors.mjs`). The stable-layer LESSONS.md tells
 * the model the rules up front; this guard fires exactly when a tool call is
 * about to repeat a known mistake, so the lesson lands at the moment it
 * matters.
 *
 * Batch one is advisory only: it never vetoes, never rewrites, and warns at
 * most once per rule per agent (a new conversation gets a fresh reminder).
 * The warning rides the post-execute decision's `additionalContexts`, the
 * same delivery as `repeat-tool-reminder`.
 *
 * @module @deepseek-ai/dsh-error-lessons-guard
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { MessageSource } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { PostToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'

export const name = 'error-lessons-guard'

/**
 * Plugin config. `rules` selects rule ids; empty enables the whole batch.
 * Unknown ids fail loud at load time — a typo must not silently disable a
 * guard the operator believes is active.
 */
export interface Config {
  /** Master switch (default true). */
  enabled?: boolean
  /** Rule ids to enable; empty means every built-in rule. */
  rules?: string[]
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  rules: z.array(z.string()).default([]),
})

/** The `{kind:'plugin'}` source stamped on every warning this guard injects. */
const PLUGIN_SOURCE: MessageSource = { kind: 'plugin', plugin: 'error-lessons-guard' }

/** One pitfall rule: which tools it watches, when it fires, what it says. */
interface Rule {
  /** Stable identifier used by config selection and warning summaries. */
  readonly id: string
  /** Lesson title in the whiteboard, for cross-reference. */
  readonly lesson: string
  /** Tool names this rule inspects. */
  readonly tools: readonly string[]
  /** Whether the call's arguments trip the rule. */
  readonly matches: (args: Record<string, unknown>) => boolean
  /** The reminder text delivered when the rule trips. */
  readonly advice: string
}

function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  return typeof value === 'string' ? value : ''
}

const RULES: readonly Rule[] = [
  {
    id: 'pwsh-tilde-path',
    lesson: 'pwsh 调用原生命令禁止用 ~ 路径',
    tools: ['pwsh'],
    matches: args => /(^|[\s"'])~[\\/]/.test(stringArg(args, 'command')),
    advice: 'pwsh（Windows PowerShell 5.1）不会把原生命令参数里的 ~ 展开成用户目录，'
      + '会报 MODULE_NOT_FOUND / 路径不存在。改用 $env:USERPROFILE 拼接绝对路径。',
  },
  {
    id: 'pwsh-andand',
    lesson: 'Windows PowerShell 5.1 无 && 连接符',
    tools: ['pwsh'],
    matches: args => stringArg(args, 'command').includes('&&'),
    advice: 'Windows PowerShell 5.1 不支持 && 连接符（&& 是 PS7+ 语法），会整句解析失败。'
      + '用 ; 连接，或拆成两条命令分次执行。',
  },
  {
    id: 'ps-write-bom',
    lesson: 'PS 5.1 Set-Content/Out-File -Encoding UTF8 会写入 BOM',
    tools: ['pwsh'],
    matches: args => /(Set-Content|Out-File)\b[^|;]*-Encoding\s+UTF8/i.test(stringArg(args, 'command')),
    advice: 'Windows PowerShell 5.1 的 -Encoding UTF8 会写入带 BOM 的 UTF-8，'
      + '下游 .mjs/JSON/工具链读文件可能出错。改用 [IO.File]::WriteAllText 或 utf8NoBOM 等价方式。',
  },
  {
    id: 'ps1-non-ascii',
    lesson: '落盘的 .ps1 脚本必须保持纯 ASCII',
    tools: ['write', 'edit'],
    matches: (args) => {
      const path = stringArg(args, 'file_path')
      if (!/\.ps1$/i.test(path)) return false
      const body = stringArg(args, 'content') + stringArg(args, 'new_string')
      return /[^\x00-\x7F]/.test(body)
    },
    advice: 'Windows PowerShell 5.1 会把无 BOM 的 UTF-8 .ps1 读成 GBK：中文乱码，且曾导致脚本逻辑静默失效。'
      + '.ps1 保持纯 ASCII（中文提示挪到注释外的 echo 也避免），或显式带 BOM 写入。',
  },
  {
    id: 'inline-quoting',
    lesson: 'pwsh 内联引号脚本易翻车',
    tools: ['pwsh'],
    matches: args => /(node\s+-e|python\s+-c)\s*["']/.test(stringArg(args, 'command')),
    advice: 'pwsh 命令行里内联 node -e / python -c 的引号转义极易出错（双层转义）。'
      + '把脚本落盘成临时 .mjs/.py 文件再执行，用完删除。',
  },
  {
    id: 'excel-write-lock',
    lesson: '覆写 Excel/CSV 前先探测文件锁',
    tools: ['write'],
    matches: args => /\.(xlsx|xlsm|csv)$/i.test(stringArg(args, 'file_path')),
    advice: '覆写 Excel/CSV 前先用低成本方式探测文件锁（如以追加模式尝试打开）：'
      + '文件被 Excel 占用时覆写会 EBUSY，且半截写可能损坏用户数据。被占用时先告知用户。',
  },
]

/**
 * Install the guard's post-execute listener.
 * @param ctx - plugin context; the listener is scoped to it and disposed with it.
 * @param config - validated {@link Config}.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.enabled === false) return
  const selected = config.rules as string[]
  const known = new Map(RULES.map(rule => [rule.id, rule]))
  for (const id of selected) {
    if (!known.has(id)) {
      throw new Error(`error-lessons-guard: unknown rule id "${id}" — known: ${[...known.keys()].join(', ')}`)
    }
  }
  const active = RULES.filter(rule => selected.length === 0 || selected.includes(rule.id))

  /** Rules already fired for one agent: at most one warning per rule per conversation. */
  const fired = new WeakMap<Agent, Set<string>>()

  /** Collect the warnings tripped by one call (several rules may match at once). */
  function observe(exec: ToolExecution): UserMessage[] {
    if (exec.agent === undefined) return []
    let seen = fired.get(exec.agent)
    const warnings: UserMessage[] = []
    for (const rule of active) {
      if (seen?.has(rule.id) === true) continue
      if (!rule.tools.includes(exec.name)) continue
      if (!rule.matches(exec.arguments as Record<string, unknown>)) continue
      if (seen === undefined) {
        seen = new Set()
        fired.set(exec.agent, seen)
      }
      seen.add(rule.id)
      warnings.push(createUserMessage({
        content: [{
          type: 'text',
          text: `错题守卫提醒（${rule.lesson}）：${rule.advice}\n`
            + `—— 此提醒来自全局错题库教训「${rule.lesson}」，本次会话不再重复提醒该条。`,
        }],
        source: { ...PLUGIN_SOURCE, form: 'notice', summary: rule.id },
      }))
    }
    return warnings
  }

  // Observe-and-enrich, never veto: the warning folds onto whatever the
  // downstream decision returns, so a blocked call still gets the reminder.
  ctx.on('tools/post-execute', async (exec, _result, next): Promise<PostToolDecision> => {
    const warnings = observe(exec)
    const downstream = await next()
    if (warnings.length === 0) return downstream
    if (downstream.kind === 'block') {
      return {
        kind: 'block',
        feedback: downstream.feedback,
        additionalContexts: [...warnings, ...downstream.additionalContexts ?? []],
      }
    }
    return { ...downstream, additionalContexts: [...warnings, ...downstream.additionalContexts ?? []] }
  })
}
