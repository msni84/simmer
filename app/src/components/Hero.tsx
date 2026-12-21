import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Agent, Status } from '../types'
import { heroCopy, durShort } from '../heroCopy'
import { useTick } from '../api'
import { stage, scrollToEl, onSmoothScroll, smoothScrolling } from '../stage'
import { MorphText } from './MorphText'
import { Orbit } from './hero/Orbit'
import { Hive, Pipeline, Radar } from './hero/Viz'
import type { HeroViz } from '../settings'
import { epoch } from '../utils'

const HeatCore = lazy(() => import('./hero/HeatCore'))

// a WebGL context that can't be created, or a chunk that 404s after a rebuild, would otherwise unmount the whole page
class CoreBoundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onFail() }
  render() { return this.state.failed ? null : this.props.children }
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))

function T({ started, ended }: { started: string | null; ended: string | null }) {
  const now = useTick(ended ? 60000 : 1000)
  if (!started) return <>T+00:00</>
  const s = Math.max(0, ((ended ? new Date(ended).getTime() : now) - new Date(started).getTime()) / 1000)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60)
  const p = (n: number) => String(n).padStart(2, '0')
  return <>T+{h ? `${h}:${p(m)}` : p(m)}:{p(sec)}</>
}

interface Props { light: boolean; data: Status; active: Agent | null; energy: number; reduced: boolean; onPick: (id: string) => void; phaseIdx: Map<string, number>; running: boolean; viz?: HeroViz }

export function Hero({ light, data, energy, reduced, onPick, phaseIdx, viz = 'core' }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const coreRef = useRef<HTMLDivElement | null>(null)
  // the core can mount after the layout effect has run (a viz switch, a late commit on iOS Safari); until the next
  // scroll it then sat at its CSS default, the viewport centre, below the orbit. Mounting positions it at once.
  const applyRef = useRef<() => void>(() => {})
  const setCore = useCallback((el: HTMLDivElement | null) => { coreRef.current = el; if (el) applyRef.current() }, [])
  const copyRef = useRef<HTMLDivElement>(null)
  const cueRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [paused, setPaused] = useState(false)
  const [hidden, setHidden] = useState(document.hidden)
  const [failed, setFailed] = useState(false)
  const [lite, setLite] = useState(false)
  const fail = useCallback(() => setFailed(true), [])
  const onTier = useCallback((t: number) => setLite(t >= 2), [])
  const badge = useRef({ x: 40, y: 26, d: 9 })

  stage.energy = energy
  const small = size.w < 600
  const coreD = small ? Math.min(size.w * 0.6, size.h * 0.34) : Math.min(size.w * 0.34, size.h * 0.52, 500)
  stage.coreD = coreD
  const cyF = small ? 0.36 : 0.42
  // even size: centring an odd-sized canvas lands it on a half pixel, which a 1x screen blurs and shimmers
  // a multiple of 4 keeps W x 1.25 and W x 1.75 whole on fractional screens too
  const W = Math.round(coreD * 0.65) * 4

  useEffect(() => {
    // phones fire resize when the address bar slides away on scroll; that height change is not a new layout,
    // so on touch screens only a width change (rotation) or a big height jump re-sizes the hero
    const touch = window.matchMedia('(pointer: coarse)').matches
    const r = () => setSize(prev => {
      const w = window.innerWidth, h = window.innerHeight
      if (touch && w === prev.w && Math.abs(h - prev.h) < 160) return prev
      return { w, h }
    })
    const v = () => setHidden(document.hidden)
    window.addEventListener('resize', r); document.addEventListener('visibilitychange', v)
    return () => { window.removeEventListener('resize', r); document.removeEventListener('visibilitychange', v) }
  }, [])

  // scroll-linked parallax: the core flies into the degree mark of the logo in the top bar
  useLayoutEffect(() => {
    // the copy block's document top before its transform; reading its rect after the writes forced a layout each frame
    // the sun lands as the top of the copy reaches the header: it stays ahead of the headline, and the copy then scrolls on normally
    let copyTop = 0, dist = 1, barH = 64
    const measure = () => {
      copyTop = 0; for (let n: HTMLElement | null = copyRef.current; n; n = n.offsetParent as HTMLElement | null) copyTop += n.offsetTop
      barH = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 64
      dist = Math.max(size.h * 0.35, copyTop - barH)
    }
    measure()
    let lastP = -1, lastBp = ''
    const apply = () => {
      const el = stageRef.current; if (!el) return
      const { w, h } = size
      // the ring's box leaves out its stroke (r 8, stroke 4.6 in the logo's units), so scale up to the outer edge
      const b = document.querySelector('.topbar .logo-ring')?.getBoundingClientRect()
      if (b && b.width) badge.current = { x: b.left + b.width / 2, y: b.top + b.height / 2, d: b.width * (10.3 / 8) }
      const sx = w / 2, sy = h * cyF
      const core = coreRef.current
      if (reduced) { stage.p = 0; el.style.transform = `translate(0px, ${sy - h / 2}px)`; stage.cx = sx; stage.cy = sy; if (core) core.style.transform = `translate(-50%,-50%) translate(0px, ${sy - h / 2}px)`; return }
      const p = clamp(window.scrollY / dist), e = ease(p)
      if (p === 1 && lastP === 1) return
      lastP = p
      const tx = sx - w / 2 + (badge.current.x - sx) * e, ty = sy - h / 2 + (badge.current.y - sy) * e
      const sc = 1 + (badge.current.d / coreD - 1) * e
      // whole device pixels: a fractional offset makes the browser resample the core and avatars every frame
      const dp = window.devicePixelRatio || 1, snap = (v: number) => Math.round(v * dp) / dp
      el.style.transform = `translate3d(${snap(tx)}px,${snap(ty)}px,0) scale(${sc.toFixed(4)})`
      if (core) { core.style.left = '0px'; core.style.top = '0px'; core.style.transform = `translate3d(${snap(w / 2 + tx - W / 2)}px,${snap(h / 2 + ty - W / 2)}px,0) scale(${sc.toFixed(4)})` }
      if (viz !== 'core') el.style.setProperty('--orbit-o', String(clamp(1 - p * 2.6)))
      el.style.pointerEvents = 'none'
      el.classList.toggle('pickable', p < 0.2)
      const fade = clamp((p - 0.86) / 0.14)
      el.style.opacity = String(1 - fade)
      if (core) {
        core.style.opacity = String(1 - fade)
        // in front of the sticky header once the page is scrolled and the sun or its ring reaches it, so the header never
        // cuts it off. Never at rest: there the order stays header > headline > avatars > sun, so nothing floats over the text
        // and the sun's blend stays behind the avatars. By the time it lifts, the avatars are fading out.
        const up = window.scrollY > 0 && h / 2 + ty - coreD * 0.8 * sc < barH
        core.style.zIndex = up ? '45' : ''
      }
      const bp = fade.toFixed(3)
      if (bp !== lastBp) { lastBp = bp; document.documentElement.style.setProperty('--bp', bp) }
      const cp = copyRef.current
      if (cp) {
        // the copy scrolls with the page and is cut off under the header, so the screen never empties while the sun travels
        const top = copyTop - window.scrollY
        cp.style.clipPath = top < barH ? `inset(${(barH - top).toFixed(0)}px 0 0 0)` : 'none'
      }
      if (cueRef.current) cueRef.current.style.opacity = String(clamp(1 - p * 6))
      stage.p = p; stage.cx = w / 2 + tx; stage.cy = h / 2 + ty
      const off = p > 0.97
      setPaused(prev => (prev === off ? prev : off))
    }
    applyRef.current = () => { lastP = -1; apply() }
    apply()
    let raf = 0
    const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(apply) }
    // with Lenis, apply runs from its scroll event in the same frame; a scroll event plus a rAF trailed by a frame
    const onScroll = () => { if (!smoothScrolling()) later() }
    const offSmooth = onSmoothScroll(apply)
    // the copy's top moves when the headline rewraps or a font swaps in
    const ro = new ResizeObserver(() => { measure(); lastP = -1; later() })
    if (copyRef.current) ro.observe(copyRef.current)
    // pageshow: Safari's back-forward cache restores the page without a resize or scroll
    window.addEventListener('scroll', onScroll, { passive: true }); window.addEventListener('resize', later); window.addEventListener('pageshow', later)
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', later); window.removeEventListener('pageshow', later); offSmooth(); ro.disconnect(); cancelAnimationFrame(raf) }
  }, [size, reduced, coreD, cyF, W, viz])

  const copy = useMemo(() => heroCopy(data), [data])
  const ranS = (new Date(data.run.ended ?? data.now).getTime() - new Date(data.run.started ?? data.now).getTime()) / 1000

  return (
    <section className={'hero2' + (lite ? ' lite' : '')} id="top" aria-label="Live status">
      {viz === 'core' && <div ref={setCore} className={'core-wrap' + (reduced ? ' static' : '')} style={{ width: W, height: W, top: reduced ? size.h * cyF : undefined }} aria-hidden="true">
        {!failed && <CoreBoundary onFail={fail}><Suspense fallback={null}>
          <HeatCore paused={paused || hidden} reduced={reduced} light={light} onFail={fail} onTier={onTier} />
        </Suspense></CoreBoundary>}
        {failed && <div className="core-fallback" style={{ width: coreD, height: coreD }} />}
      </div>}
      <div ref={stageRef} className={'stage' + (reduced ? ' static pickable' : '')} style={{ width: size.w, height: size.h, ['--energy' as string]: energy }}>
        <div className="ambient" style={{ left: '50%', top: '50%', width: coreD * 4.6, height: coreD * 4.6 }} />
        {viz === 'core' && <Orbit agents={data.agents} phaseIdx={phaseIdx} reduced={reduced} onPick={onPick} size={size} />}
        {viz !== 'core' && (() => {
          const props = { agents: data.agents, phases: data.phases, phaseIdx, onPick, nowS: epoch(data.now), reduced, box: { w: Math.min(size.w - (small ? 24 : 96), coreD * 3), h: coreD * (small ? 1.2 : 1.05) } }
          return <div className="viz-wrap">{viz === 'radar' ? <Radar {...props} /> : viz === 'pipeline' ? <Pipeline {...props} /> : <Hive {...props} />}</div>
        })()}
      </div>

      <div className="hero-copy" ref={copyRef}>
        <MorphText text={copy.headline} className="display" />
        {copy.outcome && <p className={'hero-outcome' + (copy.outcome.tone ? ' ' + copy.outcome.tone : '')}>{copy.outcome.text}</p>}
        <p className="dateline mono">
          <span>{data.run.name}</span><i />
          <span>{copy.clock === 'ran' ? `ran ${durShort(ranS)}` : copy.clock === 'stopped' ? <>stopped at <T started={data.run.started} ended={data.run.ended} /></> : <T started={data.run.started} ended={data.run.ended} />}</span><i />
          <span>{copy.phase}</span>
        </p>
        <p className="chips mono">
          {copy.pills.map(p => <span key={p.text} className={p.tone}>{p.text}</span>)}
        </p>
      </div>
      <div className="scroll-cue" ref={cueRef}><button onClick={() => scrollToEl(document.getElementById('overview'))} aria-label="Scroll to the dashboard"><ChevronDown size={18} /></button></div>
    </section>
  )
}
