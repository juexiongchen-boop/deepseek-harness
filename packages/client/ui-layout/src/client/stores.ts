/**
 * The root entry's layout store: panel geometry as plain widths in px
 * (0 = closed). Only the sidebar's deliberate open/closed and drag preference
 * is durable; details, sidepanel, and narrow-viewport state stay transient.
 * Module level exports the factory only — a module-level
 * handle would pin the store's identity in the module
 * cache (a de-facto singleton surviving plugin reloads). register() receives
 * the factory (exclusive use: the framework instantiates per entry), AppFrame
 * derives its PropsStore share from the return type, and the service face
 * receives the bound actions through the registration's inject hook.
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-runtime/client'
import {
  clampWidth, DETAILS_DEFAULT, DETAILS_MAX, DETAILS_MIN,
  SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN,
  SIDEPANEL_DEFAULT, SIDEPANEL_MAX, SIDEPANEL_MIN,
} from './columns.ts'

/**
 * Layout store state: panel width preferences in px (0 = closed), plus the
 * narrow-viewport pair — `narrow` mirrors AppFrame's breakpoint reading
 * (viewport < SIDEBAR_AUTO_COLLAPSE) so toggleSidebar can pick semantics, and
 * `narrowExpanded` is the manual override that re-expands the auto-collapsed
 * sidebar over the squeezed center without rewriting the width preference.
 */
type LayoutState = { sidebar: number; details: number; sidepanel: number; narrow: boolean; narrowExpanded: boolean }

/**
 * Annotation twin of the actions literal below (the export needs a declared
 * return type); drift fails assignability at the defineStore call.
 */
type LayoutActions = {
  setSidebar: (draft: LayoutState, px: number) => void
  setDetails: (draft: LayoutState, px: number) => void
  setSidepanel: (draft: LayoutState, px: number) => void
  toggleSidebar: (draft: LayoutState) => void
  setNarrow: (draft: LayoutState, narrow: boolean) => void
  openDetails: (draft: LayoutState) => void
  closeDetails: (draft: LayoutState) => void
  openSidepanel: (draft: LayoutState) => void
  closeSidepanel: (draft: LayoutState) => void
  toggleSidepanel: (draft: LayoutState) => void
}

const SIDEBAR_STORAGE_KEY = 'dsh.layout.sidebar.v1'

/**
 * Restore only the deliberate sidebar preference before the first render.
 * Values outside the action contract are treated as corrupt input, not as a
 * request to resurrect an obsolete geometry.
 * @returns the persisted closed/open width, or the contract default.
 */
function readSidebarPreference(): number {
  try {
    if (typeof localStorage === 'undefined') return SIDEBAR_DEFAULT
    const raw = localStorage.getItem(SIDEBAR_STORAGE_KEY)
    if (raw === null) return SIDEBAR_DEFAULT
    const value: unknown = JSON.parse(raw)
    if (value === 0) return 0
    if (typeof value !== 'number' || !Number.isInteger(value)
      || value < SIDEBAR_MIN || value > SIDEBAR_MAX) return SIDEBAR_DEFAULT
    return value
  } catch {
    // Private mode, denied storage, and malformed JSON only disable restore.
    return SIDEBAR_DEFAULT
  }
}

/** Persist the sidebar preference without making storage availability a UI dependency. */
function writeSidebarPreference(sidebar: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify(sidebar))
    }
  } catch {
    // Quota/private-mode failures retain the in-memory interaction.
  }
}

/** Remove this feature's own durable value; all transient geometry is untouched. */
function clearSidebarPreference(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(SIDEBAR_STORAGE_KEY)
  } catch {
    // Cleanup follows the same best-effort storage contract as read/write.
  }
}

/**
 * Create the layout panel store handle. The preference IS the width, so
 * closing a panel forgets its drag width — reopening restores the contract
 * default. Actions are the complete write set: drag writes clamp
 * into the panel's contract range and never cross the open/closed line;
 * open/close transitions write 0 / the default explicitly. Below the
 * auto-collapse breakpoint (AppFrame feeds setNarrow) the sidebar toggle
 * flips the narrowExpanded override instead of the preference. The durable
 * adapter around the engine instance reads the sidebar preference during
 * init and writes only when that one field actually changes; no other panel
 * geometry is persisted.
 * @returns the store handle (spec + type + identity + factory in one).
 */
export function createLayoutStore(): EngineStoreHandle<LayoutState, LayoutActions>  {
  const handle = defineStore({
    init: (): LayoutState => ({ sidebar: readSidebarPreference(), details: 0, sidepanel: 0, narrow: false, narrowExpanded: false }),
    actions: {
      setSidebar: (d, px: number) => { d.sidebar = clampWidth(px, SIDEBAR_MIN, SIDEBAR_MAX) },
      setDetails: (d, px: number) => { d.details = clampWidth(px, DETAILS_MIN, DETAILS_MAX) },
      setSidepanel: (d, px: number) => { d.sidepanel = clampWidth(px, SIDEPANEL_MIN, SIDEPANEL_MAX) },
      // Narrow toggles flip only the override: the width preference survives
      // untouched, so re-widening restores the pre-squeeze layout.
      toggleSidebar: (d) => {
        if (d.narrow) d.narrowExpanded = !d.narrowExpanded
        else d.sidebar = d.sidebar === 0 ? SIDEBAR_DEFAULT : 0
      },
      // Crossing the breakpoint in either direction drops the override: the
      // narrow default is auto-collapsed, the wide state is the preference.
      setNarrow: (d, narrow: boolean) => {
        if (d.narrow === narrow) return
        d.narrow = narrow
        d.narrowExpanded = false
      },
      openDetails: (d) => { if (d.details === 0) d.details = DETAILS_DEFAULT },
      closeDetails: (d) => { d.details = 0 },
      openSidepanel: (d) => { if (d.sidepanel === 0) d.sidepanel = SIDEPANEL_DEFAULT },
      closeSidepanel: (d) => { d.sidepanel = 0 },
      toggleSidepanel: (d) => { d.sidepanel = d.sidepanel === 0 ? SIDEPANEL_DEFAULT : 0 },
    },
  })
  return {
    spec: handle.spec,
    create(scopeKey?: string) {
      const instance = handle.create(scopeKey)
      let persistedSidebar = instance.getSnapshot().sidebar
      instance.store.subscribe(() => {
        const sidebar = instance.getSnapshot().sidebar
        if (sidebar === persistedSidebar) return
        persistedSidebar = sidebar
        writeSidebarPreference(sidebar)
      })
      return {
        ...instance,
        clearPersisted: () => {
          instance.clearPersisted()
          clearSidebarPreference()
        },
      }
    },
  }
}
