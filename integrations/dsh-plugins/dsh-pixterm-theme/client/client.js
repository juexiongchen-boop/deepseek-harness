/* dsh-pixterm-theme client bundle: hand-written lazy-CJS factory for the DSH
   web module table (same shape tsdown emits).
 *
 * Pixel Terminal Blue (Light): a REGISTERED SKIN. It registers itself into
 * the theme service's skin registry (registerSkin) and injects one stylesheet
 * carrying the pixel-terminal look — VT323 / Press Start 2P fonts, CRT
 * scanlines, sharp corners, hard borders and offset shadows — around #4176E6
 * on a white base. Every rule is scoped to `body[data-ds-skin='pixterm']`, so
 * the skin only paints while it is the active skin in Settings → General →
 * Appearance → Style.
 *
 * Everything is registered inside apply() and disposed with the plugin fiber,
 * so disabling/uninstalling the plugin removes the skin and restores the stock
 * GUI.
 */
window.__ModuleLoader__.load({
  id: "dsh-pixterm-theme",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    var STYLE_TAG_ID = "dsh-pixterm-theme/css";
    var SKIN_ID = "pixterm";
    var S = "body[data-ds-skin='" + SKIN_ID + "']";

    var CSS = [
      '@import url("https://fonts.googleapis.com/css2?family=Press+Start+2P&family=VT323&display=swap");',
      '',
      '/* token palette (same values the old overrideTokens layer shipped) */',
      S + ' {',
      '  --dsw-alias-bg-base: #ffffff;',
      '  --dsw-alias-bg-layer-1: #ffffff;',
      '  --dsw-alias-bg-layer-2: #ffffff;',
      '  --dsw-alias-bg-overlay: #ffffff;',
      '  --dsw-alias-border-l1: #c3d1f2;',
      '  --dsw-alias-border-l2: #4176e6;',
      '  --dsw-alias-brand-primary: #4176e6;',
      '  --dsw-alias-label-primary: #1c2c56;',
      '  --dsw-alias-label-secondary: #5674c4;',
      '  --dsw-alias-state-error-primary: #d93b4a;',
      '  --dsw-alias-state-success-primary: #1288a8;',
      '  --dsw-alias-state-warn-primary: #c98f1b;',
      '  --dsw-specific-sidebar-fill: #ffffff;',
      '  --dsw-specific-input-major: #ffffff;',
      '  --dsw-specific-bubble: #ffffff;',
      '}',
      '',
      '/* composer backdrop: soft blue GRADIENT */',
      S + ' [data-phase="active"] div:has(> [data-composer-card]) {',
      '  background: linear-gradient(180deg,',
      '    rgba(207,221,248,0) 0%,',
      '    #eef3fd 38%,',
      '    #e3ecfc 72%,',
      '    #d3e0f9 100%) !important;',
      '}',
      '',
      '/* xterm terminal: force white surface (allowTransparency lets CSS through) */',
      S + ' .xterm, ' + S + ' .xterm-viewport, ' + S + ' .xterm-screen, ' + S + ' .xterm-rows {',
      '  background-color: #ffffff !important;',
      '}',
      '',
      '/* better-sidebar dock panels (right Explorer / bottom terminal): white frames */',
      S + ' .W-zNGW_panel, ' + S + ' .W-zNGW_bottomPanel, ' + S + ' .W-zNGW_panelBody, ' + S + ' .W-zNGW_tabBar {',
      '  background-color: #ffffff !important;',
      '}',
      '',
      '/* hover preview card: white + blue text */',
      S + ' div { --dsw-hovercard-bg: #ffffff !important; }',
      S + ' > div[role="button"][aria-label^="复制"],',
      S + ' > div[role="button"][aria-label^="Copy"] {',
      '  background-color: #ffffff !important;',
      '  border: 2px solid #4176e6 !important;',
      '  box-shadow: 6px 6px 0 #c3d1f2 !important;',
      '}',
      S + ' > div[role="button"][aria-label^="复制"] *,',
      S + ' > div[role="button"][aria-label^="Copy"] * {',
      '  color: #4176e6 !important;',
      '}',
      '',
      '/* dock details column: white */',
      S + ' [data-slot="details"] { background-color: #ffffff !important; }',
      '',
      '/* chat transcript area → white (ONLY the conversation root phases) */',
      S + ' [data-phase="active"], ' + S + ' [data-phase="hero"], ' + S + ' [data-phase="settling"] {',
      '  background-color: #ffffff !important;',
      '}',
      S + ' textarea[data-phase] { background-color: transparent !important; }',
      '',
      '/* user message bubble → white + blue frame + hard projection */',
      S + ' [data-time-hover-root]:not([data-turn-tail]) > div > div:last-child {',
      '  background-color: #ffffff !important;',
      '  border: 2px solid #4176e6 !important;',
      '  box-shadow: 6px 6px 0 #c3d1f2 !important;',
      '}',
      '',
      '/* header + sidebar foot rows → white (direct trigger children only) */',
      S + ' header { background-color: #ffffff !important; }',
      S + ' [data-slot="sidebar.footer.action"] > button, ' + S + ' [data-slot="sidebar.footer.action"] > [role="button"],',
      S + ' [data-slot="sidebar.settings"] > button, ' + S + ' [data-slot="sidebar.settings"] > [role="button"] {',
      '  background-color: #ffffff !important;',
      '}',
      '',
      '/* file-tree rows: white + unframed */',
      S + ' [role="tree"] button, ' + S + ' [role="tree"] [role="button"], ' + S + ' button[role="treeitem"] {',
      '  border-color: transparent !important;',
      '  box-shadow: none !important;',
      '  background-color: #ffffff !important;',
      '}',
      '',
      '/* settings panel title: bold + accent blue */',
      S + ' [data-slot="settings.header"] {',
      '  font-weight: 700 !important;',
      '  color: #4176e6 !important;',
      '}',
      '',
      '/* pressed/selected controls: blue fill + ALL descendants white */',
      S + ' button[aria-pressed="true"] {',
      '  background-color: #4176e6 !important;',
      '  font-weight: 700 !important;',
      '  border-color: #2f5fd0 !important;',
      '}',
      S + ' button[aria-pressed="true"], ' + S + ' button[aria-pressed="true"] * {',
      '  color: #ffffff !important;',
      '}',
      '',
      '/* pixel font + sharp corners everywhere */',
      S + ' *, ' + S + ' *::before, ' + S + ' *::after {',
      '  font-family: "VT323", "Microsoft YaHei", monospace !important;',
      '  border-radius: 0 !important;',
      '}',
      S + ' { font-size: 17px; letter-spacing: 0.02em; }',
      '',
      '/* faint paper-CRT scanlines + soft blue vignette */',
      S + '::before {',
      '  content: ""; position: fixed; inset: 0; z-index: 2147483000; pointer-events: none;',
      '  background: repeating-linear-gradient(0deg, rgba(23,52,120,.05) 0 2px, transparent 2px 4px);',
      '}',
      S + '::after {',
      '  content: ""; position: fixed; inset: 0; z-index: 2147483000; pointer-events: none;',
      '  background: radial-gradient(ellipse at 50% 40%, transparent 60%, rgba(65,118,230,.10) 100%);',
      '}',
      '',
      '/* main headings: bold + accent blue (Press Start 2P + hard shadow) */',
      S + ' h1, ' + S + ' h2, ' + S + ' [role="heading"][aria-level="1"], ' + S + ' [role="heading"][aria-level="2"] {',
      '  font-family: "Press Start 2P", "VT323", "Microsoft YaHei", monospace !important;',
      '  font-weight: 700 !important;',
      '  color: #4176e6 !important;',
      '  text-shadow: 4px 4px 0 #c3d1f2;',
      '  line-height: 1.7 !important;',
      '}',
      S + ' h3, ' + S + ' h4, ' + S + ' [role="heading"] {',
      '  font-weight: 700 !important;',
      '  color: #4176e6 !important;',
      '  text-transform: uppercase;',
      '  letter-spacing: .1em;',
      '  text-shadow: 2px 2px 0 #d5e0f8;',
      '}',
      '',
      '/* selected text: bold + accent blue */',
      S + ' [aria-selected="true"],',
      S + ' [aria-current="true"], ' + S + ' [aria-current="page"],',
      S + ' header nav button:disabled {',
      '  font-weight: 700 !important;',
      '  color: #4176e6 !important;',
      '}',
      '',
      '/* settings dialog nav: the shell selected cell is a deep-blue fill */',
      S + ' [data-slot="sidebar.settings"] button[aria-current="true"] {',
      '  color: #ffffff !important;',
      '}',
      '',
      '/* links */',
      S + ' a { color: #2f5fd0; }',
      S + ' a:hover { color: #4176e6; }',
      '',
      '/* pixel buttons: border + hard shadow, steps() press */',
      S + ' button, ' + S + ' [role="button"] {',
      '  border: 2px solid #4176e6 !important;',
      '  box-shadow: 4px 4px 0 #c3d1f2 !important;',
      '  transition: transform .08s steps(2), box-shadow .08s steps(2), background-color .12s steps(3) !important;',
      '}',
      S + ' button:active, ' + S + ' [role="button"]:active {',
      '  transform: translate(2px, 2px);',
      '  box-shadow: 2px 2px 0 #c3d1f2 !important;',
      '}',
      '',
      '/* icon-only buttons (LOGO / glyph buttons): no frame */',
      S + ' button:has(> svg:only-child), ' + S + ' button:has(> img:only-child),',
      S + ' [role="button"]:has(> svg:only-child), ' + S + ' [role="button"]:has(> img:only-child) {',
      '  border-color: transparent !important;',
      '  box-shadow: none !important;',
      '}',
      '',
      '/* session title pill + ALL tabs: no frame, no background; selected tab blue underline */',
      S + ' header nav button,',
      S + ' [role="tablist"] [role="tab"],',
      S + ' [role="tablist"] button {',
      '  border-color: transparent !important;',
      '  box-shadow: none !important;',
      '  background-color: transparent !important;',
      '}',
      S + ' [role="tab"][aria-selected="true"]::after, ' + S + ' [role="tab"][data-active="true"]::after {',
      '  background: #4176e6 !important;',
      '}',
      '',
      '/* dropdown menu items: no frame */',
      S + ' [role="menu"] button, ' + S + ' [role="menu"] [role="button"],',
      S + ' [role="menuitem"], ' + S + ' [role="menuitemradio"], ' + S + ' [role="menuitemcheckbox"],',
      S + ' [role="listbox"] [role="option"], ' + S + ' [role="listbox"] button {',
      '  border-color: transparent !important;',
      '  box-shadow: none !important;',
      '}',
      '',
      '/* inputs: border removed, white field + focus underline */',
      S + ' input, ' + S + ' select, ' + S + ' [contenteditable="true"] {',
      '  background-color: #ffffff !important;',
      '  border: none !important;',
      '  color: #1c2c56 !important;',
      '  caret-color: #4176e6 !important;',
      '}',
      '/* textarea: TRANSPARENT background (composer glyph layer); color non-important */',
      S + ' textarea {',
      '  background-color: transparent !important;',
      '  border: none !important;',
      '  color: #1c2c56;',
      '  caret-color: #4176e6 !important;',
      '}',
      S + ' input:focus, ' + S + ' textarea:focus, ' + S + ' select:focus, ' + S + ' [contenteditable="true"]:focus {',
      '  border: none !important;',
      '  box-shadow: 0 2px 0 #4176e6 !important;',
      '}',
      '',
      '/* focus outline removed for text/logo; kept on real buttons */',
      S + ' :focus-visible { outline: none !important; }',
      S + ' button:focus-visible, ' + S + ' [role="button"]:focus-visible {',
      '  outline: 2px solid #4176e6 !important; outline-offset: 1px;',
      '}',
      '',
      '/* inline text chips: no border, soft background only */',
      S + ' code, ' + S + ' kbd, ' + S + ' samp {',
      '  background-color: #e3ebfc !important;',
      '  border: none !important;',
      '}',
      '/* block code stays a framed terminal panel */',
      S + ' pre {',
      '  background-color: #e3ebfc !important;',
      '  border: 2px solid #c3d1f2 !important;',
      '  box-shadow: 6px 6px 0 #c3d1f2;',
      '}',
      S + ' blockquote { border-left: 4px solid #4176e6 !important; background: #e3ebfc; }',
      S + ' hr { border: none !important; border-top: 2px solid #c3d1f2 !important; }',
      S + ' table, ' + S + ' th, ' + S + ' td { border-color: #c3d1f2 !important; }',
      '',
      S + ' ::selection { background: #4176e6; color: #ffffff; }',
      '',
      '/* pixel scrollbars */',
      S + ' ::-webkit-scrollbar { width: 12px; height: 12px; }',
      S + ' ::-webkit-scrollbar-track { background: #e9effc; }',
      S + ' ::-webkit-scrollbar-thumb { background: #c3d1f2; border: 2px solid #e9effc; }',
      S + ' ::-webkit-scrollbar-thumb:hover { background: #4176e6; }',
      S + ' * { scrollbar-color: #c3d1f2 #e9effc; }',
    ].join("\n");

    /**
     * Client plugin body: register the skin, then inject the stylesheet.
     * Both side effects belong to the plugin fiber and roll back on disable.
     * @param {import('@deepseek-ai/dsh-client-runtime/client').ClientContext} ctx
     */
    function apply(ctx) {
      // 1. Skin registration (no-op where the theme service is absent).
      var theme = ctx.get && ctx.get("theme");
      if (theme !== undefined && theme !== null && typeof theme.registerSkin === "function") {
        ctx.effect(function () {
          return theme.registerSkin({
            id: SKIN_ID,
            colorScheme: "light",
            label: { zh: "像素终端", en: "Pixel Terminal" },
          });
        }, "dsh-pixterm-theme: skin");
      }

      // 2. Stylesheet (manual <style> tag, removed with the plugin).
      ctx.effect(function () {
        if (typeof document === "undefined") return function () {};
        var existing = document.querySelector("style[data-plugin-css=" + JSON.stringify(STYLE_TAG_ID) + "]");
        if (existing !== null) return function () {};
        var tag = document.createElement("style");
        tag.dataset.pluginCss = STYLE_TAG_ID;
        tag.dataset.plugin = "dsh-pixterm-theme";
        tag.textContent = CSS;
        document.head.appendChild(tag);
        return function () { tag.remove(); };
      }, "dsh-pixterm-theme: css");

      if (typeof console !== "undefined") console.log("[dsh-pixterm-theme] pixel terminal blue (light) skin registered");
    }

    exports.apply = apply;
    exports.name = "dsh-pixterm-theme";
    return module.exports;
  },
});
