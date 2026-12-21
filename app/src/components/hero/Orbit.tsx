import { memo, useEffect, useRef } from 'react'
import type { Agent } from '../../types'
import { nowText, phaseColor, statusOf } from '../../utils'
import { stage } from '../../stage'
import { Avatar } from '../Avatar'

interface Props {
  agents: Agent[]
  phaseIdx: Map<string, number>
  reduced: boolean
  onPick: (id: string) => void
  size: { w: number; h: number }
}

interface Spark { id: string; t0: number; sx: number; sy: number; cx: number; cy: number; done: boolean }
// zi, bf, op: the last values written, so unchanged ones aren't rewritten every frame
interface St { ang: number; dir: number; rn: number; trail: [number, number][]; x: number; y: number; z: number; zi: string; bf: string; op: string }

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return (h >>> 0) / 4294967295 }

const Bubble = memo(function Bubble({ a, idx, size, onPick, register }: { a: Agent; idx: number; size: number; onPick: (id: string) => void; register: (id: string, el: HTMLElement | null) => void }) {
  const st = statusOf(a)
  return (
    <button ref={el => register(a.id, el)} className={`bubble bubble-${st}`} onClick={() => onPick(a.id)} aria-label={`${a.alias}, ${a.role}. ${nowText(a)}`}>
      <span className="bubble-av"><Avatar label={a.label} status={st} size={size} img={a.avatar_url} tint={a.avatar_tint} phaseColor={phaseColor(idx)} /></span>
      {st === 'working' && <span className="bubble-name">{a.alias}</span>}
      <span className="tip" role="tooltip"><b>{a.alias}</b><small>{a.role}</small><em>{nowText(a)}</em></span>
    </button>
  )
})

export function Orbit({ agents, phaseIdx, reduced, onPick, size }: Props) {
  const els = useRef(new Map<string, HTMLElement>())
  const states = useRef(new Map<string, St>())
  const sparks = useRef<Spark[]>([])
  const prevCalls = useRef(new Map<string, number>())
  const fx = useRef<HTMLCanvasElement>(null)
  const live = useRef({ agents, size, reduced })
  live.current = { agents, size, reduced }
  const frameFn = useRef<(dt: number) => void>(() => {})
  // half sizes from a ResizeObserver: reading offsetWidth after the previous bubble's writes flushed style once per bubble
  const half = useRef(new WeakMap<Element, [number, number]>())
  const ro = useRef<ResizeObserver | null>(null)
  if (!ro.current) ro.current = new ResizeObserver(es => { for (const e of es) { const el = e.target as HTMLElement; half.current.set(el, [el.offsetWidth / 2, el.offsetHeight / 2]) } })
  useEffect(() => () => ro.current?.disconnect(), [])
  const register = useRef((id: string, el: HTMLElement | null) => {
    const old = els.current.get(id)
    if (old && old !== el) ro.current?.unobserve(old)
    if (el) {
      // a new element starts with none of the cached writes
      if (el !== old) { const st = states.current.get(id); if (st) st.zi = st.bf = st.op = '' }
      els.current.set(id, el); ro.current?.observe(el)
    } else els.current.delete(id)
  }).current
  const fxDrawn = useRef(false)
  const fxOp = useRef('')

  // spark on every new tool call
  const lastSeen = useRef(performance.now())
  useEffect(() => {
    const now = performance.now()
    // after standby or a hidden tab the first poll brings the whole backlog: record it, don't spark it,
    // or the landing sparks pin the pulse and the core races to "catch up"
    const resync = document.hidden || now - lastSeen.current > 15000
    lastSeen.current = now
    let budget = 10
    for (const a of agents) {
      const prev = prevCalls.current.get(a.id)
      if (prev != null && a.tool_calls > prev && !reduced && !resync && budget > 0) {
        const n = Math.min(a.tool_calls - prev, 3, budget); budget -= n
        for (let i = 0; i < n; i++) sparks.current.push({ id: a.id, t0: now + 80 + Math.random() * 2600, sx: 0, sy: 0, cx: (Math.random() - 0.5) * 60, cy: (Math.random() - 0.5) * 60, done: false })
      }
      prevCalls.current.set(a.id, a.tool_calls)
    }
  }, [agents, reduced])

  frameFn.current = dt => {
    const { agents: ag, size: sz, reduced: red } = live.current
    const cx = sz.w / 2, cy = sz.h / 2, R = stage.coreD / 2
    const maxRx = sz.w / 2 - 30
    const cv = fx.current, ctx = cv?.getContext('2d')
    const co = String(Math.max(0, 1 - stage.p * 2.6))
    if (cv && co !== fxOp.current) { fxOp.current = co; cv.style.opacity = co }
    // past this point the bubbles and fx are fully transparent: zero them once, then only let landed sparks pulse the core
    if (stage.p * 2.6 >= 1) {
      for (const a of ag) {
        const el = els.current.get(a.id); if (!el) continue
        const st = states.current.get(a.id); if (st) st.op = '0'
        if (el.style.opacity !== '0') el.style.opacity = '0'
      }
      if (!red) {
        const now = performance.now()
        sparks.current = sparks.current.filter(sp => {
          if (now < sp.t0) return true
          if (!states.current.has(sp.id)) return false
          if (now - sp.t0 >= 950) { stage.pulse = Math.min(1, stage.pulse + 0.22); return false }
          return true
        })
      }
      return
    }
    // clear only when something is drawn this frame, or once to wipe the last drawn frame
    let prepped = false
    const prep = () => {
      if (!prepped && cv && ctx) { prepped = true; ctx.setTransform(cv.width / sz.w, 0, 0, cv.height / sz.h, 0, 0); ctx.clearRect(0, 0, sz.w, sz.h); ctx.globalCompositeOperation = 'lighter' }
    }
    let idx = -1
    for (const a of ag) {
      idx++
      const el = els.current.get(a.id); if (!el) continue
      const s = statusOf(a)
      const h = hash(a.id)
      let st = states.current.get(a.id)
      const target = s === 'working' ? 1.55 + (h * 3 | 0) * 0.13 : s === 'quiet' ? 1.95 : s === 'done' ? 2.3 + (h * 3 | 0) * 0.12 : 2.6
      if (!st) { st = { ang: idx * 2.39996 + (h - 0.5) * 0.5, dir: h > 0.5 ? 1 : -1, rn: target, trail: [], x: 0, y: 0, z: 0, zi: '', bf: '', op: '' }; states.current.set(a.id, st) }
      st.rn += (target - st.rn) * (red ? 1 : Math.min(1, dt * 1.4))
      const rx = Math.min(st.rn * R, maxRx), ry = rx * 0.4
      const speed = (0.5 / (st.rn * st.rn)) * (s === 'working' ? 1.3 : 0.7)
      // advanced by dt x speed: a0 + t x speed jumped the bubble when its speed changed
      st.ang += red ? 0 : dt * speed * st.dir
      const ang = st.ang
      const tilt = -0.2 + h * 0.1
      const ex = Math.cos(ang) * rx, ey = Math.sin(ang) * ry
      const x = cx + ex * Math.cos(tilt) - ey * Math.sin(tilt), y = cy + ex * Math.sin(tilt) + ey * Math.cos(tilt)
      const z = Math.sin(ang) * st.dir
      st.x = x; st.y = y; st.z = z
      const base = s === 'working' ? 1.0 : s === 'quiet' ? 0.9 : 0.8
      const sc = (0.74 + 0.26 * (z + 1) / 2) * base * (sz.w < 600 ? 0.86 : 1)
      let hs = half.current.get(el)
      if (!hs) { hs = [el.offsetWidth / 2, el.offsetHeight / 2]; half.current.set(el, hs) }
      const [hw, hh] = hs
      const dp = window.devicePixelRatio || 1
      el.style.transform = `translate3d(${Math.round((x - hw) * dp) / dp}px,${Math.round((y - hh) * dp) / dp}px,0) scale(${sc.toFixed(3)})`
      const zi = String(z < 0 ? 1 + Math.round((z + 1) * 3) : 8 + Math.round(z * 3))
      if (zi !== st.zi) { st.zi = zi; el.style.zIndex = zi }
      // a light depth cue for the far side only; heavier blur read as a rendering fault on 1x screens
      const blur = z < -0.3 ? Math.round((-z - 0.3) * 1.6 * 2) / 2 : 0
      // solid in front of the core; only the far side of the orbit fades, and agents not at work (done, queued) stay dimmed
      let behind = z < 0 ? 0.55 + 0.45 * (z + 1) : 1
      // on the far side, crossing the core's disc reads as passing behind it: fade almost out over the disc
      if (z < 0) { const d = Math.hypot(x - cx, y - cy), k = Math.min(1, Math.max(0, (d - R * 0.7) / (R * 0.4))); behind *= 0.12 + 0.88 * k }
      const op = (s === 'done' ? 0.62 : s === 'queued' ? 0.4 : 1) * behind * Math.max(0, 1 - stage.p * 2.6)
      // 'none' rather than blur(0px), so front-side bubbles carry no filter at all
      const bf = blur ? `blur(${blur}px)` : 'none'
      if (bf !== st.bf) { st.bf = bf; el.style.setProperty('--blur-f', bf) }
      const o = op.toFixed(2)
      if (o !== st.op) { st.op = o; el.style.opacity = o }
      if (s === 'working' && ctx && !red) {
        st.trail.push([x, y]); if (st.trail.length > 18) st.trail.shift()
        if (st.trail.length > 1) prep()
        for (let i = 1; i < st.trail.length; i++) {
          const k = i / st.trail.length
          ctx.strokeStyle = `rgba(255,${110 + 60 * k | 0},40,${(k * 0.35).toFixed(3)})`; ctx.lineWidth = 1 + k * 2.2; ctx.lineCap = 'round'
          ctx.beginPath(); ctx.moveTo(st.trail[i - 1][0], st.trail[i - 1][1]); ctx.lineTo(st.trail[i][0], st.trail[i][1]); ctx.stroke()
        }
      } else if (st.trail.length) st.trail.length = 0
    }
    if (ctx && !red) {
      const now = performance.now(), keep: Spark[] = []
      for (const sp of sparks.current) {
        if (now < sp.t0) { keep.push(sp); continue }
        const st = states.current.get(sp.id); if (!st) continue
        const k = (now - sp.t0) / 950
        if (k >= 1) { stage.pulse = Math.min(1, stage.pulse + 0.22); continue }
        prep()
        const e = k * k * (3 - 2 * k)
        const tx = cx + sp.cx * 0.4, ty = cy + sp.cy * 0.4
        const mx = (st.x + tx) / 2 + (cy - st.y) * 0.25, my = (st.y + ty) / 2 - (cx - st.x) * 0.25
        const px = (1 - e) * (1 - e) * st.x + 2 * (1 - e) * e * mx + e * e * tx, py = (1 - e) * (1 - e) * st.y + 2 * (1 - e) * e * my + e * e * ty
        for (let i = 0; i < 5; i++) {
          const kk = Math.max(0, e - i * 0.035), qx = (1 - kk) * (1 - kk) * st.x + 2 * (1 - kk) * kk * mx + kk * kk * tx, qy = (1 - kk) * (1 - kk) * st.y + 2 * (1 - kk) * kk * my + kk * kk * ty
          ctx.fillStyle = `rgba(255,${150 + i * 18},${70 + i * 20},${(0.9 - i * 0.17).toFixed(2)})`
          ctx.beginPath(); ctx.arc(qx, qy, 3.2 - i * 0.5, 0, 6.283); ctx.fill()
        }
        void px; void py
        keep.push(sp)
      }
      sparks.current = keep
    }
    if (!prepped && fxDrawn.current && cv && ctx) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height) }
    fxDrawn.current = prepped
  }

  // main loop
  useEffect(() => {
    let raf = 0, last = performance.now(), frames = 0, acc = 0
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      const dt = Math.min(0.05, (now - last) / 1000); last = now
      acc += dt; frames++
      if (acc >= 1) { stage.fps = Math.round(frames / acc); frames = 0; acc = 0 }
      if (stage.p > 0.97) return
      frameFn.current(dt)
    }
    if (live.current.reduced) { frameFn.current(0); return }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [reduced])

  // static render for reduced motion
  useEffect(() => { if (reduced) requestAnimationFrame(() => frameFn.current(0)) }, [agents, size, reduced])

  // fx canvas backing store
  useEffect(() => {
    const cv = fx.current; if (!cv) return
    const d = Math.min(2, window.devicePixelRatio || 1)
    cv.width = Math.round(size.w * d); cv.height = Math.round(size.h * d)
  }, [size.w, size.h])

  const bsz = size.w < 600 ? 66 : 98 // about 17% up from 56/84
  return (
    <>
      <canvas ref={fx} className="fx" style={{ width: size.w, height: size.h }} aria-hidden="true" />
      <div className="bubbles">
        {agents.map(a => <Bubble key={a.id} a={a} idx={phaseIdx.get(a.phase) ?? 0} size={statusOf(a) === 'working' ? bsz : bsz - 14} onPick={onPick} register={register} />)}
      </div>
    </>
  )
}
