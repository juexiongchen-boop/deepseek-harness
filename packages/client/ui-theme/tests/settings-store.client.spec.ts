/** Style row store: snapshot-mirror action, the revision guard, and the locale mirror. */
import { describe, expect, it } from 'vitest'
import { createAppearanceRowStore } from '../src/client/settings-store.ts'

describe('createAppearanceRowStore', () => {
  it('init shape: default skin, no skins, zh locale, revision at -1', () => {
    const store = createAppearanceRowStore().create()
    expect(store.getSnapshot()).toEqual({ skin: 'default', skins: [], locale: 'zh', revision: -1 })
  })

  it('sync mirrors the skin and skin list and advances the revision', () => {
    const store = createAppearanceRowStore().create()
    const skins = [{ id: 'neumorphism', zh: '新拟态', en: 'Neumorphism' }]
    store.actions.sync('default', [], 0)
    expect(store.getSnapshot()).toEqual({ skin: 'default', skins: [], locale: 'zh', revision: 0 })
    store.actions.sync('neumorphism', skins, 2)
    expect(store.getSnapshot()).toEqual({ skin: 'neumorphism', skins, locale: 'zh', revision: 2 })
  })

  it('revision guard drops stale and duplicate writes', () => {
    const store = createAppearanceRowStore().create()
    store.actions.sync('pixterm', [], 3)
    store.actions.sync('default', [], 2)
    store.actions.sync('default', [], 3)
    expect(store.getSnapshot().skin).toBe('pixterm')
    expect(store.getSnapshot().revision).toBe(3)
  })

  it('syncLocale mirrors the active locale without touching the theme revision', () => {
    const store = createAppearanceRowStore().create()
    store.actions.syncLocale('en')
    expect(store.getSnapshot().locale).toBe('en')
    expect(store.getSnapshot().revision).toBe(-1)
    store.actions.syncLocale('en')
    expect(store.getSnapshot().locale).toBe('en')
  })
})
