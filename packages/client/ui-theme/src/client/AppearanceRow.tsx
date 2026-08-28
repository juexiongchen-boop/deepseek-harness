/**
 * Appearance preference row registered into the General section item slot
 * (figma 501:30012 'Frame 2117131228'): title + three preference cubes, plus
 * a second "Style" cube row — the fixed default look followed by every
 * registered skin. Registered by this package — the theme feature owns its
 * own settings surface. Selection follows the persisted preference/skin,
 * never the resolved active theme.
 */
import clsx from 'clsx'
import {
  IconDarkOutline16, IconFollowsystemOutline16, IconLightOutline16,
  IconPersonalizationOutline16, IconSparkle16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ThemePreference } from '../theme-settings.ts'
import type { ThemeKey } from './locales.ts'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { createAppearanceRowStore } from './settings-store.ts'
import css from './AppearanceRow.module.css'

/** Injected business face: the preference + skin writes (t rides the standard locale seat). */
export interface AppearanceRowInjected {
  /** Switch the theme preference. */
  setTheme: (id: ThemePreference) => void
  /** Switch the visual skin (any registered skin id, or `default`). */
  setSkin: (id: string) => void
}

/** Full component props: runtime share + store share + locale seat + injected face. */
export type AppearanceRowComponentProps =
  PropsRuntime<'settings.general.item'> & PropsStore<ReturnType<typeof createAppearanceRowStore>>
  & PropsLocale<'settings.theme'> & AppearanceRowInjected

/** Cube order and icons (figma 501:30015-30017: Light, Dark, System). */
const CUBES: readonly { id: ThemePreference; labelKey: ThemeKey; Icon: typeof IconLightOutline16 }[] = [
  { id: 'light', labelKey: 'appearance.light', Icon: IconLightOutline16 },
  { id: 'dark', labelKey: 'appearance.dark', Icon: IconDarkOutline16 },
  { id: 'system', labelKey: 'appearance.system', Icon: IconFollowsystemOutline16 },
]

/**
 * Render the Appearance row.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function AppearanceRow({ t, setTheme, setSkin, useStore }: AppearanceRowComponentProps) {
  const preference = useStore(s => s.preference)
  const skin = useStore(s => s.skin)
  const skins = useStore(s => s.skins)
  const locale = useStore(s => s.locale)
  return (
    <div className={css.group}>
      <div className={css.title}>{t('appearance.title')}</div>
      <div className={css.cubeRow}>
        {CUBES.map(({ id, labelKey, Icon }) => (
          <button
            key={id}
            type="button"
            className={clsx(css.themeCube, preference === id && css.selected)}
            aria-pressed={preference === id}
            onClick={() => { setTheme(id) }}
          >
            <Icon />
            {t(labelKey)}
          </button>
        ))}
      </div>
      <div className={clsx(css.title, css.skinTitle)}>{t('appearance.skin.title')}</div>
      <div className={css.cubeRow}>
        <button
          type="button"
          className={clsx(css.themeCube, skin === 'default' && css.selected)}
          aria-pressed={skin === 'default'}
          onClick={() => { setSkin('default') }}
        >
          <IconPersonalizationOutline16 />
          {t('appearance.skin.default')}
        </button>
        {skins.map(s => (
          <button
            key={s.id}
            type="button"
            className={clsx(css.themeCube, skin === s.id && css.selected)}
            aria-pressed={skin === s.id}
            onClick={() => { setSkin(s.id) }}
          >
            <IconSparkle16 />
            {locale === 'zh' ? s.zh : s.en}
          </button>
        ))}
      </div>
    </div>
  )
}
