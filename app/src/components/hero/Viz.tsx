import { memo, useLayoutEffect, useRef, useState } from 'react'
import type { Agent, Phase } from '../../types'
import { nowText, phaseColor, statusOf, STATUS_TEXT } from '../../utils'
import { Avatar } from '../Avatar'

/** Alternative hero visuals. Each fills a box centred on the stage, the same slot the core uses. */
export interface VizProps {
  agents: Agent[]
  phases: Phase[]
  phaseIdx: Map<string, number>
  onPick: (id: string) => void
  box: { w: number; h: number }
  nowS: number
  reduced: boolean
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return (h >>> 0) / 4294967295 }
/** Tool calls in the last three minutes, 0..1 against the busiest agent. */
function recent(agents: Agent[], nowS: number) {
  const n = new Map(agents.map(a => [a.id, a.calls.reduce((k, [t]) => k + (nowS - t < 180 ? 1 : 0), 0)]))
  const max = Math.max(1, ...n.values())
  return (id: string) => (n.get(id) ?? 0) / max
}

/** One agent: portrait, status ring, error badge, name while working, and a tooltip. */
export const Node = memo(function Node({ a, idx, size, onPick, style, label }: { a: Agent; idx: number; size: number; onPick: (id: string) => void; style?: React.CSSProperties; label?: boolean }) {
  const st = statusOf(a)
  return (
    <button className={`vn vn-${st}`} style={style} onClick={() => onPick(a.id)} aria-label={`${a.alias}, ${STATUS_TEXT[st]}. ${nowText(a)}`}>
      <span className="vn-av">
        <Avatar label={a.label} status={st} size={size} img={a.avatar_url} tint={a.avatar_tint} phaseColor={phaseColor(idx)} />
        {a.errors > 0 && <i className="vn-err" title={`${a.errors} tool errors`} />}
      </span>
      {label && st === 'working' && <span className="vn-name">{a.alias}</span>}
      <span className="tip" role="tooltip"><b>{a.alias}{a.attempt > 1 ? ` #${a.attempt}` : ''}</b><small>{a.role} · {STATUS_TEXT[st]}</small><em>{nowText(a)}</em></span>
    </button>
  )
})

/* ------------------------------------------------------------------ radar */
/** Phases as rings from the centre out; a sweep passes over every agent and pings the working ones. */
export function Radar({ agents, phases, onPick, box, reduced }: VizProps) {
  const D = Math.min(box.w, box.h * 1.22)
  const R = D / 2
  const n = Math.max(1, phases.length)
  const radius = (i: number) => R * (0.3 + 0.68 * (i + 1) / n)
  const done = agents.filter(a => a.status === 'done').length
  const counted = agents.filter(a => a.status !== 'retried').length
  return (
    <div className={'viz radar' + (reduced ? ' still' : '')} style={{ width: D, height: D }}>
      <svg className="radar-rings" viewBox={`${-R} ${-R} ${D} ${D}`} aria-hidden="true">
        {phases.map((p, i) => (
          <g key={p.title}>
            <circle r={radius(i)} className={'rr' + (p.running ? ' on' : '')} style={{ ['--pc' as string]: phaseColor(i) }} />
            <text y={-radius(i) + 13} className="rr-t">{p.title}</text>
          </g>
        ))}
        <line x1={-R} x2={R} y1={0} y2={0} className="rr-x" /><line y1={-R} y2={R} x1={0} x2={0} className="rr-x" />
      </svg>
      {!reduced && <div className="radar-sweep" />}
      <div className="radar-hub mono"><b>{done}</b><small>of {counted} done</small></div>
      {phases.map((p, i) => {
        const list = agents.filter(a => a.phase === p.title)
        const off = hash(p.title) * Math.PI * 2
        return list.map((a, k) => {
          const ang = off + (k / Math.max(1, list.length)) * Math.PI * 2
          const r = radius(i)
          const st = statusOf(a)
          const zoom = Math.max(0.6, Math.min(1, D / 600))
          const size = Math.round((st === 'working' ? 50 : st === 'quiet' ? 42 : 34) * zoom)
          const delay = (((ang * 180 / Math.PI) % 360) + 360) % 360 / 360 * 6
          return <Node key={a.id} a={a} idx={i} size={size} onPick={onPick} label={D >= 480}
            style={{ left: R + Math.cos(ang) * r, top: R + Math.sin(ang) * r, ['--d' as string]: `${delay.toFixed(2)}s` }} />
        })
      })}
    </div>
  )
}

/* --------------------------------------------------------------- pipeline */
/** Phases as columns, left to right; links carry work into the phase that is active now. */
export function Pipeline({ agents, phases, onPick, box, reduced }: VizProps) {
  const n = Math.max(1, phases.length)
  const W = Math.min(box.w, 1100), H = Math.min(box.h, 420)
  const colW = W / n
  const cur = phases.findIndex(p => p.running > 0)
  // the waves join the stacks where they really sit: below a title that wraps on narrow screens, the stacks
  // centre lower than H / 2. Offsets, not rects: the stage scales this box while the page scrolls.
  const box_ = useRef<HTMLDivElement>(null)
  const [ends, setEnds] = useState<{ l: number; r: number; y: number }[]>([])
  useLayoutEffect(() => {
    const el = box_.current; if (!el) return
    const measure = () => {
      const next = [...el.querySelectorAll<HTMLElement>('.pipe-stack')].map(st => {
        const col = st.offsetParent as HTMLElement | null, ox = col?.offsetLeft ?? 0, oy = col?.offsetTop ?? 0
        return { l: ox + st.offsetLeft, r: ox + st.offsetLeft + st.offsetWidth, y: oy + st.offsetTop + st.offsetHeight / 2 }
      })
      setEnds(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    el.querySelectorAll('.pipe-col, .pipe-stack').forEach(n => ro.observe(n))
    return () => ro.disconnect()
  }, [W, H, phases, agents])
  return (
    <div ref={box_} className={'viz pipe' + (reduced ? ' still' : '')} style={{ width: W, height: H }}>
      <svg className="pipe-links" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        {phases.slice(0, -1).map((p, i) => {
          const a = ends[i], b = ends[i + 1]
          if (!a || !b) return null
          // from just past one stack's right edge to just before the next one's left edge; where the stacks
          // nearly touch, the wave spans the gap between their centres instead
          const gap = 8
          let x0 = a.r + gap, x1 = b.l - gap
          if (x1 - x0 < 16) { const ca = (a.l + a.r) / 2, cb = (b.l + b.r) / 2; x0 = ca + (cb - ca) * 0.3; x1 = cb - (cb - ca) * 0.3 }
          const amp = Math.min(40, (x1 - x0) * 0.45), mx = (x0 + x1) / 2
          const d = `M${x0} ${a.y} C${mx} ${a.y - amp}, ${mx} ${b.y + amp}, ${x1} ${b.y}`
          const hot = i + 1 === cur || (i === cur && p.done > 0)
          const doneLink = p.total > 0 && p.done === p.total
          return (
            <g key={p.title}>
              <path d={d} className={'pl' + (doneLink ? ' done' : '')} />
              {hot && <path d={d} className="pl-flow" />}
            </g>
          )
        })}
      </svg>
      {phases.map((p, i) => {
        const list = agents.filter(a => a.phase === p.title)
        const cols = list.length > 5 ? 2 : 1
        const pct = p.total ? p.done / p.total : 0
        return (
          <div key={p.title} className={'pipe-col' + (i === cur ? ' on' : '') + (p.total && p.done === p.total ? ' full' : '')} style={{ left: colW * i, width: colW, ['--pc' as string]: phaseColor(i) }}>
            <div className="pipe-h"><b>{p.title}</b><span className="mono">{p.done}/{p.total}</span></div>
            <div className="pipe-bar"><i style={{ width: `${pct * 100}%` }} /></div>
            <div className="pipe-stack" style={{ gridTemplateColumns: `repeat(${cols}, auto)` }}>
              {list.map(a => <Node key={a.id} a={a} idx={i} size={Math.round((statusOf(a) === 'working' ? 48 : 38) * (colW < 110 ? 0.62 : 1))} onPick={onPick} label={colW >= 110} />)}
              {list.length === 0 && <span className="pipe-empty mono">nothing yet</span>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/* ------------------------------------------------------------------- hive */
/** One hexagon per agent, grouped by phase; the cell glows with the agent's last three minutes of calls. */
export function Hive({ agents, phases, phaseIdx, onPick, box, nowS, reduced }: VizProps) {
  const heat = recent(agents, nowS)
  const ordered = phases.flatMap(p => agents.filter(a => a.phase === p.title))
  const n = Math.max(1, ordered.length)
  // pick the column count that gives the largest cells for this box; the key below takes 56px and the hive stays inside the box, clear of the headline
  const fit = (c: number) => { const r = Math.ceil(n / c); return Math.min(88, (box.w * 0.96) / (c + 0.5) / 0.866 / 2, (box.h - 56) / (r * 1.5 + 0.5) / 2) }
  let cols = 1
  for (let c = 1; c <= n; c++) if (fit(c) > fit(cols) + 0.5) cols = c
  const rows = Math.ceil(n / cols)
  const s = fit(cols)
  const hw = s * 1.732, hh = s * 2
  const W = hw * (cols + 0.5), H = hh * 0.75 * (rows - 1) + hh
  return (
    <div className={'viz hive' + (reduced ? ' still' : '')} style={{ width: W, height: H + 56 }}>
      {ordered.map((a, i) => {
        const r = Math.floor(i / cols), c = i % cols
        const x = c * hw + (r % 2 ? hw / 2 : 0), y = r * hh * 0.75
        const pi = phaseIdx.get(a.phase) ?? 0
        const st = statusOf(a)
        const h = heat(a.id)
        return (
          <div key={a.id} className={`hex hex-${st}`} style={{ left: x, top: y, width: hw, height: hh, ['--pc' as string]: phaseColor(pi), ['--h' as string]: h.toFixed(2) }}>
            <span className="hex-bg" />
            <Node a={a} idx={pi} size={Math.round(s * 0.92)} onPick={onPick} />
          </div>
        )
      })}
      <div className="hive-key" style={{ top: H + 18 }}>{phases.map((p, i) => <span key={p.title}><i style={{ background: phaseColor(i) }} />{p.title}</span>)}<span className="hive-glow">brighter = more calls in the last 3 min</span></div>
    </div>
  )
}
