import { memo, useMemo, useState, useEffect } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowDown, ArrowUp, FileText, Search, X } from 'lucide-react'
import type { Agent, LogEvent, Status, UiStatus } from '../types'
import { handLine } from './ActivitySide'
import { clock, fmtDur, nowText, pastTense, phaseColor, phaseSpan, statusOf } from '../utils'
import type { Axis } from './FlightPaths'
import { Avatar } from './Avatar'
import { Pill } from './Pill'
import { AnimatedNumber } from './AnimatedNumber'
import { RunCard } from './RunCard'
import { Elapsed } from './Elapsed'
import { HeatChart } from './Heat'
import { getSettings, useSettings, type Settings } from '../settings'
import { STACKED, useMedia } from '../media'
import { agentTally, costLabel, fmtTok, fmtUsd, groupCost, modelName, runTally, tokensAll } from '../cost'

/* One-viewport summary of a run: tiles on top, the roster on the left, the pulse chart under it, the log on the right. */

const VB = 1000

type SortKey = 'phase' | 'agent' | 'status' | 'time' | 'calls' | 'cost'
type Col = 'agent' | 'status' | 'now' | 'act' | 'time' | 'calls' | 'cost'
const COL_W: Record<Col, string> = { agent: 'minmax(150px, 1.25fr)', status: '92px', now: 'minmax(0, 2fr)', act: 'minmax(90px, 1.3fr)', time: '64px', calls: '68px', cost: '58px' }
const COL_W_MID: Partial<Record<Col, string>> = { agent: 'minmax(140px, 1.2fr)', status: '86px' }
const COL_W_STACK: Partial<Record<Col, string>> = { agent: 'minmax(0, 1fr)', status: '86px', time: '56px' }

/** Which crew columns show: the user's choices, then what the width leaves room for. */
function useCols(): Col[] {
  const s = useSettings()
  const mid = useMedia('(max-width: 1279px)'), stacked = useMedia(STACKED)
  const want: Record<Col, boolean> = { agent: true, status: true, now: true, act: s.showActivity, time: s.showTime, calls: s.showCalls, cost: s.costMode !== 'off' }
  if (mid) want.act = false
  if (stacked) { want.now = false; want.act = false; want.calls = false; want.cost = false }
  // a stable array, so the memoised rows can skip the 3 s poll
  const key = (Object.keys(COL_W) as Col[]).filter(c => want[c]).join(',')
  return useMemo(() => key.split(',') as Col[], [key])
}
function colTemplate(cols: Col[], mid: boolean, stacked: boolean) {
  return cols.map(c => (stacked && COL_W_STACK[c]) || (mid && COL_W_MID[c]) || COL_W[c]).join(' ')
}
const ST_ORDER: Record<UiStatus, number> = { working: 0, quiet: 1, stopped: 2, queued: 3, done: 4, retried: 5 }
type FilterKey = UiStatus | 'all' | 'errors'
const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'working', label: 'Working' }, { key: 'quiet', label: 'Quiet' }, { key: 'stopped', label: 'Stopped' }, { key: 'done', label: 'Done' }, { key: 'queued', label: 'Queued' }, { key: 'retried', label: 'Retried' }, { key: 'errors', label: 'Errors' },
]
const timeOf = (a: Agent, nowS: number) => (a.status === 'queued' ? -1 : a.status === 'running' && a.start ? nowS - new Date(a.start).getTime() / 1000 : a.elapsed_s)

function SortHead({ k, label, sort, onSort, right }: { k: SortKey; label: string; sort: { key: SortKey; dir: 1 | -1 }; onSort: (k: SortKey) => void; right?: boolean }) {
  const on = sort.key === k
  return (
    <button data-k={k} className={'dk-sort' + (on ? ' on' : '') + (right ? ' r' : '')} onClick={() => onSort(k)} aria-label={`Sort by ${label}`} aria-pressed={on}>
      {label}{on && (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
    </button>
  )
}

const Strip = memo(function Strip({ a, axis, color }: { a: Agent; axis: Axis; color: string }) {
  const range = Math.max(axis.t1 - axis.t0, 120)
  const x = (t: number) => Math.max(0, Math.min(VB, ((t - axis.t0) / range) * VB))
  const lines = a.spans.map(([p, q]) => `M${x(p).toFixed(1)} 6H${Math.max(x(q), x(p) + 3).toFixed(1)}`).join('')
  const ticks = a.calls.map(([t]) => `M${x(t).toFixed(1)} 1V11`).join('')
  const errs = a.err_ts.map(t => `M${x(t).toFixed(1)} 0V12`).join('')
  return (
    <svg className="dk-strip" viewBox={`0 0 ${VB} 12`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`M0 6H${VB}`} className="dk-strip-base" />
      {lines && <path d={lines} className="dk-strip-line" style={{ stroke: color }} />}
      {ticks && <path d={ticks} className="dk-strip-tick" />}
      {errs && <path d={errs} className="dk-strip-err" />}
    </svg>
  )
})

const costSort = (a: Agent) => { const t = agentTally(a); return getSettings().costMode === 'cost' ? t.usd : t.tokens }
function costTitle(a: Agent): string | undefined {
  const t = agentTally(a)
  if (!t.tokens) return undefined
  return a.usage.map(g => `${modelName(g.model)}${g.kind === 'main' ? '' : ' ' + g.kind}: ${fmtTok(tokensAll(g))} tokens${groupCost(g) !== null ? ' · ' + fmtUsd(groupCost(g)!) : ''}`).join('\n')
}
function phaseCost(list: Agent[]) {
  const t = runTally(list)
  return <span className="dk-n dk-cost mono dk-grp-cost">{t.tokens ? costLabel(t) : ''}</span>
}

// `settings` is unused inside but part of the memo key: cost labels and quiet status read the settings directly
const Row = memo(function Row({ a, idx, axis, selected, onOpen, cols }: { a: Agent; idx: number; axis: Axis; selected: boolean; onOpen: (id: string) => void; cols: Col[]; settings: Settings }) {
  const on = (c: Col) => cols.includes(c)
  const st = statusOf(a)
  const color = phaseColor(idx)
  const line = a.status === 'done' ? (a.result ? handLine(a.result) : 'Finished its task.') : a.status === 'queued' ? 'Waiting for its turn.' : a.status === 'retried' ? `Replaced by a later attempt. ${a.result ? handLine(a.result) : ''}`.trim() : nowText(a)
  return (
    <motion.button layout="position" transition={{ type: 'spring', stiffness: 420, damping: 38 }}
      className={`dk-row dk-${st}` + (selected ? ' on' : '')} data-id={a.id} onClick={() => onOpen(a.id)}
      aria-label={`${a.alias}, ${a.role}, ${st}. Open detail`} style={{ ['--pc' as string]: color }}>
      <span className="dk-who">
        <Avatar label={a.label} status={st} size={30} img={a.avatar_url} tint={a.avatar_tint} phaseColor={color} />
        <span className="dk-name"><b>{a.alias}{a.attempt > 1 ? ` #${a.attempt}` : ''}</b><small>{a.role.replace(/^The /, '')}</small></span>
      </span>
      <span className="dk-st"><Pill status={st} /></span>
      {on('now') && <span className="dk-now">{line}</span>}
      {on('act') && <span className="dk-tl"><Strip a={a} axis={axis} color={color} /></span>}
      {on('time') && <span className="dk-n mono">{a.status === 'queued' ? '-' : a.status === 'running' ? <Elapsed since={a.start} /> : fmtDur(a.elapsed_s)}</span>}
      {on('calls') && <span className="dk-n dk-callc mono"><span>{a.tool_calls || '-'}</span>{a.errors > 0 ? <em className="dk-errn" title={`${a.errors} tool ${a.errors === 1 ? 'call' : 'calls'} returned an error`}>{a.errors}</em> : <i />}</span>}
      {on('cost') && <span className="dk-n dk-cost mono" title={costTitle(a)}>{costLabel(agentTally(a))}</span>}
    </motion.button>
  )
})

function Log({ events, byId, phaseIdx, onOpen }: { events: LogEvent[]; byId: Map<string, Agent>; phaseIdx: Map<string, number>; onOpen: (id: string) => void }) {
  const shown = events.slice(0, 40)
  return (
    <ol className="dk-log">
      <AnimatePresence initial={false}>
        {shown.map(e => {
          const a = byId.get(e.agent); if (!a) return null
          const text = e.kind === 'said' ? `“${e.text}”` : e.kind === 'started' ? 'Clocked in' : e.kind === 'done' ? 'Handed in the work' : e.kind === 'error' ? e.text : pastTense(e.text)
          return (
            <motion.li key={`${e.agent}|${e.ts}|${e.kind}|${e.text}`} layout="position" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 34 }}>
              <button className={`dk-ev dk-ev-${e.kind}`} onClick={() => onOpen(a.id)}>
                <time className="mono">{clock(e.ts).slice(0, 5)}</time>
                <Avatar label={a.label} status={statusOf(a)} size={22} img={a.avatar_url} tint={a.avatar_tint} phaseColor={phaseColor(phaseIdx.get(a.phase) ?? 0)} />
                <span><b>{a.alias}</b> {text}</span>
              </button>
            </motion.li>
          )
        })}
      </AnimatePresence>
      {shown.length === 0 && <li className="empty">No activity yet.</li>}
    </ol>
  )
}

export type { FilterKey }
export function ControlDeck({ data, axis, nowS, phaseIdx, selectedId, onOpen, filterReq }: { data: Status; axis: Axis; nowS: number; phaseIdx: Map<string, number>; selectedId: string | null; onOpen: (id: string) => void; filterReq?: { f: FilterKey; n: number } | null }) {
  const byId = useMemo(() => new Map(data.agents.map(a => [a.id, a])), [data.agents])
  const calls = data.agents.reduce((n, a) => n + a.tool_calls, 0)
  const quiet = data.agents.filter(a => statusOf(a) === 'quiet')
  const working = data.agents.filter(a => statusOf(a) === 'working')
  const files = data.agents.flatMap(a => a.files.map(f => ({ ...f, a }))).sort((x, y) => ((y.ts ?? '') > (x.ts ?? '') ? 1 : -1))
  const queued = data.phases.reduce((n, p) => n + p.queued, 0)
  const cur = data.phases.find(p => p.running > 0) ?? data.phases.find(p => p.done < p.total) ?? data.phases[data.phases.length - 1]
  const lastMin = data.heat.counts.length ? data.heat.counts[data.heat.counts.length - 1] : 0
  // what the calls were: tool kinds summed over the crew, biggest first; "Other" always last
  const mix = (() => {
    const t: Record<string, number> = {}
    for (const ag of data.agents) for (const [k, n] of Object.entries(ag.mix ?? {})) t[k] = (t[k] ?? 0) + n
    const sum = Object.values(t).reduce((x, y) => x + y, 0) || 1
    return Object.entries(t).map(([k, n]) => ({ k, n, pct: Math.round(n * 100 / sum) }))
      .sort((a, b) => (a.k === 'Other' ? 1 : 0) - (b.k === 'Other' ? 1 : 0) || b.n - a.n)
  })()
  const complete = data.run.state === 'complete'
  const stopped = data.run.state === 'stopped'
  const range = Math.max(axis.t1 - axis.t0, 120)
  const spans = data.phases.map(p => phaseSpan(data.agents, p.title, nowS))
  const peak = Math.max(0, ...data.heat.counts)
  const st = useSettings()
  const showCost = st.costMode === 'cost'
  const cols = useCols()
  const mid = useMedia('(max-width: 1279px)'), stacked = useMedia(STACKED)
  const on = (c: Col) => cols.includes(c)
  const run = runTally(data.agents)
  const byModel = new Map<string, number>()
  for (const a of data.agents) for (const g of a.usage) byModel.set(modelName(g.model), (byModel.get(modelName(g.model)) ?? 0) + tokensAll(g))
  const modelSum = [...byModel.values()].reduce((x, y) => x + y, 0) || 1
  const modelMix = [...byModel.entries()].sort((x, y) => y[1] - x[1]).map(([m, n]) => ({ m, n, pct: Math.round(n * 100 / modelSum) }))
  const runTitle = run.tokens ? `Estimated at API list prices, editable in Settings.\n${[...byModel.entries()].map(([m, n]) => `${m}: ${fmtTok(n)} tokens`).join('\n')}${run.unpriced ? `\n${fmtTok(run.unpriced)} tokens from models with no price are left out.` : ''}` : undefined

  const [filter, setFilter] = useState<FilterKey>('all')
  useEffect(() => { if (filterReq) { setFilter(filterReq.f); setQ(''); setSort({ key: 'phase', dir: 1 }) } }, [filterReq])
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'phase', dir: 1 })
  // a hidden column can't stay the sort key
  useEffect(() => { if ((sort.key === 'time' || sort.key === 'calls' || sort.key === 'cost') && !cols.includes(sort.key)) setSort({ key: 'phase', dir: 1 }) }, [cols, sort.key])
  const onSort = (k: SortKey) => setSort(s => (s.key === k ? { key: k, dir: (s.dir * -1) as 1 | -1 } : { key: k, dir: k === 'time' || k === 'calls' || k === 'cost' ? -1 : 1 }))
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: data.agents.length, working: 0, quiet: 0, done: 0, queued: 0, retried: 0, stopped: 0, errors: 0 }
    for (const a of data.agents) { c[statusOf(a)]++; if (a.errors) c.errors++ }
    return c
  }, [data.agents])
  const needle = q.trim().toLowerCase()
  const shown = data.agents.filter(a => (filter === 'all' || (filter === 'errors' ? a.errors > 0 : statusOf(a) === filter)) && (!needle || `${a.alias} ${a.role} ${a.label}`.toLowerCase().includes(needle)))
  const sorted = sort.key === 'phase' ? shown : [...shown].sort((a, b) => {
    const v = sort.key === 'agent' ? a.alias.localeCompare(b.alias)
      : sort.key === 'status' ? ST_ORDER[statusOf(a)] - ST_ORDER[statusOf(b)]
        : sort.key === 'time' ? timeOf(a, nowS) - timeOf(b, nowS)
          : sort.key === 'cost' ? costSort(a) - costSort(b)
            : a.tool_calls - b.tool_calls
    return v * sort.dir || a.alias.localeCompare(b.alias)
  })

  return (
    <div className="deck" data-nopulse={st.showPulse ? undefined : ''} data-noside={st.showLog || st.showOutputs ? undefined : ''} data-outs-only={!st.showLog && st.showOutputs ? '' : undefined}>
      <section className="dk-tiles" aria-label="Run summary">
        <RunCard run={data.run} phases={data.phases} complete={complete} stopped={stopped} cur={cur} viz={st.heroViz} />
        <div className="dk-tile dk-crew">
          <span className="dk-k">Crew</span>
          <span className="dk-v"><AnimatedNumber value={data.run.done} /><small>/ {data.run.total} done</small></span>
          <span className="dk-bar" role="img" aria-label={`${data.run.done} done, ${working.length} working, ${quiet.length} quiet, ${queued} queued`}>
            {data.run.done > 0 && <i className="b-done" style={{ flexGrow: data.run.done }} />}
            {working.length > 0 && <i className="b-work" style={{ flexGrow: working.length }} />}
            {quiet.length > 0 && <i className="b-quiet" style={{ flexGrow: quiet.length }} />}
            {Math.max(0, data.run.total - data.run.done - working.length - quiet.length) > 0 && <i className="b-rest" style={{ flexGrow: Math.max(0, data.run.total - data.run.done - working.length - quiet.length) }} />}
          </span>
          <span className="dk-s">{quiet.length ? <em className="dk-warn">{quiet.map(a => a.alias).join(', ')} quiet over {getSettings().quietMin} min</em> : complete ? 'All handed in' : [working.length && `${working.length} working`, queued && `${queued} queued`].filter(Boolean).join(' · ') || 'Nobody working'}</span>
        </div>
        <div className="dk-tile">
          <span className="dk-k dk-k-row">Tool calls<span className="dk-rate">{complete ? `peak ${peak}/min` : `${lastMin}/min now`}</span></span>
          <span className="dk-v"><AnimatedNumber value={calls} /></span>
          <span className="dk-bar" aria-hidden="true">{mix.length ? mix.map(m => <i key={m.k} className={'mx-' + m.k.toLowerCase()} style={{ flexGrow: m.n }} />) : <i style={{ flexGrow: 1 }} />}</span>
          <span className="dk-s">{mix.length ? mix.slice(0, 2).map(m => `${m.k} ${m.pct}%`).join(' · ') : 'no calls yet'}</span>
        </div>
        {st.costMode !== 'off' && <div className="dk-tile" title={runTitle}>
          <span className="dk-k dk-k-row">{showCost && run.unpriced < run.tokens ? 'Estimated cost' : 'Tokens'}{showCost && run.unpriced < run.tokens && run.tokens > 0 && <span className="dk-rate">{fmtTok(run.tokens)} tokens</span>}</span>
          <span className="dk-v">{run.tokens ? costLabel(run) : '-'}</span>
          <span className="dk-bar" aria-hidden="true">{modelMix.length ? modelMix.map((m, k) => <i key={m.m} className={'mm-' + Math.min(k, 3)} style={{ flexGrow: m.n }} />) : <i style={{ flexGrow: 1 }} />}</span>
          <span className="dk-s">{run.tokens ? modelMix.slice(0, 2).map(m => `${m.m} ${m.pct}%`).join(' · ') : 'no token data yet'}</span>
        </div>}
      </section>

      <section className="dk-panel dk-roster" aria-label="Agents" style={{ ['--cols' as string]: colTemplate(cols, mid, stacked) }}>
        <header className="dk-ph dk-ph-crew">
          <b>Crew</b>
          <div className="dk-chips" role="group" aria-label="Filter by status">
            {FILTERS.map(f => (counts[f.key] || f.key === 'all') ? (
              <button key={f.key} className={'dk-chip' + (filter === f.key ? ' on' : '') + ` dk-chip-${f.key}`} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
                {f.key !== 'all' && <i />}{f.label}<em className="mono">{counts[f.key]}</em>
              </button>) : null)}
          </div>
          <label className="dk-find"><Search size={12} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find an agent" aria-label="Find an agent" onKeyDown={e => { if (e.key === 'Escape') { setQ(''); (e.target as HTMLInputElement).blur() } e.stopPropagation() }} />{q && <button onClick={() => setQ('')} aria-label="Clear search"><X size={12} /></button>}</label>
          {sort.key !== 'phase' && <button className="dk-chip" onClick={() => setSort({ key: 'phase', dir: 1 })}>By phase</button>}
        </header>
        <div className="dk-thead">
          <SortHead k="agent" label="Agent" sort={sort} onSort={onSort} /><SortHead k="status" label="Status" sort={sort} onSort={onSort} />
          {on('now') && <span>Now / result</span>}{on('act') && <span>Activity across the run</span>}
          {on('time') && <SortHead k="time" label="Time" sort={sort} onSort={onSort} right />}{on('calls') && <SortHead k="calls" label="Calls" sort={sort} onSort={onSort} right />}{on('cost') && <SortHead k="cost" label={showCost ? 'Cost' : 'Tokens'} sort={sort} onSort={onSort} right />}
        </div>
        <div className="dk-rows">
          {sorted.length === 0 && <p className="empty dk-none">No agents match. <button onClick={() => { setFilter('all'); setQ('') }}>Clear filters</button></p>}
          {sort.key !== 'phase' && sorted.map(a => <Row key={a.id} a={a} idx={phaseIdx.get(a.phase) ?? 0} axis={axis} selected={a.id === selectedId} onOpen={onOpen} cols={cols} settings={st} />)}
          {sort.key === 'phase' && data.phases.map((p, i) => {
            const list = sorted.filter(a => a.phase === p.title)
            if (!list.length) return null
            return (
              <div key={p.title} className="dk-group">
                <div className="dk-grp"><span className="dk-grp-t"><i style={{ background: phaseColor(i) }} />{p.title}<em className="mono">{p.done}/{p.total}</em></span>{on('cost') && phaseCost(list)}</div>
                {list.map(a => <Row key={a.id} a={a} idx={i} axis={axis} selected={a.id === selectedId} onOpen={onOpen} cols={cols} settings={st} />)}
              </div>
            )
          })}
        </div>
      </section>

      {st.showPulse && <section className="dk-panel dk-pulse" aria-label="Tool calls per minute">
        <header className="dk-ph"><b>Pulse</b><span className="mono">{peak ? `peak ${peak} calls/min` : 'no calls yet'}</span></header>
        <div className="dk-chart"><HeatChart heat={data.heat} live={!complete} /></div>
        <div className="dk-lanes" aria-hidden="true">
          {data.phases.map((p, i) => {
            const sp = spans[i]; if (!sp) return null
            const l = ((sp.t0 - axis.t0) / range) * 100, w = Math.max(0.6, ((sp.t1 - sp.t0) / range) * 100)
            return <span key={p.title} style={{ left: `${Math.max(0, l)}%`, width: `${Math.min(100 - l, w)}%`, background: phaseColor(i) }} title={`${p.title}: ${fmtDur(sp.t1 - sp.t0)}`} />
          })}
        </div>
        <div className="dk-legend">{data.phases.map((p, i) => <span key={p.title}><i style={{ background: phaseColor(i) }} />{p.title}</span>)}</div>
      </section>}

      {(st.showLog || st.showOutputs) && <section className="dk-panel dk-side" aria-label={st.showLog && st.showOutputs ? 'Live log and outputs' : st.showLog ? 'Live log' : 'Latest outputs'}>
        {st.showLog && <><header className="dk-ph"><b>Live log</b><span className="mono">{working.length ? `${working.length} working` : complete ? 'finished' : stopped ? 'stopped' : 'idle'}</span></header>
        <Log events={data.events} byId={byId} phaseIdx={phaseIdx} onOpen={onOpen} /></>}
        {st.showOutputs && <><header className={'dk-ph' + (st.showLog ? ' dk-ph2' : '')}><b>Latest outputs</b><span className="mono">{files.length}</span></header>
        <ul className="dk-files">
          {files.slice(0, 5).map(f => (
            <li key={f.a.id + f.path}>
              {f.url
                ? <a href={f.url} target="_blank" rel="noopener noreferrer" title={f.path}><FileText size={13} /><span className="mono">{f.name}</span><small>{f.a.alias}{f.ts ? ` · ${clock(f.ts).slice(0, 5)}` : ''}</small></a>
                : <button onClick={() => onOpen(f.a.id)} title={`${f.path} (no longer on disk)`}><FileText size={13} /><span className="mono">{f.name}</span><small>{f.a.alias} · missing</small></button>}
            </li>
          ))}
          {files.length === 0 && <li className="empty">Nothing written yet.</li>}
        </ul></>}
      </section>}
    </div>
  )
}

