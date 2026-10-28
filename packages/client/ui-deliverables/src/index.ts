/**
 * Deliverables plugin, node half. Registers the response-format guidance that
 * lets the browser half recognize final-response file references. The browser
 * half ships via exports["./client"], discovered through the package.json
 * dsh.client declaration.
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'

/** Services required for the model guidance paired with the browser renderer. */
export const inject = ['systemPrompt']

/** Stable final-response guidance owned by the matching renderer. */
const FILE_REFERENCE_PROMPT = 'When you successfully create or modify files, mention the primary outputs in your final response. '
  + 'To make those and any other changed-file references clickable in Web, format them as Markdown inline code using the exact file-tool path, or a basename when unique among the files changed in that turn.'

/** Generation boundary for presentable artifacts, kept separate from file links. */
const FINAL_ARTIFACT_PROMPT = 'Intermediate process updates must use plain text only: do not display Mermaid diagrams, HTML artifact pages, or ui html modules while working. You may create, edit, read, and validate HTML files as process actions. Only your final response may present complete Mermaid diagrams and runnable HTML artifacts. Show deliverables only after their fences are closed and content is complete, and preserve all completed versions in original order. Ordinary HTML code examples are not automatically runnable deliverables.'

/**
 * Register model guidance for the file-reference renderer shipped by this package.
 * @param ctx - host context carrying the system-prompt registry.
 */
export function apply(ctx: Context): void {
  ctx.systemPrompt.section({
    name: 'ui:deliverable-file-references',
    order: 190,
    text: FILE_REFERENCE_PROMPT,
  })
  ctx.systemPrompt.section({
    name: 'ui:deliverable-final-artifacts',
    order: 191,
    text: FINAL_ARTIFACT_PROMPT,
  })
}
