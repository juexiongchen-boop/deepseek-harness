/** Node-half coverage for the model guidance paired with Web file references. */

import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { apply, inject } from '../src/index.ts'

let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
})

describe('ui-deliverables node plugin', () => {
  it('registers final-response file-reference guidance only while mounted', async () => {
    ctx = new Context()
    await ctx.plugin(SystemPrompt, { persona: '' })
    const mounted = ctx.plugin({ apply, inject })
    await mounted.await()

    const section = (await ctx.systemPrompt.assemble()).sections
      .find(entry => entry.name === 'ui:deliverable-file-references')
    expect(section?.text).toMatchInlineSnapshot('"When you successfully create or modify files, mention the primary outputs in your final response. To make those and any other changed-file references clickable in Web, format them as Markdown inline code using the exact file-tool path, or a basename when unique among the files changed in that turn."')

    await mounted.dispose()
    expect((await ctx.systemPrompt.assemble()).sections
      .some(entry => entry.name === 'ui:deliverable-file-references')).toBe(false)
  })

  it('registers final-artifact generation boundaries and removes them on dispose', async () => {
    ctx = new Context()
    await ctx.plugin(SystemPrompt, { persona: '' })
    const mounted = ctx.plugin({ apply, inject })
    await mounted.await()

    const sections = (await ctx.systemPrompt.assemble()).sections
    const section = sections.find(entry => entry.name === 'ui:deliverable-final-artifacts')
    expect(sections.findIndex(entry => entry.name === 'ui:deliverable-final-artifacts'))
      .toBeGreaterThan(sections.findIndex(entry => entry.name === 'ui:deliverable-file-references'))
    expect(section?.text).toContain('Intermediate process updates must use plain text only')
    expect(section?.text).toContain('create, edit, read, and validate HTML files as process actions')
    expect(section?.text).toContain('Only your final response may present complete Mermaid diagrams and runnable HTML artifacts')
    expect(section?.text).toContain('fences are closed and content is complete')
    expect(section?.text).toContain('preserve all completed versions in original order')
    expect(section?.text).toContain('Ordinary HTML code examples are not automatically runnable deliverables')

    await mounted.dispose()
    expect((await ctx.systemPrompt.assemble()).sections
      .some(entry => entry.name === 'ui:deliverable-final-artifacts')).toBe(false)
  })

  it('registers fence-protocol guidance after the artifact boundaries and removes it on dispose', async () => {
    ctx = new Context()
    await ctx.plugin(SystemPrompt, { persona: '' })
    const mounted = ctx.plugin({ apply, inject })
    await mounted.await()

    const sections = (await ctx.systemPrompt.assemble()).sections
    const section = sections.find(entry => entry.name === 'ui:deliverable-fence-protocol')
    expect(sections.findIndex(entry => entry.name === 'ui:deliverable-fence-protocol'))
      .toBeGreaterThan(sections.findIndex(entry => entry.name === 'ui:deliverable-final-artifacts'))
    expect(section?.text).toContain('```artifact fence')
    expect(section?.text).toContain('```html fence renders as source code only')
    expect(section?.text).toContain('## level-2 headings')
    expect(section?.text).toContain('### headings never create cards')
    expect(section?.text).toContain('```ui fence')

    await mounted.dispose()
    expect((await ctx.systemPrompt.assemble()).sections
      .some(entry => entry.name === 'ui:deliverable-fence-protocol')).toBe(false)
  })
})
