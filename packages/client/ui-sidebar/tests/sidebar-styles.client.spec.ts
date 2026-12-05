/** Sidebar shell style contracts shared with its slot-owned controls. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/SidebarRoot.module.css', import.meta.url)), 'utf8')

/**
 * Declarations of one exact selector, keyed by property.
 * @param selector - exact selector text.
 * @returns the normalized declarations, or undefined when absent.
 */
function declarations(selector: string): Map<string, string> | undefined {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
  for (const [, selectorList = '', body = ''] of withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectorList.split(',').map(value => value.trim()).includes(selector)) continue
    const found = new Map<string, string>()
    for (const part of body.split(';')) {
      const colon = part.indexOf(':')
      if (colon === -1) continue
      found.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim().replace(/\s+/g, ' '))
    }
    return found
  }
  return undefined
}

describe('SidebarRoot.module.css', () => {
  it('shares and cancels the content column trailing padding structurally', () => {
    const root = declarations('.root')
    expect(root?.get('--dsh-sidebar-inline-padding')).toBe('12px')
    expect(root?.get('padding')).toBe('6px 0')
    expect(declarations('.contentColumn')?.get('padding')).toBe('0 var(--dsh-sidebar-inline-padding)')
    expect(declarations('.regionArea')?.get('margin-left')).toBe('-4px')
    expect(declarations('.regionArea')?.get('padding-left')).toBe('4px')
    expect(declarations('.regionArea')?.get('margin-right')).toBe(
      'calc(-1 * var(--dsh-sidebar-inline-padding))',
    )
  })

  it('folds the content column with a fade and display:none settle', () => {
    expect(declarations('.fading .contentColumn')?.get('transition')).toBe(
      'opacity 150ms var(--ds-ease-in-out)',
    )
    expect(declarations('.contentHidden')?.get('display')).toBe('none')
    expect(declarations('.contentColumn:not(.contentHidden)')?.get('animation')).toBe(
      'wide-in 200ms var(--ds-ease-in-out)',
    )
    expect(css).toMatch(/@keyframes wide-in\s*\{\s*from\s*\{\s*opacity: 0;\s*}\s*}/)
  })

  it('pins the icon rail geometry and the live clock', () => {
    expect(declarations('.railColumn')?.get('width')).toBe('44px')
    expect(declarations('.workbenchRail')?.get('max-height')).toBe('50%')
    expect(declarations('.clock')?.get('flex')).toBe('1')
    expect(declarations('.clockTime')?.get('font-variant-numeric')).toBe('tabular-nums')
  })
})
