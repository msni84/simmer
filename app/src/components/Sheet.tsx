import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, X } from 'lucide-react'
import type { Agent, UsageGroup } from '../types'
import { costLabel, fmtTok, fmtUsd, groupCost, modelName, tally } from '../cost'
import { useSettings } from '../settings'
import { clock, freshSaid, nowText, pastTense, phaseColor, statusOf, STATUS_TEXT, fmtDur } from '../utils'
import { lockScroll } from '../stage'
import { Avatar } from './Avatar'
import { Md } from './Md'
import { resultMd } from '../resultMd'
import { HeatChart } from './Heat'
import type { Heat } from '../types'
import { Elapsed } from './Elapsed'
import { CallInspector, CallList, CallTimeline, useAgentDetail } from './Calls'
import { useTick } from '../api'

// the agent's calls bucketed per minute from its first call, in the run chart's shape so it gets the same scales
function perMinute(a: Agent): Heat {
  if (!a.calls.length) return { start: null, step: 60, counts: [] }
  const t0 = a.calls[0][0], n = Math.floor((a.calls[a.calls.length - 1][0] - t0) / 60) + 1
  const out = new Array(Math.min(n, 240)).fill(0)
  for (const [t] of a.calls) { const i = Math.floor((t - t0) / 60); if (i < out.length) out[i]++ }
  return { start: t0, step: 60, counts: out }
}

export function Sheet({ agent, phaseIdx, onClose, runId, initialCall }: { agent: Agent | null; phaseIdx: number; onClose: () => void; runId?: string; initialCall?: string | null }) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const inspRef = useRef<HTMLDivElement>(null)
  const open = !!agent
  const set = useSettings()
  const detail = useAgentDetail(runId, agent)
  const calls = detail ? detail.calls : []
  const [sel, setSel] = useState<string | null>(null)
  const [errOnly, setErrOnly] = useState(false)
  useEffect(() => { setSel(null); setErrOnly(false) }, [agent?.id])
  // a shared link names a call: pick it once the calls arrive
  const wanted = useRef<string | null>(null)
  useEffect(() => { wanted.current = initialCall ?? null }, [initialCall, agent?.id])
  useEffect(() => { if (wanted.current === '__err') { const f = calls.find(c => c.error); if (f) { wanted.current = f.id } else if (calls.length) wanted.current = null }
    if (wanted.current && calls.some(c => c.id === wanted.current)) { setSel(wanted.current); wanted.current = null; setTimeout(() => inspRef.current?.scrollIntoView({ block: 'center' }), 300) } }, [calls])
  const selRef = useRef(sel); selRef.current = sel
  const pick = (id: string, scroll = false) => { if (scroll && id === sel) { setSel(null); return } setSel(id); if (scroll) setTimeout(() => inspRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30) }
  const errs = calls.filter(c => c.error)
  const nextErr = (dir: 1 | -1) => {
    if (!errs.length) return
    const i = errs.findIndex(c => c.id === sel)
    const n = errs[(i < 0 ? (dir > 0 ? 0 : errs.length - 1) : (i + dir + errs.length) % errs.length)]
    pick(n.id, true)
  }
  const errRef = useRef(nextErr); errRef.current = nextErr
  const now = useTick(agent?.status === 'running' ? 1000 : 60000) / 1000
  const link = () => {
    const u = new URL(location.origin + location.pathname)
    const v = new URLSearchParams(location.search).get('view'); if (v) u.searchParams.set('view', v)
    if (runId) u.searchParams.set('run', runId)
    if (agent) u.searchParams.set('agent', agent.id)
    if (sel) u.searchParams.set('call', sel)
    return u.toString()
  }
  useEffect(() => {
    if (!open) return
    lockScroll(true)
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); if (selRef.current) setSel(null); else onClose() } // Esc closes an open call first, then the sheet
      else if ((e.key === 'e' || e.key === 'E') && !(e.target as HTMLElement | null)?.closest('input, textarea')) { e.stopPropagation(); errRef.current(e.key === 'E' ? -1 : 1) }
    }
    window.addEventListener('keydown', k, true)
    setTimeout(() => closeRef.current?.focus(), 60)
    return () => { window.removeEventListener('keydown', k, true); lockScroll(false) }
  }, [open, onClose])
  const spark = useMemo(() => (agent ? perMinute(agent) : null), [agent])
  const [briefOpen, setBriefOpen] = useState(false)
  const briefRef = useRef<HTMLDivElement>(null)
  const [briefLong, setBriefLong] = useState(false)
  // measure, don't guess from length: a short brief with many lines still overflows
  useEffect(() => { const el = briefRef.current; setBriefLong(!!el && el.scrollHeight > el.clientHeight + 4) }, [agent?.id, agent?.brief])
  const [allActs, setAllActs] = useState(false)
  useEffect(() => { setBriefOpen(false); setAllActs(false) }, [agent?.id])
  const history = useMemo(() => {
    if (!agent) return [] as { t: number; text: string; said?: boolean }[]
    const acts: { t: number; text: string; said?: boolean }[] = agent.calls.map(([t, i]) => ({ t, text: agent.acts[i] ?? '' }))
    for (const e of agent.events) if (e.kind === 'said' && e.ts) acts.push({ t: new Date(e.ts).getTime() / 1000, text: e.text, said: true })
    return acts.sort((x, y) => y.t - x.t)
  }, [agent])
  const remarks = useMemo(() => {
    if (!agent) return []
    const skip = new Set([freshSaid(agent) ?? '', (agent.result ?? '').slice(0, 140)])
    return history.filter(h => h.said && !skip.has(h.text) && !(agent.result ?? '').startsWith(h.text.replace(/…$/, ''))).slice(0, 6)
  }, [agent, history])
  const a = agent
  const st = a ? statusOf(a) : 'queued'
  return (
    <AnimatePresence>
      {a && (
        <>
          <motion.div key="bd" className="sheet-bd" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} onClick={onClose} />
          <motion.aside key="sh" className="sheet" role="dialog" aria-modal="true" aria-label={`${a.alias} detail`} initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 320, damping: 36 }}>
            <button ref={closeRef} className="sheet-x" onClick={onClose} aria-label="Close (Esc)"><X size={18} /></button>
            <div className="sheet-in" data-lenis-prevent>
              <header className="sheet-h">
                <Avatar key={a.id} label={a.label} status={st} size={120} img={a.avatar_url} tint={a.avatar_tint} phaseColor={phaseColor(phaseIdx)} />
                <div>
                  <h2>{a.alias}{a.attempt > 1 ? ` #${a.attempt}` : ''}</h2>
                  <p className="dim">{a.role} · <span className="mono">{a.unit}</span></p>
                  <p className={'sheet-st sheet-st-' + st}><i />{STATUS_TEXT[st]} · {a.phase}</p>
                </div>
              </header>
              {(a.status === 'running' || a.status === 'queued') && <div className={'sheet-bubble' + (freshSaid(a) ? ' talking' : '')} aria-live="polite">
                <p key={(a.said_ts ?? '') + (freshSaid(a) ? 's' : a.now ?? '')} className="fl-fade">{freshSaid(a) ?? nowText(a) + '.'}</p>
                {freshSaid(a) && <small><i />{nowText(a)}</small>}
              </div>}
              <p className="sheet-bio">{a.bio}</p>
              <dl className="sheet-kv">
                <div><dt>Time</dt><dd className="mono">{a.status === 'running' ? <Elapsed since={a.start} /> : fmtDur(a.elapsed_s)}</dd></div>
                <div><dt>Tool calls</dt><dd className="mono">{a.tool_calls}</dd></div>
                <div><dt>Started</dt><dd className="mono">{clock(a.start)}</dd></div>
                <div><dt>Model</dt><dd className="mono" title={a.model ?? undefined}>{modelName(a.model)}</dd></div>
              </dl>
              {(a.status === 'done' || a.status === 'retried' || a.status === 'stopped') && <section className="sheet-now"><h4>{a.status === 'done' ? 'Returned summary' : a.status === 'retried' ? 'Returned summary (replaced by a later attempt)' : 'Where it stopped'}</h4>
                {a.status !== 'stopped' && a.result ? (() => { const r = resultMd(a.result); return <><Md text={r.md} />{r.cut && <p className="dim sheet-cap">Cut off at 6,000 characters.</p>}</> })() : <p>{nowText(a)}.</p>}
              </section>}
              {set.showTimeline && detail && calls.length > 0 && remarks.length > 0 && <section className="sheet-said"><h4>Along the way</h4>
                <ul className="recent">{remarks.map((h, i) => <li key={h.t + ':' + i}><time className="mono">{clock(new Date(h.t * 1000).toISOString())}</time><span className="said">“{h.text}”</span></li>)}</ul></section>}
              {set.costMode !== 'off' && a.usage.length > 0 && <TokenTable groups={a.usage} />}
              {set.showTimeline && detail === null && a.tool_calls > 0 && <section><h4>Calls · {a.tool_calls}</h4><p className="dim sheet-cap">Loading the calls…</p></section>}
              {set.showTimeline && detail && calls.length > 0 && <section className="calls">
                <h4>Calls · {calls.length}{errs.length > 0 && <span className="calls-err"> · {errs.length} failed</span>}</h4>
                <CallTimeline a={a} calls={calls} turns={detail.turns} selected={sel} onSelect={id => pick(id)} color={phaseColor(phaseIdx)} now={now} />
                <p className="dim sheet-cap">Each bar is one call; the ticks above are model requests. Pick a bar or a row to see the call in full.{errs.length > 0 ? ' Press e for the next failed call.' : ''}</p>
                <div ref={inspRef}>{sel && calls.find(c => c.id === sel) ? <CallInspector c={calls.find(c => c.id === sel)!} running={a.status === 'running'} link={link} onClose={() => setSel(null)} /> : null}</div>
                {errs.length > 0 && <div className="calls-f"><button className={'dk-chip' + (!errOnly ? ' on' : '')} onClick={() => setErrOnly(false)}>All calls</button><button className={'dk-chip' + (errOnly ? ' on' : '')} onClick={() => setErrOnly(true)}>Failed · {errs.length}</button></div>}
                <CallList calls={calls} selected={sel} onSelect={id => pick(id, true)} errorsOnly={errOnly} />
              </section>}
              {set.showSpark && spark && spark.counts.length > 1 && <section className="sheet-spark"><h4>Calls per minute</h4><HeatChart heat={spark} live={a.status === 'running'} /></section>}
              {a.brief && <section><h4>What it was asked to do</h4>
                <div ref={briefRef} className={'sheet-brief' + (briefOpen ? ' open' : '') + (briefLong ? '' : ' short')}><Md text={a.brief} /></div>
                {(briefLong || briefOpen) && <button className="sheet-more" onClick={() => setBriefOpen(v => !v)}>{briefOpen ? 'Show less' : 'Show the full brief'}</button>}
              </section>}
              {!(set.showTimeline && detail) && a.err_list.length > 0 && <section><h4>Tool errors · {a.errors}</h4>
                <ul className="sheet-errs">{a.err_list.map((e, i) => <li key={(e.ts ?? '') + i}><time className="mono">{clock(e.ts)}</time><span><b>{e.tool}</b>{e.text}</span></li>)}</ul></section>}
              {a.files.length > 0 && <section><h4>Files written</h4>
                <ul className="chips-f chips-f-lg">{a.files.map(f => <li key={f.path} title={f.path}>{f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer"><FileText size={13} />{f.name}</a> : <span className="gone"><FileText size={13} />{f.name} · no longer on disk</span>}</li>)}</ul></section>}
              {!(set.showTimeline && detail && calls.length > 0) && history.length > 0 && <section><h4>All activity · {a.tool_calls} {a.tool_calls === 1 ? 'call' : 'calls'}</h4>
                <ul className="recent">{(allActs ? history : history.slice(0, 12)).map((h, i) => <li key={h.t + ':' + i}><time className="mono">{clock(new Date(h.t * 1000).toISOString())}</time>{h.said ? <span className="said">“{h.text}”</span> : <span>{pastTense(h.text)}</span>}</li>)}</ul>
                {history.length > 12 && <button className="sheet-more" onClick={() => setAllActs(v => !v)}>{allActs ? 'Show the latest 12' : `Show all ${history.length}`}</button>}
                {a.tool_calls > history.length && allActs && <p className="dim sheet-cap">Showing the latest {history.length} of {a.tool_calls} calls.</p>}
              </section>}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}

function TokenTable({ groups }: { groups: UsageGroup[] }) {
  const { costMode } = useSettings()
  const t = tally(groups)
  const cost = costMode === 'cost' && t.unpriced < t.tokens
  return (
    <section>
      <h4>Tokens{cost ? ' and estimated cost' : ''} · {fmtTok(t.tokens)}{cost ? ` · ${costLabel(t)}` : ''}</h4>
      <table className="tok-t">
        <thead><tr><th>Model</th><th>Input</th><th>Cache read</th><th>Cache write</th><th>Output</th>{cost && <th>Cost</th>}</tr></thead>
        <tbody>
          {groups.map(g => {
            const c = groupCost(g)
            return (
              <tr key={g.model + g.kind + g.fast}>
                <th>{modelName(g.model)}{g.kind !== 'main' && <em> {g.kind}</em>}{g.fast && <em> fast</em>}<small>{g.calls} {g.calls === 1 ? 'request' : 'requests'}</small></th>
                <td className="mono">{fmtTok(g.input)}</td><td className="mono">{fmtTok(g.cache_read)}</td>
                <td className="mono">{fmtTok(g.cache_write_5m + g.cache_write_1h)}</td><td className="mono">{fmtTok(g.output)}</td>
                {cost && <td className="mono">{c === null ? 'no price' : fmtUsd(c)}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
      {cost && <p className="tok-note">What these tokens would cost at API list prices. You can change the prices in Settings.</p>}
    </section>
  )
}
