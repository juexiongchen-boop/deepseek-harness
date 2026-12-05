/**
 * Chat status-row containment contract. The 1px screen-reader labels are
 * absolutely positioned; their row root must establish the containing block so
 * they cannot escape a bounded process-detail viewport and inflate the outer
 * chat scroll height.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

function read(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')
}

const reasoningCss = read('../src/client/chat/ReasoningRow.module.css')
const actionsCss = read('../src/client/chat/MessageIconActions.module.css')

function declarations(source: string, selector: string): string[] {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const rule = new RegExp(`(?:^|\\})\\s*\\${selector}\\s*\\{([^{}]*)\\}`).exec(withoutComments)
  if (rule === null) throw new Error(`no \`${selector}\` rule`)
  return (rule[1] ?? '').split(';').map(part => part.trim()).filter(Boolean)
}

describe('chat status-row containment anchors', () => {
  it('pins the reasoning row status label to the row root', () => {
    expect(declarations(reasoningCss, '.root')).toContain('position: relative')
  })

  it('pins the action-bar unavailable explanation to the actions root', () => {
    expect(declarations(actionsCss, '.actions')).toContain('position: relative')
  })
})
