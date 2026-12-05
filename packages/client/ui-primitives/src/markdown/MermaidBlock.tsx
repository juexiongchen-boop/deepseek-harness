// MermaidBlock: renders a settled ```mermaid fence as a diagram inside the
// chat reply. Mermaid (~3.4MB) is loaded lazily on first use, so messages
// without diagrams pay nothing. Diagrams render on a transparent background,
// with colored nodes carrying their own light fill + dark text contrast,
// directly on the chat surface. Elements drawn on that background (edges, edge
// labels, subgraph titles) flip their color with the theme so they stay
// legible on both light and dark surfaces. When rendering fails, the raw code
// stays visible so no content is lost.

import { useEffect, useRef, useState } from 'react'
import css from './MermaidBlock.module.css'

interface MermaidModule {
  render(id: string, code: string): Promise<{ svg: string }>
  initialize(config: Record<string, unknown>): void
}

let mermaidModulePromise: Promise<MermaidModule> | undefined
let nextId = 0

/** True while the resolved theme is dark (the shell sets body[data-ds-dark-theme]). */
function isDarkTheme(): boolean {
  return typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme')
}

/** Lazily import the mermaid bundle once per page; configure it per render. */
function loadMermaid(): Promise<MermaidModule> {
  mermaidModulePromise ??= import('mermaid').then(module => module.default as MermaidModule)
  return mermaidModulePromise
}

/**
 * Apply the diagram theme right before each render. Mermaid.initialize is
 * global, so this is safe to call repeatedly: every diagram on the page is
 * reconfigured to the same theme each time. The transparent background means
 * edges, edge labels, and subgraph titles sit directly on the chat surface, so
 * those colors flip with the theme — bright on dark, dark on light. Node fills
 * stay light-on-dark-text in both themes (they carry their own contrast).
 */
function configureMermaid(mermaid: MermaidModule): void {
  const dark = isDarkTheme()
  mermaid.initialize({
    startOnLoad: false,
    // strict + SVG text labels: model-authored diagram source can contain
    // arbitrary text, so no HTML labels and no script execution.
    securityLevel: 'strict',
    // Never let mermaid draw its own "Syntax error in text" bomb graphic:
    // by default a failed render() leaves that error SVG inside a stray
    // <div id="d<id>"> appended to document.body, outside React's tree.
    // With suppressErrorRendering, render() instead removes its temporary
    // elements and just throws, so the React fallback below stays the only
    // error surface.
    suppressErrorRendering: true,
    theme: 'base',
    fontFamily: '"Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif',
    flowchart: { htmlLabels: false, curve: 'basis', nodeSpacing: 36, rankSpacing: 48, useMaxWidth: false },
    themeVariables: {
      fontSize: '16px',
      // Default node (used when a diagram carries no classDef styling):
      // light fill + dark text, self-contained contrast in both themes.
      primaryColor: '#dbeafe', primaryTextColor: '#0f172a', primaryBorderColor: '#1d4ed8',
      secondaryColor: '#dcfce7', secondaryTextColor: '#0f172a', secondaryBorderColor: '#15803d',
      tertiaryColor: '#ede9fe', tertiaryTextColor: '#0f172a', tertiaryBorderColor: '#6d28d9',
      // Elements drawn on the transparent background follow the theme.
      lineColor: dark ? '#cbd5e1' : '#475569',
      textColor: dark ? '#e2e8f0' : '#0f172a',
      mainBkg: 'transparent',
      nodeBorder: '#334155',
      clusterBkg: dark ? 'transparent' : '#f1f5f9',
      clusterBorder: dark ? '#94a3b8' : '#64748b',
      edgeLabelBackground: 'transparent',
      noteBkgColor: '#fef9c3', noteBorderColor: '#a16207', noteTextColor: '#0f172a',
      labelTextColor: dark ? '#e2e8f0' : '#0f172a',
    },
  })
}

export interface MermaidBlockProps {
  /** The fenced diagram source (info string removed). */
  code: string
}

export function MermaidBlock({ code }: MermaidBlockProps) {
  const idRef = useRef<string>(`mermaid-block-${nextId++}`)
  const [svg, setSvg] = useState('')
  const [error, setError] = useState('')
  const [themeVersion, setThemeVersion] = useState(0)

  // Re-render already-settled diagrams when the theme flips, so their
  // background-anchored colors (edges, labels, subgraph titles) stay legible.
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeVersion(v => v + 1))
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let alive = true
    setSvg('')
    setError('')
    // mermaid renders into a temporary <div id="d<id>"><svg id="<id>">
    // appended directly to document.body. suppressErrorRendering already
    // removes it on failure; this clears any residue regardless of where a
    // throw happened. Direct-child-of-body check deliberately excludes the
    // successfully rendered SVG, which lives inside our own wrap div.
    const cleanupLeakedElements = () => {
      for (const id of [`d${idRef.current}`, idRef.current]) {
        const element = document.getElementById(id)
        if (element?.parentElement === document.body) element.remove()
      }
    }
    void loadMermaid()
      .then(async (mermaid) => {
        configureMermaid(mermaid)
        const result = await mermaid.render(idRef.current, code.trim())
        if (!alive) return
        setSvg(result.svg)
      })
      .catch((failure: unknown) => {
        cleanupLeakedElements()
        if (!alive) return
        setError(String(failure))
      })
    return () => {
      alive = false
      cleanupLeakedElements()
    }
  }, [code, themeVersion])

  if (error !== '') {
    // Render failure keeps the source visible: a diagram is a nice-to-have,
    // the model's words must never disappear behind it.
    return (
      <div className={css.fallback}>
        <div className={css.fallbackBadge}>mermaid 渲染失败</div>
        <pre className={css.fallbackCode}>{code}</pre>
      </div>
    )
  }
  if (svg === '') {
    return <div className={css.loading} />
  }
  // Mermaid's svg output is generated from the fenced source by the library
  // itself (strict security level), the sanctioned innerHTML path.
  return <div className={css.wrap} dangerouslySetInnerHTML={{ __html: svg }} />
}
