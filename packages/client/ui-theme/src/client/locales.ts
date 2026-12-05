/** `settings.theme` namespace dictionaries (the Style row's copy).
 * Registered skins carry their own bilingual labels (see ThemeRuntime
 * registerSkin), so the row's skin list needs no per-skin copy here. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'appearance.skin.title': '风格',
} satisfies Record<string, string>

/** The settings.theme namespace key union. */
export type ThemeKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'appearance.skin.title': 'Style',
} satisfies Record<ThemeKey, string>
