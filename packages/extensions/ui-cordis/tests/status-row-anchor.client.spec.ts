/**
 * Cordis definition row containment contract: the hidden screen-reader state
 * label is absolute, so the card root must anchor it. Without the anchor the
 * label can escape a scroll viewport and extend an ancestor's scroll height.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(
  fileURLToPath(new URL('../src/client/CordisDefineRow.module.css', import.meta.url)),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, ' ')

function declarations(selector: string): string[] {
  const rule = new RegExp(`(?:^|\\})\\s*\\${selector}\\s*\\{([^{}]*)\\}`).exec(css)
  if (rule === null) throw new Error(`CordisDefineRow.module.css has no \`${selector}\` rule`)
  return (rule[1] ?? '').split(';').map(part => part.trim()).filter(Boolean)
}

describe('CordisDefineRow.module.css containment', () => {
  it('anchors the hidden state label to the card root', () => {
    expect(declarations('.card')).toContain('position: relative')
  })
})
