/** `sidebar` namespace dictionaries: shell controls (fold toggle, workbench). */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'toggle.open': '打开侧边栏',
  'toggle.collapse': '收起侧边栏',
  'workbench.title': '工作台',
} satisfies Record<string, string>

/** The sidebar namespace key union. */
export type SidebarKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'toggle.open': 'Open sidebar',
  'toggle.collapse': 'Collapse sidebar',
  'workbench.title': 'Workbench',
} satisfies Record<SidebarKey, string>
