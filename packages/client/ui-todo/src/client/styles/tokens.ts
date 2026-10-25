/**
 * Design tokens for the habit-loop cards (design 文档 v1 §1-§3).
 *
 * Cards own their visual language — they are floating surfaces, not part of the
 * host shell — so these values are literal constants instead of `--dsw-*`
 * aliases. Keeping them in one module means the sandbox screenshot pass can
 * diff a single file against the spec.
 */

/** Amalfi blue ramp: same hue family, semantics by lightness/shape only. */
export const COLORS = {
  blue600: '#0066FE',
  blue500: '#3183FF',
  blue300: '#8BB9FF',
  blue200: '#D7E8FF',
  blue50: '#F1F6FF',
  tile700: '#2E5AA7',
  breeze400: '#86C5FF',
  /** Restricted: 「需要注意」 only (focus star, due badge). */
  citrus500: '#FFA62B',
  /** Restricted: due wash / strip bed (alpha form only). */
  cream300: '#F8E6A0',
  ink900: '#0f172a',
  ink500: '#64748b',
  ink400: '#94a3b8',
  ink300: '#cbd5e1',
} as const

/** 4px-grid base scale. */
export const SPACE = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const

/** Card anatomy tokens (spacing 解剖图 IDs from design 文档 §3). */
export const CARD = {
  width: 388,
  radius: 14,
  stageGap: 24,
  headerPad: '16px 18px 14px',
  inputZonePad: '14px 18px 14px',
  sectionPad: '9px 18px 9px',
  labelGap: 6,
  rowPad: '10px 12px',
  rowGap: 10,
  lineHeight: 1.65,
  serifLineHeight: 1.8,
  harvestMargin: '4px 0 10px 36px',
  harvestPad: '7px 11px',
  quotePad: '10px 13px',
  footerPad: '14px 14px 16px',
} as const

/** Font stacks: Sora for latin/numerals, Noto Sans SC for UI, Serif SC for the user's own words. */
export const FONT_SANS = '"Sora","Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif'
export const FONT_SERIF = '"Noto Serif SC","Songti SC","SimSun",serif'

/** Font families the cards load (best-effort; every stack has local fallbacks). */
const FONT_URL
  = 'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;700&family=Noto+Serif+SC:wght@500;600&family=Sora:wght@400;600;700&display=swap'

/**
 * Inject the three font families once per page. Network-optional: when the CDN
 * is unreachable the stacks fall back to installed PingFang/Songti/SimSun, so
 * cards never block on fonts.
 */
export function ensureCardFonts(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector('link[data-todo-card-fonts]') !== null) return
  const preconnect = document.createElement('link')
  preconnect.rel = 'preconnect'
  preconnect.href = 'https://fonts.gstatic.com'
  preconnect.crossOrigin = 'anonymous'
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = FONT_URL
  link.setAttribute('data-todo-card-fonts', '')
  document.head.append(preconnect, link)
}
