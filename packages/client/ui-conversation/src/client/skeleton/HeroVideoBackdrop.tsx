// Ambient "particle flow field" texture for the CENTER conversation column.
// A luminous emitter near the hero headline radiates thousands of points
// outward through a curl-style noise field, so they gather into flowing
// wave-like streamlines (white-hot at the core, cooling to cyan/ice blue at
// the rim — the requested 粒子流动). Scoped to the conversation scroll body,
// so the left/right sidebars stay plain clay. Inert (aria-hidden, no pointer
// events); reduced-motion pre-rolls the field and freezes one developed
// frame, the fade-in is CSS.

import { useEffect, useRef } from 'react'
import css from './HeroVideoBackdrop.module.css'
import {
  createHeroLiquidRenderer, HERO_LIQUID_BASE_SIZE, HERO_LIQUID_BLUR, HERO_LIQUID_MIN_SCALE, HERO_LIQUID_OPACITY, HERO_LIQUID_PERIOD,
} from './HeroLiquidBlob.ts'

/** Particle budget per CSS px² of layer area (capped by MAX_PARTICLES). */
const DENSITY = 1 / 320
const MAX_PARTICLES = 4200
/** Emitter position inside the layer, as a fraction of width/height. The
 *  hero composer card is vertically centred in the scroll body, so placing
 *  the emitter at 0.5 hides it (and the particle-spawn burst) behind the
 *  card — streams read as flowing out from behind the input. */
const EMITTER_X = 0.5
const EMITTER_Y = 0.52
/** Noise field scale (smaller = broader streamlines) and swirl strength. */
const FIELD_SCALE = 0.002
const SWIRL = 0.16
/** Trail dissolve per frame; lower = longer luminous trails. */
const FADE_ALPHA = 0.09
/** Cursor influence radius, px. */
const CURSOR_RADIUS = 260
/** Simulation steps pre-rolled when reduced motion freezes the field. */
const PREROLL_STEPS = 240

/** One flowing point: position, velocity, age and size. */
interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  size: number
}

/** Deterministic value-noise permutation table (seeded, no Math.random). */
function buildPermutation(): Uint8Array {
  const p: number[] = []
  for (let i = 0; i < 256; i++) p[i] = i
  let seed = 1337
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    const t = p[i] as number
    p[i] = p[j] as number
    p[j] = t
  }
  const perm = new Uint8Array(512)
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255] as number
  return perm
}

const fadeCurve = (t: number): number => t * t * (3 - 2 * t)

/** The particle-flow layer for the conversation column. Mounted in the hero
 *  phase; the session phase unmounts it with the rest of the hero.
 *  @returns the inert layer hosting the canvas. */
export function HeroVideoBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) return
    const context = canvas.getContext('2d')
    // No 2d surface (jsdom / unsupported engine): decoration only, bail out.
    if (context === null) return
    const host = canvas.parentElement
    if (host === null) return

    const perm = buildPermutation()
    const liquid = createHeroLiquidRenderer()

    const noise2 = (x: number, y: number): number => {
      const xi = Math.floor(x) & 255
      const yi = Math.floor(y) & 255
      const xf = x - Math.floor(x)
      const yf = y - Math.floor(y)
      const u = fadeCurve(xf)
      const v = fadeCurve(yf)
      const a = perm[xi + (perm[yi] as number)] as number
      const b = perm[xi + 1 + (perm[yi] as number)] as number
      const c = perm[xi + (perm[yi + 1] as number)] as number
      const d = perm[xi + 1 + (perm[yi + 1] as number)] as number
      const l1 = a + (b - a) * u
      const l2 = c + (d - c) * u
      return (l1 + (l2 - l1) * v) / 255
    }

    /** Flow-field angle at a point: layered noise, slowly rotating over time. */
    const fieldAngle = (x: number, y: number, t: number): number => {
      const n = noise2(x * FIELD_SCALE + t * 0.08, y * FIELD_SCALE - t * 0.05)
      const n2 = noise2(x * FIELD_SCALE * 2.3 - t * 0.04, y * FIELD_SCALE * 2.3 + t * 0.06)
      return n * Math.PI * 4 + n2 * Math.PI * 2
    }

    /** Resolve the layer's effective backdrop colour (walk ancestors past
     *  transparent backgrounds) so trail fades dissolve into the real page. */
    const backdropOf = (): string => {
      let node: HTMLElement | null = host
      while (node !== null) {
        const value = getComputedStyle(node).backgroundColor
        const match = /rgba?\(([^)]+)\)/.exec(value)
        if (match !== null) {
          const parts = (match[1] as string).split(',').map(s => Number.parseFloat(s))
          const alpha = parts.length > 3 ? (parts[3] as number) : 1
          if (alpha > 0) {
            return String(parts[0]) + ',' + String(parts[1]) + ',' + String(parts[2])
          }
        }
        node = node.parentElement
      }
      return document.body.hasAttribute('data-ds-dark-theme') ? '5,8,14' : '255,255,255'
    }

    let width = 0
    let height = 0
    let time = 0
    let pulse = 0
    let rafId = 0
    let last = performance.now()
    let reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    let dark = document.body.hasAttribute('data-ds-dark-theme')
    let backdrop = backdropOf()
    let particles: Particle[] = []
    let hostRect = host.getBoundingClientRect()
    const cursor = { x: -1e9, y: -1e9, vx: 0, vy: 0 }

    const emitterX = (): number => width * EMITTER_X
    const emitterY = (): number => height * EMITTER_Y

    const spawn = (p: Particle, fresh = false): void => {
      const angle = Math.random() * Math.PI * 2
      const r = Math.pow(Math.random(), 0.5) * 14
      p.x = emitterX() + Math.cos(angle) * r
      p.y = emitterY() + Math.sin(angle) * r
      const speed = 1.4 + Math.random() * 2.8 + pulse * 4
      p.vx = Math.cos(angle) * speed
      p.vy = Math.sin(angle) * speed
      p.life = fresh ? Math.floor(Math.random() * 200) : 0
      p.maxLife = 140 + Math.random() * 220
      p.size = 0.4 + Math.random() * 1.1
    }

    const seedParticles = (): void => {
      const count = Math.max(400, Math.min(MAX_PARTICLES, Math.floor(width * height * DENSITY)))
      particles = []
      for (let i = 0; i < count; i++) {
        const p = {} as Particle
        spawn(p, true)
        particles.push(p)
      }
    }

    /** Particle colour: white-hot near the core, cooling through cyan into
     *  ice/deep blue with distance; light theme inks in theme blues instead. */
    const colorOf = (dist: number): [number, number, number] => {
      const g = Math.min(dist / (Math.max(width, height) * 0.55), 1)
      if (dark) {
        if (g < 0.15) {
          const k = g / 0.15
          return [255 - k * 30, 255 - k * 15, 255 - k * 5]
        }
        if (g < 0.55) {
          const k = (g - 0.15) / 0.4
          return [225 - k * 148, 240 - k * 56, 250 - k * 5]
        }
        const k = (g - 0.55) / 0.45
        return [77 - k * 62, 184 - k * 120, 245 - k * 60]
      }
      if (g < 0.2) {
        const k = g / 0.2
        return [255 - k * 5, 255 - k * 3, 255 - k * 0]
      }
      const k = (g - 0.2) / 0.8
      return [250 - k * 20, 252 - k * 12, 255 - k * 0]
    }

    /** Advance and paint every particle once (no trail fade — callers own it). */
    const step = (): void => {
      time += 0.016
      pulse *= 0.94
      const ex = emitterX()
      const ey = emitterY()
      context.globalCompositeOperation = dark ? 'lighter' : 'source-over'
      for (const p of particles) {
        // Distance first: the burst is radial near the emitter, and the noise
        // field only takes over as particles travel outward — this keeps the
        // ejection a full 360° spray instead of a one-sided jet.
        let dx = p.x - ex
        let dy = p.y - ey
        const dist = Math.sqrt(dx * dx + dy * dy) || 1
        dx /= dist
        dy /= dist

        // The field may bend trajectories but never dominates them (capped
        // blend), so the burst keeps its full 360° radial symmetry while the
        // noise only ripples the outbound streams into wave-like lines.
        const fieldBlend = Math.min(dist / 200, 0.65)
        const angle = fieldAngle(p.x, p.y, time)
        p.vx += Math.cos(angle) * 0.1 * fieldBlend
        p.vy += Math.sin(angle) * 0.1 * fieldBlend

        // Radial thrust is the primary engine; the swirl adds rotation.
        p.vx += dx * 0.12 - dy * SWIRL * 0.02 * fieldBlend
        p.vy += dy * 0.12 + dx * SWIRL * 0.02 * fieldBlend

        // The cursor bends the field as it crosses the hero column.
        const mdx = cursor.x - p.x
        const mdy = cursor.y - p.y
        const md = Math.sqrt(mdx * mdx + mdy * mdy)
        if (md < CURSOR_RADIUS && md > 1) {
          const f = (1 - md / CURSOR_RADIUS) * 0.18
          p.vx += (mdy / md) * f * 2.0 - cursor.vx * 0.004 * (1 - md / CURSOR_RADIUS)
          p.vy += (-mdx / md) * f * 2.0 - cursor.vy * 0.004 * (1 - md / CURSOR_RADIUS)
        }

        p.vx *= 0.985
        p.vy *= 0.985
        p.x += p.vx
        p.y += p.vy
        p.life++
        if (p.life > p.maxLife || p.x < -20 || p.x > width + 20 || p.y < -20 || p.y > height + 20) {
          spawn(p)
          continue
        }

        const [r, g, b] = colorOf(dist)
        const fadeIn = Math.min(p.life / 20, 1)
        const fadeOut = Math.max(1 - p.life / p.maxLife, 0)
        const alpha = 0.8 * fadeIn * fadeOut
        const size = dark ? p.size : p.size * 1.35
        context.fillStyle = 'rgba(' + String(Math.round(r)) + ',' + String(Math.round(g)) + ',' + String(Math.round(b)) + ',' + alpha.toFixed(3) + ')'
        context.fillRect(p.x - size * 0.5, p.y - size * 0.5, size, size)
      }
    }

    /** Two independent liquid color layers, rendered offscreen and composited
     *  here with the existing click pulse. The blur applies only to the liquid;
     *  the particle field and all interactive UI stay sharp. */
    const drawCore = (): void => {
      const ex = emitterX()
      const ey = emitterY()
      const breathe = 0.5 - 0.5 * Math.cos(time / HERO_LIQUID_PERIOD * Math.PI * 2)
      const size = Math.min(HERO_LIQUID_BASE_SIZE, height * 0.82, width * 0.72) * (1 - breathe * (1 - HERO_LIQUID_MIN_SCALE))
      const frame = liquid.render(reduced ? 6 : time)
      if (frame === null || size <= 0) return
      context.save()
      context.globalCompositeOperation = 'source-over'
      context.globalAlpha = HERO_LIQUID_OPACITY
      const scale = 1 + pulse * 0.22
      context.translate(ex, ey)
      context.scale(scale, scale)
      context.translate(-ex, -ey)
      context.filter = `blur(${HERO_LIQUID_BLUR}px)`
      context.drawImage(frame, ex - size / 2, ey - size / 2, size, size)
      context.restore()
      context.filter = 'none'
      context.globalAlpha = 1
    }

    /** One paint pass: dissolve trails into the backdrop, then advance. */
    const paint = (): void => {
      context.globalCompositeOperation = 'source-over'
      context.fillStyle = 'rgba(' + backdrop + ',' + String(dark ? FADE_ALPHA : 0.075) + ')'
      context.fillRect(0, 0, width, height)
      step()
      drawCore()
    }

    /** Match the backing store to the layer box (dpr-aware), reseed, repaint. */
    const resize = (): void => {
      const rect = host.getBoundingClientRect()
      const nextWidth = Math.round(rect.width)
      const nextHeight = Math.round(rect.height)
      if (nextWidth < 1 || nextHeight < 1) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      width = nextWidth
      height = nextHeight
      hostRect = rect
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      canvas.style.width = String(width) + 'px'
      canvas.style.height = String(height) + 'px'
      liquid.resize(width < 600 ? 256 : 384)
      context.globalCompositeOperation = 'source-over'
      context.fillStyle = 'rgb(' + backdrop + ')'
      context.fillRect(0, 0, width, height)
      seedParticles()
      if (reduced) {
        // Reduced motion: pre-roll so the frozen frame shows developed
        // streamlines instead of the bare emitter, then stop the loop.
        for (let i = 0; i < PREROLL_STEPS; i++) paint()
      } else {
        paint()
      }
    }

    const frame = (now: number): void => {
      // Clamp the delta so a background-tab pause never fast-forwards the field.
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      // The simulation advances on its own fixed beat inside step(); dt only
      // guards the rAF clock here so tab switches cannot burst the field.
      void dt
      paint()
      rafId = requestAnimationFrame(frame)
    }

    const start = (): void => {
      if (reduced || document.hidden) return
      last = performance.now()
      rafId = requestAnimationFrame(frame)
    }

    const onPointerMove = (event: PointerEvent): void => {
      const nx = event.clientX - hostRect.left
      const ny = event.clientY - hostRect.top
      cursor.vx = cursor.x > -1e8 ? nx - cursor.x : 0
      cursor.vy = cursor.y > -1e8 ? ny - cursor.y : 0
      cursor.x = nx
      cursor.y = ny
    }

    const onPointerDown = (event: PointerEvent): void => {
      const nx = event.clientX - hostRect.left
      const ny = event.clientY - hostRect.top
      if (nx >= 0 && nx <= width && ny >= 0 && ny <= height) pulse = 1
    }

    resize()

    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => { resize() })
      resizeObserver.observe(host)
    } else {
      window.addEventListener('resize', resize)
    }

    const reduceQuery = matchMedia('(prefers-reduced-motion: reduce)')
    const onReduceChange = (event: MediaQueryListEvent): void => {
      reduced = event.matches
      cancelAnimationFrame(rafId)
      if (reduced) {
        for (let i = 0; i < PREROLL_STEPS; i++) paint()
      } else {
        start()
      }
    }
    reduceQuery.addEventListener('change', onReduceChange)

    // Theme flip (body[data-ds-dark-theme]) re-picks palette and backdrop, and
    // repaints the base so trails dissolve into the new page colour.
    const themeObserver = new MutationObserver(() => {
      const next = document.body.hasAttribute('data-ds-dark-theme')
      if (next === dark) return
      dark = next
      backdrop = backdropOf()
      context.globalCompositeOperation = 'source-over'
      context.fillStyle = 'rgb(' + backdrop + ')'
      context.fillRect(0, 0, width, height)
      if (reduced) {
        for (let i = 0; i < PREROLL_STEPS; i++) paint()
      }
    })
    themeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })

    const onVisibilityChange = (): void => {
      cancelAnimationFrame(rafId)
      if (!document.hidden) start()
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    document.addEventListener('visibilitychange', onVisibilityChange)

    start()

    return () => {
      cancelAnimationFrame(rafId)
      resizeObserver?.disconnect()
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      reduceQuery.removeEventListener('change', onReduceChange)
      themeObserver.disconnect()
      liquid.dispose()
    }
  }, [])

  return (
    <div className={css.layer} data-hero-video="" aria-hidden="true">
      <canvas ref={canvasRef} className={css.canvas} />
    </div>
  )
}
