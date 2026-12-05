/**
 * Auxiliary single-shot LLM helpers shared by the summarizer and the distiller.
 *
 * @module @deepseek-ai/dsh-shared-context/aux-llm
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'

/** Concatenate the text blocks of one message. */
export function textOf(content: readonly ContentBlock[]): string {
  return content
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('')
}

/** Build a plain-text transcript of one session's human and assistant turns. */
export function extractConversationText(session: Session): string {
  return extractConversationTextFromEvents(session.events)
}

/** Build a plain-text transcript from an event slice (used for incremental distillation). */
export function extractConversationTextFromEvents(events: readonly Session['events'][number][]): string {
  const lines: string[] = []
  for (const event of events) {
    if (event.type === 'user/message') {
      if (event.data.source.kind !== 'user') continue
      const text = textOf(event.data.content)
      if (text.trim() !== '') lines.push(`User: ${text}`)
    } else if (event.type === 'assistant/message') {
      const text = textOf(event.data.message.content)
      if (text.trim() !== '') lines.push(`Assistant: ${text}`)
    }
  }
  return lines.join('\n\n')
}

/** Resolve a provider/model target for an auxiliary LLM call, or undefined. */
export function resolveAuxTarget(
  agent: Agent,
  provider: string,
  model: string,
): { provider: string; model: string } | undefined {
  if (provider !== '' && model !== '') {
    return { provider, model }
  }
  const routed = agent.session.requestHeader()?.config
  if (routed !== undefined && routed.provider.length > 0 && routed.model.length > 0) {
    return { provider: routed.provider, model: routed.model }
  }
  if (agent.options.provider !== undefined && agent.options.provider.length > 0
    && agent.options.model !== undefined && agent.options.model.length > 0) {
    return { provider: agent.options.provider, model: agent.options.model }
  }
  return undefined
}

/** Run one auxiliary single-shot LLM call and return its text, or undefined on failure. */
export async function runAuxCompletion(
  ctx: Context,
  sessionId: SessionId | undefined,
  target: { provider: string; model: string },
  prompt: string,
  maxTokens: number,
): Promise<string | undefined> {
  const messages = [createUserMessage({
    content: [{ type: 'text', text: prompt }],
    source: { kind: 'plugin', plugin: 'shared-context' },
  })]
  const options: GenerateOptions = {
    provider: target.provider,
    model: target.model,
    messages,
    maxTokens,
    ...sessionId === undefined ? {} : { sessionId },
  }
  const assembler = new BlockAssembler()
  for await (const chunk of ctx.llm.stream(options)) assembler.push(chunk)
  const finishKind = assembler.finish.kind
  if (finishKind === 'error' || finishKind === 'aborted' || finishKind === 'max-tokens') return undefined
  const text = assembler.blocks()
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('\n')
  return text.trim() === '' ? undefined : text
}
