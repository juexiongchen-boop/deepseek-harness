/**
 * Appearance row slot store: a mirror of the theme service snapshot plus the
 * active locale (for the bilingual skin labels). The plugin's apply-world
 * change listener is the only writer; the row component reads via
 * props.useStore.
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-runtime/client'
import { DEFAULT_SKIN, type ThemePreference } from '../theme-settings.ts'

/** A registered skin projected into the store (labels flattened for render). */
export interface AppearanceSkin {
  /** Skin id (the setSkin argument). */
  id: string
  /** Simplified-Chinese display label. */
  zh: string
  /** English display label. */
  en: string
}

/** Store state mirrored from the theme snapshot + locale. */
export interface AppearanceRowState {
  /** Persisted preference (selection state reads this, never the resolved active theme). */
  preference: ThemePreference
  /** Persisted visual skin id (`default` = stock look). */
  skin: string
  /** Registered skins in display order (never includes `default`). */
  skins: readonly AppearanceSkin[]
  /** Active locale, used to pick the zh/en label per skin. */
  locale: string
  /** Service revision; -1 until first sync so revision 0 lands as a change. */
  revision: number
}

/** Declared action shape giving the exported factory a stable return type. */
type AppearanceRowActions = {
  sync: (draft: AppearanceRowState, preference: ThemePreference, skin: string, skins: readonly AppearanceSkin[], revision: number) => void
  syncLocale: (draft: AppearanceRowState, locale: string) => void
}

/**
 * Declares the Appearance row state and write surface.
 * @returns the store handle.
 */
export function createAppearanceRowStore(): EngineStoreHandle<AppearanceRowState, AppearanceRowActions> {
  return defineStore({
    init: (): AppearanceRowState => ({ preference: 'system', skin: DEFAULT_SKIN, skins: [], locale: 'zh', revision: -1 }),
    actions: {
      sync: (d, preference: ThemePreference, skin: string, skins: readonly AppearanceSkin[], revision: number) => {
        if (revision <= d.revision) return
        d.preference = preference
        d.skin = skin
        d.skins = skins
        d.revision = revision
      },
      syncLocale: (d, locale: string) => {
        if (d.locale === locale) return
        d.locale = locale
      },
    },
  })
}
