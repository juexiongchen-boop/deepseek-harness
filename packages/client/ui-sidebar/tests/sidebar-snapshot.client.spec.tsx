// @vitest-environment jsdom
/**
 * Local DOM snapshots of the sidebar shell through the real assembly path:
 * SlotTestRuntime mounts the package apply on its own fiber, the auto frame
 * supplies the layout's owner share at the render site, and the snapshot
 * captures exactly the 'sidebar' slot's output (CSS-module class names
 * folded to their semantic locals by the runtime's serializer). The child
 * holes (sidebar.workspaces / sidebar.settings) have no registrant here, so
 * the snapshots pin the shell chrome itself.
 *
 * The live clock is pinned by faking ONLY Date (timers stay real): the
 * rendered HH:MM:SS and the date line are then constant across runs while
 * the collapse crossfade still settles on real time.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, waitFor } from '@testing-library/react'
import { SlotTestRuntime, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-sidebar/client'

// The service reads its initial locale from the browser; these specs assert
// the shipped Chinese copy, so they state the browser they assume.
usePinnedBrowserLanguages('zh-CN')

/** Pinned wall clock for the brand-slot clock: 15:04:05 on a Friday. */
const FIXED_NOW = new Date(2026, 0, 2, 15, 4, 5)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/**
 * Boot the package over the slot test runtime. The default bench stays on
 * the service's default locale (zh — the fallback chain's base), pinning
 * what an untouched client shows; `locale: 'en'` pins the en copy instead.
 * The installed face backs the entry's standard `t` seat either way.
 */
async function bench(options: { locale?: 'en' } = {}) {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ['Date'] })
  const runtime = await SlotTestRuntime.create()
  runtime.provide('layout', { toggleSidebar: vi.fn() })
  const locale = new LocaleRuntime(runtime.ctx)
  if (options.locale === 'en') locale.setLocale('en')
  runtime.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({ 'sidebar': { kind: 'single', scope: 'root' } })
  await runtime.mount({ inject: [...inject], apply })
  return { runtime, locale }
}

describe('sidebar shell snapshots', () => {
  it('renders the expanded column in the default locale (zh, no setLocale)', async () => {
    const { runtime } = await bench()
    const slot = runtime.renderSlot('sidebar', { collapsed: false, width: 300 })
    // The brand slot is the pinned live clock; the shell has no New Session
    // control of its own anymore.
    expect(slot.view.getByText('15:04:05')).toBeTruthy()
    expect(slot.view.queryByRole('button', { name: '新建会话' })).toBeNull()
    expect(slot.container).toMatchSnapshot()
    await runtime.dispose()
  })

  it('renders the expanded column (clock, toggle, empty holes)', async () => {
    const { runtime } = await bench({ locale: 'en' })
    const slot = runtime.renderSlot('sidebar', { collapsed: false, width: 300 })
    expect(slot.view.getByText('15:04:05')).toBeTruthy()
    expect(slot.view.queryByRole('button', { name: 'New session' })).toBeNull()
    expect(slot.container).toMatchSnapshot()
    await runtime.dispose()
  })

  it('renders the collapsed rail after the crossfade settles, in place', async () => {
    const { runtime } = await bench({ locale: 'en' })
    const slot = runtime.renderSlot('sidebar', { collapsed: false, width: 300 })
    const shell = slot.container.firstElementChild
    slot.update({ collapsed: true, width: 56 })
    // The content column never unmounts: at settle it is hidden via the
    // contentHidden class (clock text stays in the DOM, display:none).
    await waitFor(() => {
      expect(slot.container.querySelector('[class*="contentHidden"]')).toBeTruthy()
    })
    expect(slot.view.getByRole('button', { name: 'Open sidebar' })).toBeTruthy()
    expect(slot.container).toMatchSnapshot()
    // Same tree position: the owner flip re-rendered the shell in place.
    expect(slot.container.firstElementChild).toBe(shell)
    await runtime.dispose()
  })

  it('a locale switch refreshes mounted copy without re-registration', async () => {
    const { runtime, locale } = await bench()
    const slot = runtime.renderSlot('sidebar', { collapsed: false, width: 300 })
    expect(slot.view.getByRole('button', { name: '收起侧边栏' })).toBeTruthy()
    // The workbench is an icon rail now (no title copy): its seat renders.
    expect(slot.container.querySelector('[data-slot="sidebar.workbench"]')).toBeTruthy()
    // Same fiber, same registration: setLocale alone re-renders the outlet.
    act(() => { locale.setLocale('en') })
    expect(slot.view.getByRole('button', { name: 'Collapse sidebar' })).toBeTruthy()
    expect(slot.container.querySelector('[data-slot="sidebar.workbench"]')).toBeTruthy()
    expect(slot.view.queryByRole('button', { name: '收起侧边栏' })).toBeNull()
    await runtime.dispose()
  })
})
