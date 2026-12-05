// @vitest-environment jsdom
/**
 * createLayoutStore unit account: init shape, the action write set (clamp
 * inside actions), and selective browser persistence. Only the sidebar's
 * deliberate width/open preference survives; every transient panel stays
 * session-local. Uses the test-sanctioned path: factory self-call + .create()
 * gives the real engine instance (same create path as production).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayoutStore } from '@deepseek-ai/dsh-client-ui-layout/src/client/stores.ts'
import {
  DETAILS_DEFAULT, DETAILS_MAX, DETAILS_MIN,
  SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN,
  SIDEPANEL_DEFAULT, SIDEPANEL_MAX, SIDEPANEL_MIN,
} from '@deepseek-ai/dsh-client-ui-layout/src/client/columns.ts'

const PERSIST_KEY = 'dsh.layout.sidebar.v1'

beforeEach(() => { localStorage.clear() })
afterEach(() => { vi.restoreAllMocks() })

describe('createLayoutStore', () => {
  it('initializes the sidebar at its default width, details closed, wide viewport assumed', () => {
    const { store } = createLayoutStore().create()
    expect(store.getSnapshot()).toEqual({ sidebar: SIDEBAR_DEFAULT, details: 0, sidepanel: 0, narrow: false, narrowExpanded: false })
  })

  it('each create() is an independent instance (factory is not a singleton)', () => {
    const a = createLayoutStore().create()
    const b = createLayoutStore().create()
    a.actions.setSidebar(400)
    expect(b.store.getSnapshot().sidebar).toBe(SIDEBAR_DEFAULT)
  })

  it('setSidebar/setDetails clamp into the contract ranges', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setSidebar(1)
    expect(store.getSnapshot().sidebar).toBe(SIDEBAR_MIN)
    actions.setSidebar(9999)
    expect(store.getSnapshot().sidebar).toBe(SIDEBAR_MAX)
    actions.setDetails(1)
    expect(store.getSnapshot().details).toBe(DETAILS_MIN)
    actions.setDetails(9999)
    expect(store.getSnapshot().details).toBe(DETAILS_MAX)
  })

  it('toggleSidebar flips closed <-> contract default (drag width forgotten)', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setSidebar(400)
    actions.toggleSidebar()
    expect(store.getSnapshot().sidebar).toBe(0)
    actions.toggleSidebar()
    expect(store.getSnapshot().sidebar).toBe(SIDEBAR_DEFAULT)
  })

  it('narrow toggleSidebar flips only the re-expand override; the width preference survives', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setSidebar(400)
    actions.setNarrow(true)
    actions.toggleSidebar()
    expect(store.getSnapshot()).toEqual({ sidebar: 400, details: 0, sidepanel: 0, narrow: true, narrowExpanded: true })
    actions.toggleSidebar()
    expect(store.getSnapshot().narrowExpanded).toBe(false)
    expect(store.getSnapshot().sidebar).toBe(400)
  })

  it('crossing the breakpoint drops the override; a same-value setNarrow keeps it', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setNarrow(true)
    actions.toggleSidebar()
    expect(store.getSnapshot().narrowExpanded).toBe(true)
    actions.setNarrow(true)
    expect(store.getSnapshot().narrowExpanded).toBe(true)
    actions.setNarrow(false)
    expect(store.getSnapshot()).toMatchObject({ narrow: false, narrowExpanded: false })
    actions.setNarrow(true)
    expect(store.getSnapshot().narrowExpanded).toBe(false)
  })

  it('openDetails uses the contract default, preserves an open width, and closeDetails zeroes', () => {
    const { store, actions } = createLayoutStore().create()
    actions.openDetails()
    expect(store.getSnapshot().details).toBe(DETAILS_DEFAULT)
    actions.setDetails(500)
    actions.openDetails()
    expect(store.getSnapshot().details).toBe(500)
    actions.closeDetails()
    expect(store.getSnapshot().details).toBe(0)
  })

  it('sidepanel mirrors the details contract: default open, clamped drag, toggle and close', () => {
    const { store, actions } = createLayoutStore().create()
    actions.openSidepanel()
    expect(store.getSnapshot().sidepanel).toBe(SIDEPANEL_DEFAULT)
    actions.setSidepanel(1)
    expect(store.getSnapshot().sidepanel).toBe(SIDEPANEL_MIN)
    actions.setSidepanel(99999)
    expect(store.getSnapshot().sidepanel).toBe(SIDEPANEL_MAX)
    actions.openSidepanel() // preserves an open width
    expect(store.getSnapshot().sidepanel).toBe(SIDEPANEL_MAX)
    actions.toggleSidepanel()
    expect(store.getSnapshot().sidepanel).toBe(0)
    actions.toggleSidepanel()
    expect(store.getSnapshot().sidepanel).toBe(SIDEPANEL_DEFAULT)
    actions.closeSidepanel()
    expect(store.getSnapshot().sidepanel).toBe(0)
  })

  it('persists only the deliberate sidebar preference across store instances', () => {
    const first = createLayoutStore().create()
    first.actions.setSidebar(400)
    first.actions.openDetails()
    first.actions.setDetails(500)
    first.actions.openSidepanel()
    first.actions.setNarrow(true)
    first.actions.toggleSidebar()
    expect(localStorage.getItem(PERSIST_KEY)).toBe('400')
    expect(localStorage).toHaveLength(1)

    const second = createLayoutStore().create()
    expect(second.store.getSnapshot()).toEqual({
      sidebar: 400,
      details: 0,
      sidepanel: 0,
      narrow: false,
      narrowExpanded: false,
    })
  })

  it('restores both closed and explicitly reopened sidebar preferences', () => {
    const first = createLayoutStore().create()
    first.actions.toggleSidebar()
    expect(localStorage.getItem(PERSIST_KEY)).toBe('0')
    const closed = createLayoutStore().create()
    expect(closed.store.getSnapshot().sidebar).toBe(0)

    closed.actions.toggleSidebar()
    expect(localStorage.getItem(PERSIST_KEY)).toBe(String(SIDEBAR_DEFAULT))
    const reopened = createLayoutStore().create()
    expect(reopened.store.getSnapshot().sidebar).toBe(SIDEBAR_DEFAULT)
  })

  it.each(['{', 'null', 'true', '"313"', '-1', String(SIDEBAR_MIN - 1), String(SIDEBAR_MAX + 1), '313.5'])(
    'falls back to the default for malformed or out-of-contract storage: %s',
    (stored) => {
      localStorage.setItem(PERSIST_KEY, stored)
      const { store } = createLayoutStore().create()
      expect(store.getSnapshot().sidebar).toBe(SIDEBAR_DEFAULT)
    },
  )

  it('keeps in-memory controls working when storage reads and writes fail', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError') })
    const instance = createLayoutStore().create()
    expect(instance.store.getSnapshot().sidebar).toBe(SIDEBAR_DEFAULT)
    expect(() => { instance.actions.toggleSidebar() }).not.toThrow()
    expect(instance.store.getSnapshot().sidebar).toBe(0)
  })

  it('clearPersisted removes only this feature key and restores a clean default next time', () => {
    localStorage.setItem('dsh.unrelated', 'keep')
    const first = createLayoutStore().create()
    first.actions.toggleSidebar()
    first.clearPersisted()
    expect(localStorage.getItem(PERSIST_KEY)).toBeNull()
    expect(localStorage.getItem('dsh.unrelated')).toBe('keep')
    expect(createLayoutStore().create().store.getSnapshot().sidebar).toBe(SIDEBAR_DEFAULT)
  })
})
