// Offscreen liquid pigment field for the new-conversation hero. Blue and orange
// are generated as separate color layers, then combined without muddy overlap.
// The caller owns the only rAF and composites this source into its 2D canvas.

export const HERO_LIQUID_PERIOD = 8
export const HERO_LIQUID_BLUR = 22
export const HERO_LIQUID_BASE_SIZE = 360
export const HERO_LIQUID_MIN_SCALE = 0.75
export const HERO_LIQUID_OPACITY = 0.55
export const HERO_LIQUID_ORANGE_CAP = 0.15
export const HERO_LIQUID_CENTER_AIR = 0.44

const VERTEX_SHADER = 'attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.,1.);}'

export const HERO_LIQUID_FRAGMENT_SHADER = `precision highp float;
uniform float u_time;uniform vec2 u_res;
float hash(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x),u.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<4;i++){v+=a*noise(p);p=p*2.03+vec2(11.7,7.3);a*=.5;}return v;}
float orangeField(vec2 q0,vec2 r,vec2 tp){float of=fbm(q0*1.05+vec2(r.y,r.x)*2.8+tp*.16+vec2(.2,.4));return smoothstep(.60,.72,of);}
void main(){
vec2 p=(gl_FragCoord.xy-.5*u_res)/min(u_res.x,u_res.y)*2.;
float ph=u_time/8.*6.28318530718;vec2 tp=vec2(cos(ph),sin(ph));
float shrink=.5-.5*cos(ph);
float rippleVisibility=smoothstep(.35,.85,shrink);
vec2 q0=p*1.32;
vec2 wander=vec2(fbm(tp*.73+vec2(1.7,3.1)),fbm(tp*.81+vec2(4.2,6.4)))-.5;
vec2 q=vec2(fbm(q0+tp*.29+wander*.65),fbm(q0+vec2(3.7,1.2)-tp*.24+wander*.65));
vec2 r=vec2(fbm(q0+2.2*q+vec2(1.7,9.2)+tp*.35),fbm(q0+2.2*q+vec2(8.3,2.8)-tp*.30));
vec2 sp=p+(q-.5)*.30;
float ang=atan(sp.y,sp.x);float rr=length(sp*vec2(.93,1.06));
float boundary=.77+.10*sin(3.*ang+ph)+.065*sin(5.*ang-2.*ph)+(fbm(p*2.2+tp*.16)-.5)*.14;
float rippleDistance=length((p-vec2(0.,.55))*vec2(.93,1.06));
float rippleWave=sin(rippleDistance*24.-ph*2.)*.028*rippleVisibility;
float sd=rr-boundary+rippleWave;float feather=.055+.035*fbm(p*5.5+q);float mask=1.-smoothstep(-feather,feather,sd);
float f0=fbm(q0+3.1*r+tp*.18),f1=fbm(q0+3.1*r+vec2(.035,-.025)+tp*.18);float f=(f0+f1)*.5;
float ribbon=sin((q0.x*.72+q0.y*.46+r.x*2.2+r.y*1.7+f*1.4)*4.+sin(ph)*.64);
float field=f+.13*ribbon;
float orange=orangeField(q0,r,tp)*.48;
vec3 deep=vec3(.051,.451,.784),bright=vec3(.094,.639,1.),coral=vec3(1.,.42,.12),white=vec3(.985,.995,1.);
vec3 blueLayer=mix(deep,bright,smoothstep(.22,.78,f));
vec3 orangeLayer=mix(coral,vec3(1.,.72,.42),r.x*.25);
vec3 col=blueLayer;
float bloom=orange*.20;
float river=1.-smoothstep(.04,.13,abs(field-.5));
float river2=1.-smoothstep(.025,.088,abs(r.x-.51));river=max(river,river2*.42);
float milk=smoothstep(.66,.8,fbm(q0*1.55-r*1.35));
float centerAir=1.-smoothstep(.18,.76,length(p*vec2(1.1,.9)));
float whiteAmount=clamp(river*.82+milk*.42+centerAir*.44,0.,1.);
col=mix(col,white,whiteAmount);
vec3 screened=1.-(1.-col)*(1.-orangeLayer*orange);
vec3 overWhite=mix(col,orangeLayer,orange);
col=mix(screened,overWhite,clamp(whiteAmount*.85,0.,1.));
float rim=1.-smoothstep(0.,.11,abs(sd));col=mix(col,deep,rim*.12*(1.-river));
float light=1.-smoothstep(.08,.95,length(p-vec2(-.28,.32)));col+=light*.015;
float ripplePhase=fract(u_time/4.);
float ripplePhase2=fract(u_time/4.+.5);
float ring1=exp(-pow((rippleDistance-ripplePhase*1.35)*22.,2.))*(1.-ripplePhase)*rippleVisibility;
float ring2=exp(-pow((rippleDistance-ripplePhase2*1.35)*22.,2.))*(1.-ripplePhase2)*rippleVisibility;
float rippleHighlight=clamp((ring1+ring2)*.24,0.,.65);
col=mix(col,vec3(.94,.985,1.),rippleHighlight);
float grain=hash(floor(gl_FragCoord.xy*1.12))-.5;col+=grain*.02;
float glow=exp(-max(sd,0.)*3.8)*(1.-mask);
float alpha=clamp(mask*.88+glow*(.10+bloom*.08),0.,1.);
float canvasFade=1.-smoothstep(.58,1.02,length(p));
alpha*=canvasFade;
vec3 halo=mix(bright,coral,bloom*.75);col=mix(halo,col,mask);
col=mix(col,vec3(.55,.82,1.),clamp((ring1+ring2)*.18,0.,.35));
alpha=max(alpha,(ring1+ring2)*.60*canvasFade);
gl_FragColor=vec4(clamp(col,0.,1.),alpha);
}`

export interface HeroLiquidRenderer {
  readonly supported: boolean
  readonly canvas: HTMLCanvasElement
  resize(size: number): void
  render(time: number): HTMLCanvasElement | null
  getError(): number | null
  dispose(): void
}

function makeFallback(size: number, time: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (context === null) return canvas
  const center = size / 2
  const gradient = context.createRadialGradient(center * 0.8, center * 0.9, size * 0.04, center, center, size * 0.48)
  gradient.addColorStop(0, 'rgba(255,107,31,0.42)')
  gradient.addColorStop(0.18, 'rgba(255,107,31,0.22)')
  gradient.addColorStop(0.42, 'rgba(24,163,255,0.72)')
  gradient.addColorStop(0.72, 'rgba(13,115,200,0.5)')
  gradient.addColorStop(1, 'rgba(24,163,255,0)')
  context.fillStyle = gradient
  context.beginPath()
  context.ellipse(center, center, size * 0.43, size * 0.34, Math.sin(time) * 0.2, 0, Math.PI * 2)
  context.fill()
  const air = context.createRadialGradient(center, center, 0, center, center, size * 0.28)
  air.addColorStop(0, 'rgba(255,255,255,0.62)')
  air.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = air
  context.fillRect(0, 0, size, size)
  return canvas
}

export function createHeroLiquidRenderer(): HeroLiquidRenderer {
  const source = document.createElement('canvas')
  source.width = 384
  source.height = 384
  let gl: WebGLRenderingContext | null = null
  let program: WebGLProgram | null = null
  let buffer: WebGLBuffer | null = null
  let vertexShader: WebGLShader | null = null
  let fragmentShader: WebGLShader | null = null
  let timeLocation: WebGLUniformLocation | null = null
  let resolutionLocation: WebGLUniformLocation | null = null
  let supported = false
  let disposed = false
  let needsRender = true
  let lastRenderTime = Number.NEGATIVE_INFINITY
  let fallback: HTMLCanvasElement | null = null

  const compile = (type: number, text: string): WebGLShader => {
    if (gl === null) throw new Error('WebGL context unavailable')
    const shader = gl.createShader(type)
    if (shader === null) throw new Error('Unable to create shader')
    gl.shaderSource(shader, text)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) ?? 'Shader compilation failed'
      gl.deleteShader(shader)
      throw new Error(message)
    }
    return shader
  }

  try {
    gl = source.getContext('webgl', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    })
    if (gl !== null) {
      vertexShader = compile(gl.VERTEX_SHADER, VERTEX_SHADER)
      fragmentShader = compile(gl.FRAGMENT_SHADER, HERO_LIQUID_FRAGMENT_SHADER)
      program = gl.createProgram()
      if (program === null) throw new Error('Unable to create shader program')
      gl.attachShader(program, vertexShader)
      gl.attachShader(program, fragmentShader)
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) ?? 'Shader link failed')
      }
      gl.useProgram(program)
      buffer = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
      const position = gl.getAttribLocation(program, 'a_pos')
      gl.enableVertexAttribArray(position)
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
      timeLocation = gl.getUniformLocation(program, 'u_time')
      resolutionLocation = gl.getUniformLocation(program, 'u_res')
      supported = true
    }
  } catch {
    supported = false
  }

  const resize = (requested: number): void => {
    const size = Math.max(128, Math.min(384, Math.round(requested)))
    if (source.width === size && source.height === size) return
    source.width = size
    source.height = size
    fallback = null
    needsRender = true
  }

  const render = (time: number): HTMLCanvasElement | null => {
    if (disposed) return null
    if (!supported || gl === null || program === null) {
      if (fallback === null) fallback = makeFallback(source.width, 6)
      return fallback
    }
    if (!needsRender && Math.abs(time - lastRenderTime) < 1 / 30) return source
    gl.viewport(0, 0, source.width, source.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform1f(timeLocation, time)
    gl.uniform2f(resolutionLocation, source.width, source.height)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    needsRender = false
    lastRenderTime = time
    return source
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    supported = false
    if (gl !== null) {
      if (buffer !== null) gl.deleteBuffer(buffer)
      if (program !== null) gl.deleteProgram(program)
      if (vertexShader !== null) gl.deleteShader(vertexShader)
      if (fragmentShader !== null) gl.deleteShader(fragmentShader)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
    fallback = null
  }

  source.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    supported = false
    fallback = null
  })

  return {
    get supported() { return supported },
    canvas: source,
    resize,
    render,
    getError: () => gl === null ? null : gl.getError(),
    dispose,
  }
}
