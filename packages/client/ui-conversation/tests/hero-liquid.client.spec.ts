// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  createHeroLiquidRenderer, HERO_LIQUID_BASE_SIZE, HERO_LIQUID_BLUR, HERO_LIQUID_CENTER_AIR, HERO_LIQUID_MIN_SCALE,
  HERO_LIQUID_FRAGMENT_SHADER, HERO_LIQUID_OPACITY, HERO_LIQUID_ORANGE_CAP,
  HERO_LIQUID_PERIOD,
} from '../src/client/skeleton/HeroLiquidBlob.ts'

describe('hero liquid renderer configuration', () => {
  it('locks the approved motion, blur, opacity, orange cap and central air', () => {
    expect(HERO_LIQUID_PERIOD).toBe(8)
    expect(HERO_LIQUID_BLUR).toBe(22)
    expect(HERO_LIQUID_BASE_SIZE).toBe(360)
    expect(HERO_LIQUID_MIN_SCALE).toBe(0.75)
    expect(HERO_LIQUID_OPACITY).toBe(0.55)
    expect(HERO_LIQUID_ORANGE_CAP).toBe(0.15)
    expect(HERO_LIQUID_CENTER_AIR).toBe(0.44)
  })

  it('keeps a rounded organic outline instead of a long strip', () => {
    expect(HERO_LIQUID_PERIOD).toBe(8)
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('sp=p+(q-.5)*.30')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('boundary=.77+.10*sin(3.*ang+ph)+.065*sin(5.*ang-2.*ph)')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('(fbm(p*2.2+tp*.16)-.5)*.14')
    expect(HERO_LIQUID_FRAGMENT_SHADER).not.toContain('sp.x*=mix')
  })

  it('adds independent wander and expanding water ripples', () => {
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('wander')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('wander*.65')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('rippleDistance=length((p-vec2(0.,.55))*vec2(.93,1.06))')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('rippleWave')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('shrink=.5-.5*cos(ph)')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('rippleVisibility=smoothstep(.35,.85,shrink)')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('ripplePhase=fract(u_time/4.)')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('ripplePhase2=fract(u_time/4.+.5)')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('ripplePhase*1.35')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('ripplePhase2*1.35')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('rippleDistance*24.-ph*2.)*.028*rippleVisibility')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('ring1')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('ring2')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('alpha=max(alpha,(ring1+ring2)*.60*canvasFade)')
  })

  it('keeps separate blue and orange layers with backdrop-aware compositing', () => {
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('blueLayer')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('orangeLayer')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('screened')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('overWhite')
    expect(HERO_LIQUID_FRAGMENT_SHADER).toContain('smoothstep(.60,.72,of)')
    expect(HERO_LIQUID_FRAGMENT_SHADER).not.toContain('orangeBlob')
    expect(HERO_LIQUID_FRAGMENT_SHADER).not.toContain('paintAccent')
  })
})

describe('hero liquid renderer fallback and lifecycle', () => {
  it('degrades to a static canvas when WebGL is unavailable and disposes safely', () => {
    const renderer = createHeroLiquidRenderer()
    expect(renderer.supported).toBe(false)
    const frame = renderer.render(0)
    expect(frame).toBeInstanceOf(HTMLCanvasElement)
    renderer.dispose()
    expect(renderer.supported).toBe(false)
    expect(renderer.render(0)).toBeNull()
    expect(() => renderer.dispose()).not.toThrow()
  })
})
