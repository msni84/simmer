import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { EffectComposer, Bloom } from '@react-three/postprocessing'
import { PerformanceMonitor } from '@react-three/drei'
import * as THREE from 'three'
import { stage } from '../../stage'

const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.); const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.+1.; vec4 s1=floor(b1)*2.+1.; vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.); m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`

const coreVert = /* glsl */ `
varying vec3 vN; varying vec3 vP; varying vec3 vO;
void main(){
  vO = normalize(position);
  vN = normalize(normalMatrix*normal);
  vec4 mv = modelViewMatrix*vec4(position,1.);
  vP = mv.xyz;
  gl_Position = projectionMatrix*mv;
}`

const coreFrag = /* glsl */ `
uniform float uEnergy; uniform float uTime; uniform float uLight;
varying vec3 vN; varying vec3 vP; varying vec3 vO;
${NOISE}
vec3 ramp(float t){
  vec3 c0=vec3(.10,.006,.0), c1=vec3(.62,.08,.0), c2=vec3(1.,.34,.02), c3=vec3(1.,.66,.2), c4=vec3(1.,.95,.82);
  t=clamp(t,0.,1.);
  vec3 c=mix(c0,c1,smoothstep(0.,.3,t));
  c=mix(c,c2,smoothstep(.25,.55,t)); c=mix(c,c3,smoothstep(.5,.8,t)); c=mix(c,c4,smoothstep(.82,1.,t));
  return c;
}
void main(){
  vec3 V = normalize(-vP);
  float ndv = max(dot(normalize(vN),V),0.);
  float fres = pow(1.-ndv,2.4);
  // a slowly turning ball
  float t = uTime;
  float ca = cos(t*.045), sa = sin(t*.045);
  vec3 p = vec3(ca*vO.x + sa*vO.z, vO.y, -sa*vO.x + ca*vO.z);
  vec3 rim = mix(vec3(.55,.09,0.), vec3(1.,.55,.2), uEnergy);
  // contours: glowing iso-lines of a slow field over a dark, shaded ball, lit from the top left
  vec3 N = normalize(vN), L = normalize(vec3(-.5, .6, .65));
  float lam = max(dot(N, L), 0.);
  float f = (snoise(p*1.3 + vec3(0., t*.07, t*.04)) + .35*snoise(p*2.8 - vec3(t*.05)))*6.;
  float g = abs(fract(f - .5) - .5)/max(fwidth(f), 1e-4);
  float line = 1. - min(g/1.2, 1.);
  vec3 col = ramp(.12 + lam*.18) + ramp(.62 + lam*.25)*line + rim*fres*.4;
  col *= .62 + uEnergy*.35;
  // light mode: a pale wash of the dark-mode surface, lifted towards the page colour with the contrast squeezed
  if (uLight > .5) { vec3 c = min(col*1.9 + vec3(.16,.05,0.), vec3(1.,.78,.4)); col = mix(vec3(.985,.975,.955), c, .8); }
  gl_FragColor = vec4(col,1.);
  // a no-op into the composer's linear target; encodes to sRGB when tier 2 draws straight to the canvas
  #include <colorspace_fragment>
}`

const glowVert = /* glsl */ `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`
const glowFrag = /* glsl */ `
uniform float uEnergy; uniform float uTime; uniform float uLight; varying vec2 vUv;
void main(){
  vec2 q = vUv-.5; float d = length(q)*2.;
  float a = pow(max(1.-d,0.), 2.2);
  float core = pow(max(1.-d*1.6,0.), 2.);
  vec3 c = mix(vec3(.75,.1,0.), vec3(1.,.55,.18), uEnergy);
  float breathe = .92 + .08*sin(uTime*1.8);
  vec3 add = c*(a*(.24+uEnergy*.2)+core*uEnergy*.16)*breathe;
  if (uLight > .5) { float al = clamp((a*(.18+uEnergy*.4)+core*uEnergy*.3)*breathe, 0., .75); gl_FragColor = vec4(vec3(1.,.42,.06), al*.8); }
  else gl_FragColor = vec4(add, 1.);
  #include <colorspace_fragment>
}`

// how fast the surface moves, relative to the ring and dust
const SURFACE_SPEED = 0.3

function Scene({ reduced, light, bloomOn }: { reduced: boolean; light: boolean; bloomOn: boolean }) {
  const coreMat = useRef<THREE.ShaderMaterial>(null)
  const glowMat = useRef<THREE.ShaderMaterial>(null)
  const ring = useRef<THREE.Group>(null)
  const bead = useRef<THREE.Mesh>(null)
  const dust = useRef<THREE.Points>(null)
  const bloom = useRef<{ intensity: number } | null>(null)
  const e = useRef(stage.energy)
  // our own clock: the renderer's clock can stay at zero after a pause, which froze the surface
  const clock = useRef({ start: performance.now(), last: performance.now() })
  const phase = useRef({ surface: 0, ring: 0, bead: 0, dust: 0 })
  const R = 0.82

  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uEnergy: { value: 0.2 }, uLight: { value: light ? 1 : 0 } }), [light])
  const glowUniforms = useMemo(() => ({ uTime: { value: 0 }, uEnergy: { value: 0.2 }, uLight: { value: light ? 1 : 0 } }), [light])
  const dustGeo = useMemo(() => {
    const n = 700, pos = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const r = R * (1.2 + Math.pow(Math.random(), 1.6) * 1.1), th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1)
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th); pos[i * 3 + 1] = r * Math.cos(ph) * 0.55; pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th)
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); return g
  }, [])

  useFrame(() => {
    const now = performance.now(), ck = clock.current
    const dt = Math.min(0.1, (now - ck.last) / 1000); ck.last = now
    const target = Math.min(1, stage.energy + stage.pulse * 0.35)
    e.current += (target - e.current) * (reduced ? 1 : 1 - Math.exp(-dt * 1.6))
    stage.pulse *= Math.exp(-dt * 3)
    // the look stays at its calm idle level; activity only nudges it
    const en = 0.18 + e.current * 0.12
    // write to the materials' own uniforms: they hold copies of the objects passed in
    // every clock advances by dt x rate; angle = time x rate would jump whenever the rate changes
    const ph = phase.current, step = reduced ? 0 : dt
    ph.surface += step * SURFACE_SPEED * (0.5 + en * 0.4)
    ph.ring += step * (0.08 + en * 0.25); ph.bead += step * (0.5 + en * 1.4); ph.dust += step * (0.03 + en * 0.14)
    for (const m of [coreMat.current, glowMat.current]) if (m) { m.uniforms.uTime.value = reduced ? 3.2 * SURFACE_SPEED : ph.surface; m.uniforms.uEnergy.value = en }
    if (bloom.current) bloom.current.intensity = light ? 0.18 + en * 0.15 : 0.4 + en * 0.25
    if (!reduced) {
      if (ring.current) ring.current.rotation.z = ph.ring
      if (bead.current) { const a = ph.bead; bead.current.position.set(Math.cos(a) * R * 1.5, Math.sin(a) * R * 1.5, 0) }
      if (dust.current) dust.current.rotation.y = ph.dust
    }
  })

  const ringCol = useMemo(() => (light ? new THREE.Color('#121214') : new THREE.Color('#ff6a14').multiplyScalar(2.4)), [light])
  return (
    <>
      <color attach="background" args={[light ? '#f7f6f2' : '#000000']} />
      <mesh position={[0, 0, -0.6]} renderOrder={-1}>
        <planeGeometry args={[4.2, 4.2]} />
        <shaderMaterial ref={glowMat} uniforms={glowUniforms} vertexShader={glowVert} fragmentShader={glowFrag} transparent depthWrite={false} blending={light ? THREE.NormalBlending : THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      <mesh>
        <icosahedronGeometry args={[R, 48]} />
        <shaderMaterial ref={coreMat} uniforms={uniforms} vertexShader={coreVert} fragmentShader={coreFrag} toneMapped={false} />
      </mesh>
      <group rotation={[1.2, 0.1, 0.3]}>
        <group ref={ring}>
          <mesh><torusGeometry args={[R * 1.5, 0.006, 8, 220]} /><meshBasicMaterial color={ringCol} toneMapped={false} transparent opacity={light ? 0.3 : 0.85} /></mesh>
          <mesh ref={bead}><sphereGeometry args={[0.035, 16, 16]} /><meshBasicMaterial color={light ? new THREE.Color('#d97b54') : new THREE.Color('#ffd2a0').multiplyScalar(3)} toneMapped={false} /></mesh>
        </group>
        <mesh><torusGeometry args={[R * 1.95, 0.003, 8, 220]} /><meshBasicMaterial color={light ? '#121214' : '#ff7a2a'} toneMapped={false} transparent opacity={light ? 0.12 : 0.22} /></mesh>
      </group>
      <points ref={dust} geometry={dustGeo}>
        <pointsMaterial color={light ? '#8a4a1c' : '#ff9a4a'} size={0.014} transparent opacity={light ? 0.5 : 0.65} depthWrite={false} blending={light ? THREE.NormalBlending : THREE.AdditiveBlending} sizeAttenuation toneMapped={false} />
      </points>
      {bloomOn && <EffectComposer multisampling={0}>
        <Bloom ref={bloom as never} intensity={1} luminanceThreshold={light ? 0.62 : 0.28} luminanceSmoothing={0.5} mipmapBlur radius={0.85} />
      </EffectComposer>}
    </>
  )
}

// renders from our own rAF on every n-th tick, so the rate divides the display's evenly: a time cap on 144 Hz
// gives uneven 2- and 3-tick gaps. invalidate() from outside R3F's loop lands a frame late and halves 60 Hz.
function Pace({ slow, pace }: { slow: boolean; pace: { hz: number; n: number } }) {
  const advance = useThree(s => s.advance)
  const slowRef = useRef(slow)
  slowRef.current = slow
  useEffect(() => {
    let raf = 0, tick = 0, last = 0
    const d: number[] = []
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (last && d.length < 30) {
        d.push(now - last)
        // the slow motion gains nothing above ~60 fps: 120 -> 60, 144 -> 72, 165 -> 55, 240 -> 60
        // the fast end of the deltas, not the median: these ticks already render, and a GPU that cannot hold
        // 120 fps stretches the median, which would read as 80 Hz and lift the cap exactly where it helps most
        if (d.length === 30) { d.sort((a, b) => a - b); pace.hz = 1000 / d[3]; pace.n = Math.max(1, Math.floor(pace.hz / 55)) }
      }
      last = now
      if (++tick % (slowRef.current ? Math.max(1, Math.round(pace.hz / 30)) : pace.n) === 0) advance(now / 1000)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [advance, pace])
  return null
}

const SOFTWARE_GL = /SwiftShader|llvmpipe|softpipe|Basic Render|WARP|Software/i

export default function HeatCore({ paused, reduced, light, onFail, onTier }: { paused: boolean; reduced: boolean; light: boolean; onFail: () => void; onTier?: (tier: number) => void }) {
  // render at whole-number scales only: 1.5x scaled down to a 1x screen made moving lines strobe (measured)
  // so the dpr-1 rung is only for whole 2x+ screens; elsewhere a decline goes straight to bloom off
  const sharp = useMemo(() => { const r = window.devicePixelRatio || 1; return Number.isInteger(r) && r >= 2 }, [])
  // 0 native dpr, 1 dpr 1, 2 no bloom at ~30 fps. Slowness alone never swaps in the CSS core: only a real
  // failure (no context, software GL, a lost context) does
  const [tier, setTier] = useState(0)
  const tierRef = useRef(0)
  // the monitor calls bounds() once per sampling window: count windows to tell consecutive declines apart
  const win = useRef({ n: 0, declined: -10 })
  const pace = useRef({ hz: 60, n: 1 }).current
  const fail = useRef(onFail)
  fail.current = onFail
  const lost = useRef(() => {})
  useEffect(() => () => lost.current(), [])

  const nextTier = () => { const t = tierRef.current; return t === 0 && sharp ? 1 : 2 }
  const decline = () => {
    const next = nextTier(), w = win.current
    // below tier 1 the look changes: wait for a second decline in the next window
    if (next >= 2 && w.declined !== w.n - 1) { w.declined = w.n; return }
    w.declined = -10
    if (next === tierRef.current) return
    tierRef.current = next; setTier(next); onTier?.(next)
  }
  // a busy minute (a compile, a big swarm) should not cost the look for the whole session: after 60 s at a
  // lower tier try one step up, at most twice; a machine that really is slow declines again and stays there
  const retries = useRef(0)
  useEffect(() => {
    if (tier === 0 || retries.current >= 2) return
    const id = window.setTimeout(() => {
      retries.current++
      const up = tierRef.current === 2 && sharp ? 1 : 0
      tierRef.current = up; setTier(up); onTier?.(up)
    }, 60000)
    return () => clearTimeout(id)
  }, [tier, sharp, onTier])
  // a remount starts at tier 0, so the page's lite styling must not outlive this instance
  useEffect(() => { onTier?.(0); return () => onTier?.(0) }, [onTier])
  // judged against the rate we ask for, so the cap itself never reads as a decline. The refresh rate is floored
  // at 60 because it is measured while rendering, and a GPU-bound 25 fps would otherwise set its own bar.
  const bounds = (): [number, number] => {
    win.current.n++
    const t = tierRef.current, target = t >= 2 ? 30 : Math.max(60, pace.hz) / pace.n
    // a steady 30 can be battery saver throttling rAF: it may cost the dpr rung, never the bloom
    const lower = t < 2 && nextTier() >= 2 ? Math.min(target * 0.67, 27) : target * 0.67
    return [lower, target * 0.95]
  }
  const running = !paused && !reduced

  return (
    <Canvas
      camera={{ position: [0, 0, 8], fov: 30 }}
      dpr={tier === 0 || !sharp ? [1, 2] : 1}
      // offset size ignores the scroll scale on .core-wrap; the measured rect would shrink the canvas a second time
      resize={{ scroll: false, offsetSize: true }}
      // while running, Pace drives every frame
      frameloop={reduced && !paused ? 'demand' : 'never'}
      // no MSAA: the scene renders into the composer's own target, so the canvas only ever gets a fullscreen pass.
      // depth stays for tier 2, which renders the scene straight to the canvas.
      // failIfMajorPerformanceCaveat: software GL throws here and the boundary shows the CSS core
      gl={{ antialias: false, depth: true, stencil: false, alpha: false, powerPreference: 'default', failIfMajorPerformanceCaveat: true }}
      onCreated={({ gl }) => {
        gl.setClearColor(light ? '#f7f6f2' : '#000000')
        ;(window as unknown as Record<string, unknown>).__coreGL = 'ok'
        const ctx = gl.getContext(), info = ctx.getExtension('WEBGL_debug_renderer_info')
        if (info && SOFTWARE_GL.test(String(ctx.getParameter(info.UNMASKED_RENDERER_WEBGL)))) { fail.current(); return }
        // three recovers a restored context; one that never comes back would leave a frozen or black disc
        const cv = gl.domElement
        let timer = 0
        const onLost = () => { clearTimeout(timer); timer = window.setTimeout(() => fail.current(), 5000) }
        const onRestored = () => clearTimeout(timer)
        cv.addEventListener('webglcontextlost', onLost); cv.addEventListener('webglcontextrestored', onRestored)
        // R3F forces a context loss on unmount, so the listeners must go first
        lost.current = () => { clearTimeout(timer); cv.removeEventListener('webglcontextlost', onLost); cv.removeEventListener('webglcontextrestored', onRestored) }
      }}
      aria-hidden="true"
    >
      {running && <Pace slow={tier >= 2} pace={pace} />}
      {running && <PerformanceMonitor onDecline={decline} bounds={bounds} />}
      <Scene key={light ? 'l' : 'd'} reduced={reduced} light={light} bloomOn={tier < 2} />
    </Canvas>
  )
}
