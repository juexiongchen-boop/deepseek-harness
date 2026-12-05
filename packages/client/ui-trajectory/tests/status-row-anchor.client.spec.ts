/**
 * Trajectory history-row containment contract. The live-region label inside the
 * load button is absolute; the button must anchor it so virtual scrolling never
 * inherits a phantom overflow tail from a preceding row.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(
  fileURLToPath(new URL('../src/client/TrajectoryTable.module.css', import.meta.url)),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, ' ')

function declarations(selector: string): string[] {
  const rule = new RegExp(`(?:^|\\})\\s*\\${selector}\\s*\\{([^{}]*)\\}`).exec(css)
  if (rule === null) throw new Error(`TrajectoryTable.module.css has no \`${selector}\` rule`)
  return (rule[1] ?? '').split(';').map(part => part.trim()).filter(Boolean)
}

describe('TrajectoryTable.module.css containment', () => {
  it('anchors the history-loading live region to the button', () => {
    expect(declarations('.historyLoadButton')).toContain('position: relative')
  })
})
