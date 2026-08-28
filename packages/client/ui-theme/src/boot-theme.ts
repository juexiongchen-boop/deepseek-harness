/**
 * Host-rendered theme bootstrap for the browser's pre-plugin interval. Each
 * index response embeds the current durable built-in preference and skin id;
 * the browser resolves only `system`, then writes the same DOM fields
 * ui-layout's ThemePresenter owns after the client plugin tree activates.
 *
 * The forced color-scheme for a light-only skin is applied by the presenter
 * once the client tree (and its skin registry) activates — the pre-plugin
 * interval only paints the base palette, so a dark preference may flash for
 * one frame before a light-only skin takes over.
 */

import { DEFAULT_PREFERENCE, DEFAULT_SKIN, type ThemePreference } from './theme-settings.ts'

/** Build the inline script for one schema-validated built-in preference + skin id. */
function bootThemeScript(preference: ThemePreference, skin: string): string {
  return `<script>(() => {
  const preference = ${JSON.stringify(preference)}
  const skin = ${JSON.stringify(skin)}
  const systemDark = preference === 'system'
    && typeof matchMedia !== 'undefined'
    && matchMedia('(prefers-color-scheme: dark)').matches
  const dark = preference === 'dark' || systemDark
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  document.body.toggleAttribute('data-ds-dark-theme', dark)
  if (skin !== ${JSON.stringify(DEFAULT_SKIN)}) document.body.setAttribute('data-ds-skin', skin)
  else document.body.removeAttribute('data-ds-skin')
})()</script>`
}

/**
 * Insert the theme bootstrap immediately after the opening body tag, before
 * the shell mount and module script. Body-less fragments receive it at the
 * end, where the HTML parser has already synthesized a body.
 * @param html - Raw application index HTML.
 * @param preference - Current Host-backed built-in preference.
 * @param skin - Current Host-backed visual skin id.
 * @returns HTML containing the theme bootstrap.
 */
export function injectBootTheme(
  html: string,
  preference: ThemePreference = DEFAULT_PREFERENCE,
  skin: string = DEFAULT_SKIN,
): string {
  const script = bootThemeScript(preference, skin)
  const body = /<body(?:\s[^>]*)?>/i.exec(html)
  if (body === null) return `${html}${script}`
  const at = body.index + body[0].length
  return `${html.slice(0, at)}${script}${html.slice(at)}`
}
