import { memo, useEffect, useRef, useState } from 'react'
import type { Agent, Phase } from '../types'
import { epoch, fmtDur, pastTense, phaseColor, phaseSpan, statusOf } from '../utils'
import { Avatar } from './Avatar'

export interface Axis { t0: number; t1: number; live: boolean }

const STEPS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 14400]
const lab = (s: number) => (s === 0 ? 'start' : s >= 3600 ? `+${Math.floor(s / 3600)}h${s % 3600 ? String(Math.round((s % 3600) / 60)).padStart(2, '0') : ''}` : `+${Math.round(s / 60)}m`)
const VB = 1000

const Row = memo(function Row({ a, axis, color, nowS, selected, onOpen }: { a: Agent; axis: Axis; color: string; nowS: number; selected: boolean; onOpen: (id: string) => void }) {
  const range = Math.max(axis.t1 - axis.t0, 120)
  const x = (t: number) => Math.max(0, Math.min(VB, ((t - axis.t0) / range) * VB))
  const st = statusOf(a)
  const s0 = a.start ? epoch(a.start) : null
  const live = a.status === 'running'
  let ticks = '', recent = ''
  for (const [t] of a.calls) {
    const seg = `M${x(t).toFixed(1)} 4V16`
    if (live && nowS - t < 120) recent += seg; else ticks += seg
  }
  const errs = a.err_ts.map(t => `M${x(t).toFixed(1)} 1V19`).join('')
  const lines = a.spans.map(([p, q]) => `M${x(p).toFixed(1)} 10H${Math.max(x(q), x(p) + 2).toFixed(1)}`).join('')
  let gaps = ''
  for (let i = 1; i < a.spans.length; i++) gaps += `M${x(a.spans[i - 1][1]).toFixed(1)} 10H${x(a.spans[i][0]).toFixed(1)}`
  return (
    <button className={'fp-row' + (selected ? ' on' : '')} data-agent={a.id} onClick={() => onOpen(a.id)} aria-label={`${a.alias}, ${a.status}${a.errors ? `, ${a.errors} tool errors` : ''}. Open detail`}>
      <span className="fp-name">{a.alias}{a.attempt > 1 ? ` #${a.attempt}` : ''}</span>
      <span className="fp-track">
        <svg viewBox={`0 0 ${VB} 20`} preserveAspectRatio="none" aria-hidden="true">
          {a.status === 'queued' && <path d={`M0 10H${VB}`} className="fp-wait" />}
          {gaps && <path d={gaps} className="fp-gap" />}
          {lines && <path d={lines} className="fp-line" style={{ stroke: color }} />}
          {ticks && <path d={ticks} className="fp-tick" />}
          {recent && <path d={recent} className="fp-tick fp-recent" />}
          {errs && <path d={errs} className="fp-err" />}
        </svg>
        {s0 != null && <span className="fp-chip" style={{ left: `${(x(s0) / VB) * 100}%` }}><Avatar label={a.label} status={st} size={26} img={a.avatar_url} tint={a.avatar_tint} phaseColor={color} /></span>}
      </span>
    </button>
  )
})

export function FlightPaths({ agents, phases, axis, nowS, selectedId, onOpen }: { agents: Agent[]; phases: Phase[]; axis: Axis; nowS: number; selectedId: string | null; onOpen: (id: string) => void }) {
  const range = Math.max(axis.t1 - axis.t0, 120)
  const step = STEPS.find(s => range / s <= 7) ?? 14400
  const ticks: number[] = []
  for (let s = 0; s <= range; s += step) ticks.push(s)
  const pct = (t: number) => `${Math.max(0, Math.min(100, ((t - axis.t0) / range) * 100))}%`
  const area = useRef<HTMLDivElement>(null)
  const [hov, setHov] = useState<{ f: number; id: string | null } | null>(null)
  const spans = phases.map(p => phaseSpan(agents, p.title, nowS))
  // Phase labels keep their full width; one that would run into the previous label drops a row.
  const axisRef = useRef<HTMLDivElement>(null)
  const [axisW, setAxisW] = useState(800)
  useEffect(() => {
    const el = axisRef.current; if (!el) return
    const ro = new ResizeObserver(([e]) => setAxisW(e.contentRect.width))
    ro.observe(el); return () => ro.disconnect()
  }, [])
  const rowEnds: number[] = []
  const labels = phases.map((p, i) => {
    const sp = spans[i]; if (!sp) return null
    const w = 30 + p.title.length * 7.4 + fmtDur(sp.t1 - sp.t0).length * 6.6
    let x = ((sp.t0 - axis.t0) / range) * axisW
    x = Math.max(0, Math.min(x, axisW - w))
    let row = rowEnds.findIndex(end => end + 10 <= x)
    if (row < 0) { row = rowEnds.length; rowEnds.push(0) }
    rowEnds[row] = x + w
    return { x, row }
  })

  const onMove = (e: React.PointerEvent) => {
    const r = area.current!.getBoundingClientRect()
    const f = (e.clientX - r.left) / r.width
    if (f < 0 || f > 1) { setHov(null); return }
    const row = (e.target as HTMLElement).closest?.('[data-agent]') as HTMLElement | null
    setHov({ f, id: row?.dataset.agent ?? null })
  }
  const hv = hov && (() => {
    const t = axis.t0 + hov.f * range
    const a = hov.id ? agents.find(x => x.id === hov.id) : null
    let text = ''
    if (a) {
      const tol = Math.max(range * 0.008, 15)
      let best: [number, number] | null = null
      for (const c of a.calls) if (Math.abs(c[0] - t) <= tol && (!best || Math.abs(c[0] - t) < Math.abs(best[0] - t))) best = c
      const s0 = epoch(a.start), s1 = a.status === 'running' ? axis.t1 : s0 + a.elapsed_s
      text = best ? `${a.alias}: ${pastTense(a.acts[best[1]])}` : a.start && t >= s0 && t <= s1 ? `${a.alias} between actions` : `${a.alias} ${t < s0 ? 'had not started' : 'had finished'}`
    }
    return { t, text }
  })()

  return (
    <div className="fp-scroll" data-lenis-prevent-x>
      <div className="fp" onPointerMove={onMove} onPointerLeave={() => setHov(null)}>
        <div className="fp-head">
          <span />
          <div className="fp-axis" aria-hidden="true" ref={axisRef}>
            <div className="fp-phases" style={{ height: Math.max(1, rowEnds.length) * 24 + 6 }}>{phases.map((p, i) => { const sp = spans[i], l = labels[i]; return sp && l ? (
              <span key={p.title} style={{ left: l.x, top: l.row * 24 }}><i style={{ background: phaseColor(i) }} />{p.title}<em>{fmtDur(sp.t1 - sp.t0)}</em></span>) : null })}</div>
            <div className="fp-ticks">{ticks.map(s => <em key={s} style={{ left: `${(s / range) * 100}%` }}>{lab(s)}</em>)}</div>
          </div>
        </div>
        <div className="fp-body">
          <div className="fp-cols" aria-hidden="true"><span />
            <div ref={area}>
              {phases.map((p, i) => { const sp = spans[i]; return sp ? <b key={p.title} style={{ left: pct(sp.t0), width: `calc(${pct(sp.t1)} - ${pct(sp.t0)})`, background: phaseColor(i) }} /> : null })}
              {ticks.map(s => <u key={s} style={{ left: `${(s / range) * 100}%` }} />)}
              {axis.live && <i className="fp-now" />}
              {hov && <i className="fp-cross" style={{ left: `${hov.f * 100}%` }} />}
              {hv && <div className={'fp-tip' + (hov!.f > 0.6 ? ' left' : '')} style={{ left: `${hov!.f * 100}%` }}><b className="mono">{new Date(hv.t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</b>{hv.text && <span>{hv.text}</span>}</div>}
            </div>
          </div>
          {phases.map((p, i) => {
            const list = agents.filter(a => a.phase === p.title)
            if (!list.length) return null
            return (
              <div key={p.title} className="fp-group">
                <div className="fp-rule"><span><i style={{ background: phaseColor(i) }} />{p.title}</span><hr /></div>
                {list.map(a => <Row key={a.id} a={a} axis={axis} color={phaseColor(i)} nowS={Math.floor(nowS / 30)} selected={a.id === selectedId} onOpen={onOpen} />)}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
