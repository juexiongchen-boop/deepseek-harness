// @vitest-environment jsdom
/** AppearanceRow behavior: three preference cubes plus the default look and
 * registered skins, selection follows the persisted preference/skin, clicks
 * drive setTheme and setSkin. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createSnapshotStore, type SessionListState, type WorkspaceListState } from '@deepseek-ai/dsh-client-runtime/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-web-react'
import { AppearanceRow } from '../src/client/AppearanceRow.tsx'
import type { AppearanceRowComponentProps } from '../src/client/AppearanceRow.tsx'
import { createAppearanceRowStore, type AppearanceSkin } from '../src/client/settings-store.ts'
import type { ThemePreference } from '../src/client/index.ts'

afterEach(cleanup)

const COPY: Record<string, string> = {
  'appearance.title': 'Appearance',
  'appearance.light': 'Light',
  'appearance.dark': 'Dark',
  'appearance.system': 'System',
  'appearance.skin.title': 'Style',
  'appearance.skin.default': 'Default',
}

/** One registered skin, mirroring the apply-world registerSkin projection. */
const SKINS: readonly AppearanceSkin[] = [{ id: 'neumorphism', zh: '新拟态', en: 'Neumorphism' }]

/** Empty global standard-kit hooks (the row reads neither). */
function emptySessions() {
  const store = createSnapshotStore<SessionListState>(
    { ids: [], byId: {}, current: undefined, phase: 'ready', subagentsByParent: {}, jobsBySession: {}, currentAddress: undefined })
  return bindSnapshotSelector(store)
}
function emptyWorkspaces() {
  const store = createSnapshotStore<WorkspaceListState>({
    items: [], archivedSessionIds: [], state: 'idle', phase: 'ready', error: null,
    baselinesReady: true, recentWorkspaceId: undefined,
  })
  return bindSnapshotSelector(store)
}

function mount(preference: ThemePreference = 'system', skin = 'default') {
  // Real store instance — the sanctioned zero-machinery path for tests.
  const store = createAppearanceRowStore().create()
  store.actions.sync(preference, skin, SKINS, 0)
  const setTheme = vi.fn()
  const setSkin = vi.fn()
  const props: AppearanceRowComponentProps = {
    useSessions: emptySessions(),
    useWorkspaces: emptyWorkspaces(),
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    t: (key: string) => COPY[key] ?? key,
    setTheme,
    setSkin,
  }
  render(<AppearanceRow {...props} />)
  return { store, setTheme, setSkin }
}

const pressed = (name: RegExp): string | null =>
  screen.getByRole('button', { name }).getAttribute('aria-pressed')

describe('AppearanceRow', () => {
  it('renders the title, three preference cubes, the default look, and registered skins', () => {
    mount('dark')
    expect(screen.getByText('Appearance')).toBeDefined()
    expect(screen.getByText('Style')).toBeDefined()
    expect(pressed(/Dark/)).toBe('true')
    expect(pressed(/Light/)).toBe('false')
    expect(pressed(/System/)).toBe('false')
    expect(pressed(/Default/)).toBe('true')
    // zh locale → the skin's Chinese label.
    expect(pressed(/新拟态/)).toBe('false')
  })

  it('picks the English skin label under an en locale', () => {
    const b = mount('system', 'default')
    act(() => { b.store.actions.syncLocale('en') })
    expect(screen.getByRole('button', { name: /Neumorphism/ })).toBeDefined()
    expect(screen.queryByText('新拟态')).toBeNull()
  })

  it('click drives setTheme; selection follows the store mirror, not the click echo', () => {
    const b = mount('dark')
    fireEvent.click(screen.getByRole('button', { name: /Light/ }))
    expect(b.setTheme).toHaveBeenCalledWith('light')
    // No store write yet: selection is unchanged.
    expect(pressed(/Dark/)).toBe('true')
    act(() => { b.store.actions.sync('light', 'default', SKINS, 1) })
    expect(pressed(/Light/)).toBe('true')
    expect(pressed(/Dark/)).toBe('false')
  })

  it('click drives setSkin; selection follows the store mirror', () => {
    const b = mount('system', 'default')
    fireEvent.click(screen.getByRole('button', { name: /新拟态/ }))
    expect(b.setSkin).toHaveBeenCalledWith('neumorphism')
    expect(pressed(/Default/)).toBe('true')
    act(() => { b.store.actions.sync('system', 'neumorphism', SKINS, 1) })
    expect(pressed(/新拟态/)).toBe('true')
    expect(pressed(/Default/)).toBe('false')
  })
})
