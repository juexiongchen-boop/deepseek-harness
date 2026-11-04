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
 * Fence-vocabulary guidance for the renderers registered in ui-primitives
 * (HtmlArtifactBlock + settle-time modularize). Without this section the model
 * guesses fence names: a ```html fence renders as inert source code (the page
 * never runs), and ###-only prose never regroups into module cards, so both
 * features look "missing" even though the renderers are live.
 */
const FENCE_PROTOCOL_PROMPT = 'Chat rendering protocol: (1) To run an HTML page inline in the chat, output the complete document in a ```artifact fence — a ```html fence renders as source code only and never executes. (2) Structure multi-part answers with ## level-2 headings: two or more ## sections render as separate module cards, while ### headings never create cards. Top-level GFM tables, code fences, and conclusion lists (3+ items introduced by 要点/结论/总结/关键 wording) also become standalone cards; short answers stay plain prose. (3) For dashboard-style cards use a ```ui fence whose payload is a JSON array of whitelisted modules (Verdict/Alert/KeyPoints/StatRow/Progress/Timeline).'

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
  ctx.systemPrompt.section({
    name: 'ui:deliverable-fence-protocol',
    order: 192,
    text: FENCE_PROTOCOL_PROMPT,
  })
}
