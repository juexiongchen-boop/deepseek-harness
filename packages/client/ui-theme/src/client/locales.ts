/** `settings.theme` namespace dictionaries (the Appearance row's copy).
 * Registered skins carry their own bilingual labels (see ThemeRuntime
 * registerSkin), so the row's skin list needs no per-skin copy here. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'appearance.title': '外观',
  'appearance.light': '浅色',
  'appearance.dark': '深色',
  'appearance.system': '跟随系统',
  'appearance.skin.title': '风格',
  'appearance.skin.default': '默认',
} satisfies Record<string, string>

/** The settings.theme namespace key union. */
export type ThemeKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'appearance.title': 'Appearance',
  'appearance.light': 'Light',
  'appearance.dark': 'Dark',
  'appearance.system': 'System',
  'appearance.skin.title': 'Style',
  'appearance.skin.default': 'Default',
} satisfies Record<ThemeKey, string>
