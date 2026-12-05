/** Deterministic text-only adapter for the real media-display tool journey. */
import type { Context } from '@deepseek-ai/cordis'
import { CallId, LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'

export const requests: string[][] = []
class TextOnlyAdapter extends LlmAdapter {
  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const types = options.messages.flatMap(message => message.content.map(block => block.type))
    requests.push(types)
    if (types.includes('image') || types.includes('video')) throw new Error('Display media reached a text-only model')
    const lastPrompt = options.messages.findLastIndex(message => message.source.kind === 'user')
    const prompt = options.messages[lastPrompt]?.content.find(block => block.type === 'text')
    const hasResult = options.messages.slice(lastPrompt + 1).some(message => message.source.kind === 'tool')
    if (prompt?.type === 'text' && prompt.text === 'show media' && !hasResult) {
      for (const [index, name, file] of [[0, 'show_image', 'shown.png'], [1, 'show_video', 'shown.mp4']] as const) {
        const id = CallId(`display-${index}`)
        const args = JSON.stringify({ file_path: file })
        yield { type: 'block-start', index, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index, id, name, argumentsDelta: args }
        yield { type: 'block-end', index, block: { type: 'tool-call', id, name, arguments: args } }
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'Text accepted.' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Text accepted.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
export const name = 'media-display-model'
export const inject = ['llm']
export function apply(ctx: Context): void {
  ctx.llm.registerAdapter(['media-display'], new TextOnlyAdapter())
}
