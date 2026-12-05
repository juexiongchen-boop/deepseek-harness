// @vitest-environment jsdom
/** AppearanceRow behavior: the Style title plus one cube per registered skin;
 * selection follows the snapshot's resolved skin, clicks drive setSkin. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createSnapshotStore, type SessionListState, type WorkspaceListState } from '@deepseek-ai/dsh-client-runtime/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-web-react'
import { AppearanceRow } from '../src/client/AppearanceRow.tsx'
import type { AppearanceRowComponentProps } from '../src/client/AppearanceRow.tsx'
import { createAppearanceRowStore, type AppearanceSkin } from '../src/client/settings-store.ts'

afterEach(cleanup)

const COPY: Record<string, string> = {
  'appearance.skin.title': 'Style',
}

/** Two registered skins, mirroring the apply-world registerSkin projection. */
const SKINS: readonly AppearanceSkin[] = [
  { id: 'neumorphism', zh: '新拟态', en: 'Neumorphism' },
  { id: 'pixterm', zh: '像素终端', en: 'Pixel Terminal' },
]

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

function mount(skin = 'default') {
  // Real store instance — the sanctioned zero-machinery path for tests.
  const store = createAppearanceRowStore().create()
  store.actions.sync(skin, SKINS, 0)
  const setSkin = vi.fn()
  const props: AppearanceRowComponentProps = {
    useSessions: emptySessions(),
    useWorkspaces: emptyWorkspaces(),
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    t: (key: string) => COPY[key] ?? key,
    setSkin,
  }
  render(<AppearanceRow {...props} />)
  return { store, setSkin }
}

const pressed = (name: RegExp): string | null =>
  screen.getByRole('button', { name }).getAttribute('aria-pressed')

describe('AppearanceRow', () => {
  it('renders the Style title and one cube per registered skin — no preference cubes, no default cube', () => {
    mount('neumorphism')
    expect(screen.getByText('Style')).toBeDefined()
    expect(pressed(/新拟态/)).toBe('true')
    expect(pressed(/像素终端/)).toBe('false')
    // The removed surfaces stay gone.
    expect(screen.queryByText('Appearance')).toBeNull()
    expect(screen.queryByRole('button', { name: /Light|Dark|System|Default/ })).toBeNull()
  })

  it('picks the English skin label under an en locale', () => {
    const b = mount('default')
    act(() => { b.store.actions.syncLocale('en') })
    expect(screen.getByRole('button', { name: /Neumorphism/ })).toBeDefined()
    expect(screen.queryByText('新拟态')).toBeNull()
  })

  it('click drives setSkin; selection follows the store mirror, not the click echo', () => {
    const b = mount('pixterm')
    fireEvent.click(screen.getByRole('button', { name: /新拟态/ }))
    expect(b.setSkin).toHaveBeenCalledWith('neumorphism')
    // No store write yet: selection is unchanged.
    expect(pressed(/像素终端/)).toBe('true')
    act(() => { b.store.actions.sync('neumorphism', SKINS, 1) })
    expect(pressed(/新拟态/)).toBe('true')
    expect(pressed(/像素终端/)).toBe('false')
  })
})
