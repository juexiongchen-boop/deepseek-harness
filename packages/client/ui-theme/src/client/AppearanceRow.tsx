/**
 * Style preference row registered into the General section item slot: one
 * cube per registered skin. Registered by this package — the theme feature
 * owns its own settings surface. Selection follows the snapshot's resolved
 * skin (a durable `default` resolves to the fallback skin upstream), never
 * the resolved active theme.
 */
import clsx from 'clsx'
import { IconSparkle16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { createAppearanceRowStore } from './settings-store.ts'
import css from './AppearanceRow.module.css'

/** Injected business face: the skin write (t rides the standard locale seat). */
export interface AppearanceRowInjected {
  /** Switch the visual skin (any registered skin id). */
  setSkin: (id: string) => void
}

/** Full component props: runtime share + store share + locale seat + injected face. */
export type AppearanceRowComponentProps =
  PropsRuntime<'settings.general.item'> & PropsStore<ReturnType<typeof createAppearanceRowStore>>
  & PropsLocale<'settings.theme'> & AppearanceRowInjected

/**
 * Render the Style row.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function AppearanceRow({ t, setSkin, useStore }: AppearanceRowComponentProps) {
  const skin = useStore(s => s.skin)
  const skins = useStore(s => s.skins)
  const locale = useStore(s => s.locale)
  return (
    <div className={css.group}>
      <div className={css.title}>{t('appearance.skin.title')}</div>
      <div className={css.cubeRow}>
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
