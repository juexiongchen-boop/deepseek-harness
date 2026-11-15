// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrefsSchema } from '../src/config.ts'
import { SIDEBAR_PREFS_DEFAULTS, type SidebarPrefs } from '../src/prefs-shared.ts'
import { parsePrefs } from '../src/client/prefs.ts'
import { createSidebarStore, togglePanel } from '../src/client/state.ts'

const AUTO_OPEN_KEYS = ['openByDefault', 'autoOpenSubagent', 'autoOpenJobs'] as const

function prefsWith(overrides: Partial<SidebarPrefs> = {}): SidebarPrefs {
  return { ...SIDEBAR_PREFS_DEFAULTS, ...overrides }
}

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  setViewportWidth(1280)
})

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

describe('sidebar automatic-open defaults', () => {
  it('defaults all three automatic-open preferences to false in constants, schema, and client parsing', () => {
    const schemaDefaults = PrefsSchema({} as SidebarPrefs)
    const parsedDefaults = parsePrefs({})

    for (const key of AUTO_OPEN_KEYS) {
      expect(SIDEBAR_PREFS_DEFAULTS[key]).toBe(false)
      expect(schemaDefaults[key]).toBe(false)
      expect(parsedDefaults[key]).toBe(false)
    }
  })

  it('keeps explicit true values effective, including opening a new wide-screen session', () => {
    const explicit = { openByDefault: true, autoOpenSubagent: true, autoOpenJobs: true }
    expect(PrefsSchema({ ...SIDEBAR_PREFS_DEFAULTS, ...explicit })).toMatchObject(explicit)
    expect(parsePrefs(explicit)).toMatchObject(explicit)

    const store = createSidebarStore()
    store.setPrefs(prefsWith(explicit))
    store.setSession('explicit-opt-in')
    expect(store.getSnapshot().state?.panelOpen).toBe(true)
  })

  it('starts a brand-new session closed with the default preferences', () => {
    const store = createSidebarStore()
    store.setSession('brand-new')
    expect(store.getSnapshot().state?.panelOpen).toBe(false)
  })

  it('keeps a new narrow-screen session closed even when openByDefault is explicitly true', () => {
    setViewportWidth(767)
    const store = createSidebarStore()
    store.setPrefs(prefsWith({ openByDefault: true }))
    store.setSession('narrow-new')
    expect(store.getSnapshot().state?.panelOpen).toBe(false)

    setViewportWidth(768)
    store.setSession('wide-explicit')
    expect(store.getSnapshot().state?.panelOpen).toBe(true)
  })

  it('preserves explicit manual opening', () => {
    const store = createSidebarStore()
    store.setSession('manual-open')
    expect(store.getSnapshot().state?.panelOpen).toBe(false)
    store.reduce(togglePanel)
    expect(store.getSnapshot().state?.panelOpen).toBe(true)
  })

  it('keeps A/B session toggles isolated across switches and restores both after a refresh', () => {
    const store = createSidebarStore()
    store.setSession('session-a')
    store.reduce(togglePanel)
    expect(store.getSnapshot().state?.panelOpen).toBe(true)

    store.setSession('session-b')
    expect(store.getSnapshot().state?.panelOpen).toBe(false)
    store.reduce(togglePanel)
    store.reduce(togglePanel)
    expect(store.getSnapshot().state?.panelOpen).toBe(false)

    store.setSession('session-a')
    expect(store.getSnapshot().state?.panelOpen).toBe(true)
    store.setSession('session-b')
    expect(store.getSnapshot().state?.panelOpen).toBe(false)
    store.setSession('session-a')
    expect(store.getSnapshot().state?.panelOpen).toBe(true)

    vi.advanceTimersByTime(200)
    expect(localStorage.getItem('dsh-sidebar:v1:session-a')).not.toBeNull()
    expect(localStorage.getItem('dsh-sidebar:v1:session-b')).not.toBeNull()

    const afterRefresh = createSidebarStore()
    afterRefresh.setSession('session-b')
    expect(afterRefresh.getSnapshot().state?.panelOpen).toBe(false)
    afterRefresh.setSession('session-a')
    expect(afterRefresh.getSnapshot().state?.panelOpen).toBe(true)
  })
})
