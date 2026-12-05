/** Theme preferences stored in the Host user-settings document. */

import z from '@deepseek-ai/schemastery'

/** Built-in preferences accepted at the registry and settings boundaries. */
export const THEME_PREFERENCES = ['light', 'dark', 'system'] as const

/** Settings namespace owned by the theme plugin. */
export const THEME_SETTINGS_NAMESPACE = 'ui-theme'

/** Field carrying the selected built-in theme preference. */
export const THEME_PREFERENCE_FIELD = 'preference'

/** Theme preference persisted by the product Appearance row. */
export type ThemePreference = typeof THEME_PREFERENCES[number]

/** Default preference when the user-settings document has no override. */
export const DEFAULT_PREFERENCE: ThemePreference = 'system'

/** Field carrying the selected visual skin. */
export const SKIN_FIELD = 'skin'

/** The skin id meaning "no skin" — the stock deepseek look. */
export const DEFAULT_SKIN = 'default'

/**
 * Skin id resolved in place of `default` when it is registered: the settings
 * row no longer offers the stock look, so a durable `default` (or an id whose
 * skin is gone) adopts the pixel-terminal skin instead. When the fallback
 * skin is not registered the stock look still applies.
 */
export const FALLBACK_SKIN_ID = 'pixterm'

/** Durable theme section shared by the Host schema and the browser scope. */
export interface ThemeSettings {
  /** Selected built-in preference. */
  preference: ThemePreference
  /**
   * Selected visual skin id (any id registered in the browser skin registry;
   * absent means the default look). The schema accepts any string because the
   * registry is runtime-composed by client plugins; an id no longer registered
   * resolves back to the default at adoption time.
   */
  skin?: string
}

/** Durable theme schema; also the wire envelope the browser scope validates against. */
export const ThemeSettingsSchema: z<ThemeSettings> = z.object({
  [THEME_PREFERENCE_FIELD]: z.union([...THEME_PREFERENCES]).default(DEFAULT_PREFERENCE),
  [SKIN_FIELD]: z.string().required(false),
})

/**
 * Narrow one wire or registry value to a persistable preference.
 * @param value - value crossing the settings or registry boundary.
 * @returns whether the value is a built-in preference.
 */
export function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.some(preference => preference === value)
}
