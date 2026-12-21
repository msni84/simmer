import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Link2, X } from 'lucide-react'
import { ToolIcon } from './ToolIcon'
import type { Agent } from '../types'
import { clock, epoch, fmtDur } from '../utils'
import { fmtTok, modelName } from '../cost'

export interface Call {
  id: string; name: string; label: string; ts: string | null; end: string | null; error: boolean; result: string | null
  text?: string; file?: string; diff?: { old: string; new: string }[]
}
export interface Turn { ts: string | null; model: string | null; input: number; output: number; cache_read: number; cache_write: number }
interface Detail { calls: Call[]; turns: Turn[] }

/** One agent's calls in full, fetched when its details open and again when it makes a new call. null while loading; false on a server without the endpoint. */
export function useAgentDetail(runId: string | undefined, a: Agent | null): Detail | null | false {
  const [d, setD] = useState<Detail | null | false>(null)
  const key = a ? `${runId}|${a.id}` : ''
  const last = useRef('')
  useEffect(() => { if (last.current !== key) { last.current = key; setD(null) } }, [key])
  useEffect(() => {
    if (!a || !runId) return
    const ctl = new AbortController()
    fetch(`/api/agent?run=${encodeURIComponent(runId)}&id=${encodeURIComponent(a.id)}`, { cache: 'no-store', signal: ctl.signal })
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j: Detail) => setD(Array.isArray(j.calls) ? j : false))
      .catch(() => { if (!ctl.signal.aborted) setD(prev => (prev ? prev : false)) })
    return () => ctl.abort()
  }, [runId, a?.id, a?.tool_calls, a?.status])
  return d
}

const LANE = 12, GAP = 3, TOP = 18, W = 480

function lanes(calls: Call[], t0: number, t1: number) {
  const ends: number[] = [], out: number[] = []
  const pad = (t1 - t0) * 0.004
  for (const c of calls) {
    const s = epoch(c.ts), e = c.end ? epoch(c.end) : s
    let i = ends.findIndex(x => x + pad <= s)
    if (i < 0) { i = ends.length < 6 ? ends.length : ends.indexOf(Math.min(...ends)) ; if (i >= ends.length) ends.push(0) }
    ends[i] = Math.max(ends[i] ?? 0, e); out.push(i)
  }
  return { lane: out, n: Math.max(1, ends.length) }
}

type Show = (e: React.MouseEvent, html: React.ReactNode) => void
interface Hover { x: number; y: number; html: React.ReactNode }

// the tooltip keeps its own state, so a mouse move re-renders it and not every bar
function Tip({ bind }: { bind: React.RefObject<(h: Hover | null) => void> }) {
  const [hover, setHover] = useState<Hover | null>(null)
  useLayoutEffect(() => { bind.current = setHover }, [bind])
  return hover && <div className="ct-tip" style={{ left: Math.min(hover.x + 12, 300), top: hover.y + 14 }}>{hover.html}</div>
}

const Bars = memo(function Bars({ calls, turns, lane, selected, color, t0, span, end, running, onSelect, show }: { calls: Call[]; turns: Turn[]; lane: number[]; selected: string | null; color: string; t0: number; span: number; end: number; running: boolean; onSelect: (id: string) => void; show: Show }) {
  const x = (t: number) => ((t - t0) / span) * W
  return <>
    {turns.map((t, i) => {
      const tx = x(epoch(t.ts))
      return <g key={'t' + i}>
        <rect className="ct-turn" x={tx - 1} y={4} width={2} height={7} rx={1} />
        <rect className="ct-hit" x={tx - 4} y={0} width={8} height={TOP - 6} onMouseMove={e => show(e, <><b>Model request · {clock(t.ts)}</b><span>{modelName(t.model)}</span><span>{fmtTok(t.input + t.cache_read + t.cache_write)} in · {fmtTok(t.output)} out</span></>)} />
      </g>
    })}
    {calls.map((c, i) => {
      const s = epoch(c.ts), open = !c.end
      const e = open ? (running ? end : s) : epoch(c.end)
      const bx = x(s), bw = Math.max(2.5, x(e) - bx), by = TOP + lane[i] * (LANE + GAP)
      const sel = c.id === selected
      return <g key={c.id || i}>
        <rect className={'ct-bar' + (c.error ? ' err' : '') + (open ? ' open' : '') + (sel ? ' sel' : '')} x={bx} y={by} width={bw} height={LANE} rx={2} style={c.error ? undefined : { fill: color }} />
        <rect className="ct-hit" x={bx - 3} y={by - 1} width={Math.max(10, bw + 6)} height={LANE + 2} onClick={() => onSelect(c.id)}
          onMouseMove={ev => show(ev, <><b>{c.name}{c.error ? ' · failed' : ''}</b><span>{c.label}</span><span>{clock(c.ts)} · {open ? (running ? 'still running' : 'no result recorded') : fmtDur(Math.round(e - s))}</span></>)} />
      </g>
    })}
  </>
})

/** Every call on a time axis: one bar per call, overlapping calls on separate rows, failed calls in the error colour. */
export function CallTimeline({ a, calls, turns, selected, onSelect, color, now }: { a: Agent; calls: Call[]; turns: Turn[]; selected: string | null; onSelect: (id: string) => void; color: string; now: number }) {
  const setHover = useRef<(h: Hover | null) => void>(() => {})
  const t0 = epoch(a.start) || epoch(calls[0]?.ts)
  const running = a.status === 'running'
  const lastEnd = Math.max(...calls.map(c => epoch(c.end ?? c.ts)), t0 + 1)
  const t1 = running ? Math.max(now, lastEnd) : Math.max(t0 + (a.elapsed_s || 0), lastEnd)
  const span = Math.max(1, t1 - t0)
  const { lane, n } = useMemo(() => lanes(calls, t0, t1), [calls, t0, t1])
  const H = TOP + n * (LANE + GAP) + 14
  // stable callbacks, so the memoised bars skip renders that only change the tooltip
  const pick = useRef(onSelect)
  pick.current = onSelect
  const select = useCallback((id: string) => pick.current(id), [])
  const show = useCallback<Show>((e, html) => {
    const r = (e.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect()
    setHover.current({ x: e.clientX - r.left, y: e.clientY - r.top, html })
  }, [])
  return (
    <div className="ct" onMouseLeave={() => setHover.current(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${calls.length} calls between ${clock(a.start)} and ${clock(new Date(t1 * 1000).toISOString())}`}>
        <line className="ct-base" x1={0} x2={W} y1={TOP - 5} y2={TOP - 5} />
        <Bars calls={calls} turns={turns} lane={lane} selected={selected} color={color} t0={t0} span={span} end={running ? now : 0} running={running} onSelect={select} show={show} />
      </svg>
      <div className="ct-axis mono"><span>{clock(a.start)}</span><span>{running ? 'now' : clock(new Date(t1 * 1000).toISOString())}</span></div>
      <Tip bind={setHover} />
    </div>
  )
}

async function copyText(t: string): Promise<boolean> {
  try { if (navigator.clipboard) { await navigator.clipboard.writeText(t); return true } } catch { /* fall through */ }
  // plain-http addresses have no clipboard API; the old copy command still works there
  const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.appendChild(ta); ta.select()
  const ok = document.execCommand('copy'); ta.remove(); return ok
}

function DiffBlock({ d }: { d: { old: string; new: string } }) {
  return (
    <div className="ci-diff">
      {d.old && <pre className="ci-pre del">{d.old.split('\n').map((l, i) => <span key={i}>{'− ' + l + '\n'}</span>)}</pre>}
      {d.new && <pre className="ci-pre add">{d.new.split('\n').map((l, i) => <span key={i}>{'+ ' + l + '\n'}</span>)}</pre>}
    </div>
  )
}

/** One call in full: what went in, what changed in a file, and what came back. All shown as plain text. */
export function CallInspector({ c, running, link, onClose }: { c: Call; running: boolean; link: () => string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const dur = c.end && c.ts ? fmtDur(Math.round(epoch(c.end) - epoch(c.ts))) : running ? 'still running' : 'no result recorded'
  return (
    <div className={'ci' + (c.error ? ' err' : '')}>
      <div className="ci-h">
        <b>{c.name}</b>
        <span className="mono">{clock(c.ts)} · {dur}</span>
        {c.error && <span className="ci-bad"><AlertTriangle size={12} />Failed</span>}
        <button className="ci-link" onClick={() => { void copyText(link()).then(ok => { setCopied(ok); if (ok) setTimeout(() => setCopied(false), 1600) }) }} title="Copy a link that opens this call"><Link2 size={12} />{copied ? 'Copied' : 'Copy link'}</button>
        <button className="ci-x" onClick={onClose} title="Close this call (Esc)" aria-label="Close this call"><X size={14} /></button>
      </div>
      <p className="ci-l">{c.label}</p>
      {c.diff ? <>{c.file && <h5>Changes to <span className="mono">{c.file}</span></h5>}{c.diff.map((d, i) => <DiffBlock key={i} d={d} />)}</>
        : c.text ? <><h5>Input</h5><pre className="ci-pre">{c.text}</pre></> : null}
      <h5>{c.error ? 'Error' : 'Result'}</h5>
      {c.result ? <pre className={'ci-pre' + (c.error ? ' bad' : '')}>{c.result}</pre> : <p className="dim ci-none">{c.end ? 'Returned nothing.' : running ? 'Waiting for the result.' : 'No result was recorded.'}</p>}
    </div>
  )
}

/** The calls as a list, newest first, so a call can be picked without aiming at a thin bar. */
export function CallList({ calls, selected, onSelect, errorsOnly }: { calls: Call[]; selected: string | null; onSelect: (id: string) => void; errorsOnly: boolean }) {
  const [all, setAll] = useState(false)
  const rows = useMemo(() => [...calls].reverse().filter(c => !errorsOnly || c.error), [calls, errorsOnly])
  const shown = all ? rows : rows.slice(0, 12)
  return (
    <>
      <ul className="cl">
        {shown.map(c => (
          <li key={c.id}><button className={(c.id === selected ? 'sel' : '') + (c.error ? ' err' : '')} onClick={() => onSelect(c.id)} aria-pressed={c.id === selected}>
            <time className="mono">{clock(c.ts)}</time>
            <ToolIcon name={c.name} />
            <span>{c.label}</span>
            <small className="mono">{c.end && c.ts ? fmtDur(Math.round(epoch(c.end) - epoch(c.ts))) : '…'}</small>
          </button></li>
        ))}
        {rows.length === 0 && <li className="dim cl-empty">No failed calls.</li>}
      </ul>
      {rows.length > 12 && <button className="sheet-more" onClick={() => setAll(v => !v)}>{all ? 'Show the latest 12' : `Show all ${rows.length}`}</button>}
    </>
  )
}
