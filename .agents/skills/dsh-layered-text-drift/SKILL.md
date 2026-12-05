---
name: dsh-layered-text-drift
description: Use when a text control's caret or selection drifts away from its visible glyphs — progressively with content length, at line wraps, or after IME composition commits — in the deepseek-harness Web GUI (the two-layer composer) or any overlay text rendering, to classify the divergence from the symptom shape, prove the divergent metric with live in-page probes, fix it by construction, and verify the rebuilt artifact actually reaches the browser.
---

# Diagnosing Layered-Text Caret Drift

The composer and controls like it paint text twice: a `<textarea>` owns the value, selection, and caret but renders its glyphs `color: transparent`, while a sibling backdrop `div` paints every visible glyph (plus highlights, chips, and ghost hints), and a hidden mirror `div` sizes the stack and measures the caret. Three layers stay aligned only by sharing every text metric — any single-property divergence shows up as a caret that leaves its glyphs. This skill is the diagnosis-and-fix sequence for that failure class.

## Classify by symptom shape first

The drift pattern names the cause class before any file is opened:

| Symptom shape | Cause class |
|---|---|
| Offset grows per character typed, in every script | A per-glyph advance metric differs between layers: `letter-spacing`, `word-spacing`, `font-size`, `font-family`, `font-kerning`, `font-feature-settings` |
| Constant offset from the first character | A box metric differs: `padding`, `border`, `text-indent` |
| Divergence appears or jumps only once lines wrap | Wrap width or wrap rules differ: a space-consuming scrollbar on one layer, or `overflow-wrap` / `word-break` honored by one layer only |
| Vertical gap grows per line | `line-height` differs |
| Caret lands before the last character after an IME commit, intermittently | Not metrics — an engine caret-placement race; see the IME section below |

Use sibling controls as the control group: a plain single-layer `<input>` (search bars, settings fields) cannot drift, because its caret and glyphs are the same element. "The search bar is fine" confirms a layering divergence, not a font-rendering or OS-scaling problem.

## Map the serving artifact before concluding anything

The composer's layers live in `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` and `InputBar.module.css`; the design contract and its measured history are in [the two-layers-one-scrollport Agent Note](../../notes/implemented/bug-fix/2026-07-31-composer-text-layers-share-one-scrollport.md).

In the deepseek-harness Web GUI, know which build artifact serves the component before probing or rebuilding:

- Client plugins under `packages/client/*` build to each package's `lib/client.js` via tsdown and are served at `/plugins/<id>/client.js`. Rebuild them with `pnpm run build:lib:client` from the repository root; `pnpm run dev:web` watches and rebuilds them live with HMR.
- The `apps/web` vite dist is the shell only (base styles, theme sheets, boot). `pnpm --filter @deepseek-ai/dsh-web-frontend build` never touches plugin code such as the composer.

Always run a positive control when probing a built artifact: probe a string that must exist (an element tag, a universal token) before treating a signature's absence as evidence of staleness. Probing the shell dist for composer signatures (`data-input-backdrop`, `caret-color`) "proves" nothing — the composer was never in that artifact.

## Measure the live page, not the source

The cascade includes global sheets, UA form-control rules, and possibly nested `@media`/`@layer` blocks, so static CSS reading cannot name the winning value — computed styles can. jsdom has no layout and loads no stylesheet: no unit spec can observe this failure class; measurement belongs to the browser.

Run this in the app's DevTools console with the draft present. It returns one line:

```js
(() => {
  const ta = document.querySelector('[data-composer-card] textarea')
  const bd = ta && document.querySelector('[data-input-backdrop]')
  if (!ta || !bd) return 'NO-LAYERED-CONTROL'
  const A = getComputedStyle(ta), B = getComputedStyle(bd)
  const d = ['fontFamily','fontSize','fontWeight','fontStyle','fontStretch','fontKerning',
    'fontFeatureSettings','fontVariantLigatures','letterSpacing','wordSpacing','textIndent',
    'textTransform','lineHeight','tabSize','wordBreak','overflowWrap','whiteSpace',
    'paddingTop','paddingRight','paddingBottom','paddingLeft']
    .filter(p => A[p] !== B[p])
  return d.length ? 'DIFF:' + d.map(p => `${p}=[${A[p]}]<>[${B[p]}]`).join(';') : 'ALL-SAME ✓'
})()
```

`DIFF` entries name the divergent property and both values. A per-character advance divergence is the progressive-drift smoking gun (measured case: `letterSpacing=[normal]<>[0.34px]` — a global `body { letter-spacing: 0.02em }` inherited by the div but not the textarea, 0.34px per glyph, accumulating with every character).

When a divergence is found, name the winning rule and its selector so the fix can target its specificity. This hunter recurses into grouping rules (top-level-only scans miss `@media`/`@layer` contents):

```js
(() => {
  const out = []
  const walk = (rules) => {
    for (const r of rules) {
      if (r.cssRules) walk(r.cssRules)
      else if (r.style && r.style.letterSpacing) out.push(`${r.selectorText}→${r.style.letterSpacing}`)
    }
  }
  for (const s of document.styleSheets) { try { walk([...s.cssRules]) } catch { continue } }
  return out.join(' | ') || 'NONE'
})()
```

If styles agree but the symptom persists, measure geometry, not style: collapse a `Range` at successive offsets in the backdrop's text node and in the mirror's, compare `getBoundingClientRect()` left/top per offset, and read the textarea's `scrollLeft` — a growing `scrollLeft` means the textarea scrolls internally instead of wrapping like the divs, and the caret rides the scroll.

## Fix by construction, never by upkeep

- Pin the divergent property on **every** layer in one shared rule. Fixing one layer at a time leaves the next divergence open.
- Win the cascade deliberately: a bare module class (0,1,0) loses to ancestor-qualified global rules and to `!important`. Qualify with the element from the start — `textarea.input, div.mirror, div.backdrop` (0,1,1) — and check the hunter output for what must be beaten.
- Prefer `inherit` over a literal: all layers then resolve one value from the design context, which keeps the design system's tracking inside the control and stays correct if the global value changes.
- Audit the whole property family, not only the flagged one: `letter-spacing` pairs with `word-spacing`; shaping (`font-kerning`, `font-feature-settings`, `font-variant-ligatures`) divergences produce the same symptom at smaller amplitude.

## The IME sibling bug: caret placement after composition commit

Symptom: after committing a candidate with a CJK IME, the caret sits inside the just-committed run (before the last character), intermittently — a TSF IME on Windows can place its commit caret after a single fixed-delay correction has already run. The recipe (implemented in `InputBar.tsx`, covered by the `composition commit caret` spec block in `input-bar.client.spec.tsx`):

1. At `compositionstart`, record the selection end and the value length.
2. At `compositionend`, compute the committed run's end as `openEnd + (newLength − oldLength)` — never blindly `value.length`, which drags a mid-draft composition's caret to the draft end.
3. Assert the caret twice, ~10ms and ~60ms after the event; the second assertion absorbs late engine placement.
4. Cancel the trailing assertion on any deliberate caret gesture (`keydown`, `pointerdown`, `select`, a new `compositionstart`) and whenever the value changed since the first assertion; a stale target must never override the user.
5. Guard focus, unmount, and empty-value paths so pending timers are inert no-ops.

A single fixed-delay snap loses this race by construction: whatever delay is chosen, an engine that lands later wins.

## Verify delivery, then re-measure

A fix that never reaches the browser reads exactly like a fix that does not work. Before re-testing:

1. Rebuild the artifact that serves the component (for the composer: `pnpm run build:lib:client`, not the shell dist build).
2. Restart the serving process when bundles are read at boot; hard-refresh the page (Ctrl+Shift+R); clear site data when a service worker may hold stale assets.
3. A globally installed CLI serves its own embedded frontend — rebuilding a checkout never reaches it. Run the checkout's own CLI.
4. Re-run the computed-style probe and require `ALL-SAME ✓`, then eyeball a long mixed-script draft.

## Anti-patterns

- Declaring a build stale from absent probe strings without a positive control.
- Trusting static CSS reading over computed styles when global sheets participate in the cascade.
- Correcting one layer, or correcting with a literal that forks the design value.
- Unit-testing geometry in jsdom — it reports `scrollHeight === clientHeight` for everything and loads no CSS; geometry assertions belong to the browser lane (see `apps/web/tests/composer-draft-scroll.e2e.ts`).
- One-shot `setTimeout` caret corrections for IME races.
