import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Heat as HeatT } from '../types'

const W = 600, H = 150
function smooth(pts: [number, number][]): string {
  if (pts.length < 2) return ''
  let d = `M${pts[0][0]},${pts[0][1]}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2
    d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0]},${p2[1]}`
  }
  return d
}

// a round step that gives about three gridlines: 1, 2, 5, 10, 20, 50 ...
function niceStep(max: number, lines = 3) {
  const raw = max / lines, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag
}
// minutes between time labels, from the run's length and how many labels fit the width
const MIN_STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 240, 480]
const hhmm = (s: number) => new Date(s * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function HeatChart({ heat, live, unit = 'calls' }: { heat: HeatT; live: boolean; unit?: string }) {
  const counts = heat.counts
  const [hover, setHover] = useState<number | null>(null)
  const [width, setWidth] = useState(600)
  const ref = useRef<HTMLDivElement>(null)
  const gid = 'hg' + useId().replace(/[^a-zA-Z0-9]/g, '') // one gradient per chart, so two charts on screen never share an id
  useEffect(() => {
    const el = ref.current; if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width || 600))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const step = niceStep(Math.max(3, ...counts))
  const top = Math.max(step * 2, Math.ceil(Math.max(1, ...counts) / step) * step)
  const yTicks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
  // zero sits on the bottom edge, so the area reads as a true amount
  const y = (c: number) => H - (c / top) * (H - 4)
  const { line, area, pts } = useMemo(() => {
    const n = Math.max(counts.length, 2)
    const pts: [number, number][] = (counts.length ? counts : [0, 0]).map((c, i) => [(i / (n - 1)) * W, y(c)] as [number, number])
    const line = smooth(pts)
    return { line, area: line + ` L${W},${H} L0,${H} Z`, pts }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counts, top])
  const last = pts[pts.length - 1]
  const hi = hover != null ? Math.min(hover, counts.length - 1) : null
  const t0 = heat.start ?? 0
  const n = Math.max(counts.length - 1, 1)
  const spanMin = (n * heat.step) / 60
  const fit = Math.max(2, Math.floor(width / 72))
  const every = MIN_STEPS.find(m => spanMin / m <= fit) ?? MIN_STEPS[MIN_STEPS.length - 1]
  // labels on whole clock minutes (10:30, 10:35 ...), not offsets from an arbitrary start
  const xTicks: number[] = []
  if (heat.start != null) {
    const first = Math.ceil(t0 / 60 / every) * every * 60
    for (let t = first; t <= t0 + n * heat.step + 0.5; t += every * 60) xTicks.push(t)
  }
  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    setHover(Math.max(0, Math.min(counts.length - 1, Math.round(((e.clientX - r.left) / r.width) * (counts.length - 1)))))
  }
  return (
    <div className="heat-plot" ref={ref} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${unit[0].toUpperCase() + unit.slice(1)} per minute, 0 to ${top}`}>
        <defs><linearGradient id={gid} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--ink)" stopOpacity=".16" /><stop offset="1" stopColor="var(--ink)" stopOpacity="0" /></linearGradient></defs>
        {yTicks.map(v => <line key={v} x1="0" x2={W} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeDasharray={v ? '2 5' : undefined} vectorEffect="non-scaling-stroke" />)}
        {area && <path d={area} fill={`url(#${gid})`} />}
        {line && <path d={line} fill="none" stroke="var(--ink)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
        {hi != null && <line x1={pts[hi][0]} x2={pts[hi][0]} y1="0" y2={H} stroke="var(--line2)" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className="heat-y mono" aria-hidden="true">
        {yTicks.map(v => <span key={v} style={{ top: `${(y(v) / H) * 100}%` }}>{v}</span>)}
      </div>
      <div className="heat-x mono" aria-hidden="true">
        {xTicks.map(t => <span key={t} style={{ left: `${((t - t0) / (n * heat.step)) * 100}%` }}>{hhmm(t)}</span>)}
      </div>
      {live && last && <span className="heat-dot" style={{ left: `${(last[0] / W) * 100}%`, top: `${(last[1] / H) * 100}%` }} />}
      {hi != null && (
        <div className="heat-tip mono" style={{ left: `${(pts[hi][0] / W) * 100}%` }}>
          {counts[hi]} {unit} · {hhmm(t0 + hi * heat.step)}
        </div>
      )}
    </div>
  )
}

export function MiniSpark({ values, w = 120, h = 28, accent = false, fluid = false }: { values: number[]; w?: number; h?: number; accent?: boolean; fluid?: boolean }) {
  const mx = Math.max(1, ...values)
  const n = Math.max(values.length, 2)
  const pts = (values.length ? values : [0, 0]).map((v, i) => [(i / (n - 1)) * w, h - 2 - (v / mx) * (h - 4)] as [number, number])
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
  return <svg className={'mini' + (accent ? ' mini-live' : '')} width={fluid ? '100%' : w} height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio={fluid ? 'none' : undefined} aria-hidden="true"><path d={d} fill="none" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></svg>
}
