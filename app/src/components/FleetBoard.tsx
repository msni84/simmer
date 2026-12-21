import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Bell, Check, Copy, Network } from 'lucide-react'
import { getSettings, setSettings, useSettings } from '../settings'
import { askPermission, notify, notifyState } from '../notify'
import { FILTERS, ago, askText, attnOf, avatarStatus, countsOf, isLive, matches, needsAny, needsYou, phasesOf, projectColor, projectName, stOf, type Counts, type Filter, type FleetAgent, type FleetData, type St } from '../fleetModel'
import { Avatar } from './Avatar'
import { handLine } from './ActivitySide'
import { FleetTopology } from './FleetTopology'

const WINDOWS = [{ h: 1, t: '1 hour', s: '1h' }, { h: 24, t: '24 hours', s: '24h' }, { h: 168, t: '7 days', s: '7d' }]
const HIST = 30 // samples kept per count, one per poll

function CopyBtn({ text, label, pri }: { text: string; label: string; pri?: boolean }) {
  const [done, setDone] = useState(false)
  return (
    <button className={'fl-copy' + (pri ? ' fm-pri' : '')} title={text} onClick={async e => { e.stopPropagation(); try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1400) } catch { /* clipboard blocked */ } }}>
      {done ? <Check size={12} /> : <Copy size={12} />}{done ? 'Copied' : label}
    </button>
  )
}

function Spark({ v, color }: { v: number[]; color: string }) {
  const W = 140, H = 24, max = Math.max(1, ...v), pts = v.length > 1 ? v : [v[0] ?? 0, v[0] ?? 0]
  return <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true"><polyline points={pts.map((x, i) => `${(i / (pts.length - 1)) * W},${H - 2 - (x / max) * (H - 4)}`).join(' ')} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" /></svg>
}

function useMedia(q: string) {
  const [on, setOn] = useState(() => matchMedia(q).matches)
  useEffect(() => { const m = matchMedia(q), f = () => setOn(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [q])
  return on
}

interface Toast { key: string; title: string; sub: string; body: string }
/** New asks since the page opened: a notice on the page, a count in the tab title, and a system notification when those are on. */
function useFleetAlerts(asks: FleetAgent[], needs: number, title: (sid: string) => string, project: (sid: string) => string, ready: boolean) {
  const prev = useRef<Set<string> | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  useEffect(() => {
    if (!ready) return
    // an ask is news when the poll before this one did not have it, so the same question asked again alerts again
    const keys = asks.map(l => l.id + '|' + (l.ask_kind ?? '') + '|' + (l.ask ?? ''))
    const before = prev.current
    prev.current = new Set(keys)
    if (!before) return // what was already waiting when the page opened is not news
    asks.forEach((l, i) => {
      if (before.has(keys[i])) return
      const t = { key: keys[i] + Date.now(), title: `${title(l.session)} needs you`, sub: project(l.session), body: askText(l) }
      if (getSettings().toasts) { setToasts(ts => [...ts.slice(-2), t]); window.setTimeout(() => setToasts(ts => ts.filter(x => x.key !== t.key)), 7000) }
      notify(t.title, t.body, 'fleet-' + l.id)
    })
  }, [asks, ready, title, project])
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '')
    document.title = (needs ? `(${needs}) ` : '') + base
    return () => { document.title = base }
  }, [needs])
  return toasts
}

interface Props {
  data: FleetData; now: number; hours: number; setHours: (h: number) => void; filter: Filter; setFilter: (f: Filter) => void
  project: string; setProject: (p: string) => void; onOpenAgent: (run: string, id: string) => void
}

export function FleetBoard({ data, now, hours, setHours, filter, setFilter, project, setProject, onOpenAgent }: Props) {
  const all = data.agents
  const settings = useSettings()
  const [openRows, setOpenRows] = useState<Set<string>>(new Set())
  const [showEnded, setShowEnded] = useState<Set<string>>(new Set())
  const [inboxAll, setInboxAll] = useState(false)
  const [topo, setTopo] = useState(false)
  const [perm, setPerm] = useState(notifyState)
  const beside = useMedia('(min-width: 1100px)')
  const mainRef = useRef<HTMLElement>(null)

  const counts = useMemo(() => countsOf(all), [all])
  // sparklines: the counts as this page has seen them, one sample per poll
  const hist = useRef<Record<keyof Counts, number[]>>({ needs: [], working: [], quiet: [], queued: [], done: [], errors: [] })
  const stamp = useRef('')
  if (stamp.current !== data.now) {
    stamp.current = data.now
    ;(Object.keys(hist.current) as (keyof Counts)[]).forEach(k => { hist.current[k] = [...hist.current[k], counts[k]].slice(-HIST) })
  }

  const title = useMemo(() => (sid: string) => data.sessions[sid]?.title || 'Untitled session', [data.sessions])
  const projOf = useMemo(() => (sid: string) => projectName(data.sessions[sid]), [data.sessions])
  const leads = useMemo(() => all.filter(a => a.kind === 'lead'), [all])
  const asks = useMemo(() => leads.filter(needsYou), [leads])
  const trouble = useMemo(() => all.filter(a => a.kind !== 'lead' && attnOf(a)), [all])
  const idle = leads.filter(l => stOf(l) === 'waiting' && !needsYou(l)).length
  const toasts = useFleetAlerts(asks, counts.needs, title, projOf, true)

  // sessions by project; projects with something for you come first, then the busiest
  const projects = useMemo(() => {
    const by = new Map<string, string[]>()
    Object.keys(data.sessions).forEach(sid => { const p = projOf(sid); by.set(p, [...(by.get(p) ?? []), sid]) })
    return [...by.entries()].map(([p, sids]) => {
      const ag = all.filter(a => projOf(a.session) === p)
      const rows = sids.map(sid => ({ sid, lead: ag.find(a => a.id === 'lead-' + sid), sa: ag.filter(a => a.session === sid && a.kind !== 'lead') }))
        .filter(r => r.lead || r.sa.length)
        .sort((x, y) => Number(y.sa.some(needsAny) || !!(y.lead && needsYou(y.lead))) - Number(x.sa.some(needsAny) || !!(x.lead && needsYou(x.lead)))
          || Number(y.sa.some(a => isLive(stOf(a)))) - Number(x.sa.some(a => isLive(stOf(a))))
          || ((y.lead?.last ?? y.sa[0]?.last ?? '') > (x.lead?.last ?? x.sa[0]?.last ?? '') ? 1 : -1))
      return { p, ag, rows, live: ag.filter(a => a.kind !== 'lead' && isLive(stOf(a))).length, score: ag.filter(needsAny).length * 1000 + ag.filter(a => isLive(stOf(a)) && (a.kind !== 'lead' || stOf(a) === 'working')).length }
    }).filter(x => x.rows.length).sort((a, b) => b.score - a.score || a.p.localeCompare(b.p))
  }, [all, data.sessions, projOf])
  useEffect(() => { if (project !== 'all' && !projects.some(x => x.p === project)) setProject('all') }, [project, projects, setProject])

  const flip = (set: Set<string>, k: string) => { const s = new Set(set); if (s.has(k)) s.delete(k); else s.add(k); return s }
  const showSession = (sid: string) => {
    setFilter('all'); setProject('all'); setOpenRows(s => new Set(s).add(sid))
    requestAnimationFrame(() => mainRef.current?.querySelector(`[data-sid="${sid}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  }

  const alertsOn = settings.browserNotify && perm === 'granted'
  const blocked = perm === 'insecure' || perm === 'unsupported' || perm === 'denied'
  const toggleAlerts = async () => {
    if (alertsOn) { setSettings({ browserNotify: false }); return }
    const p = await askPermission()
    setPerm(p); setSettings({ browserNotify: p === 'granted' })
  }
  const alertNote = perm === 'insecure' ? 'Desktop alerts need localhost or https. The inbox and the tab count still work.' : perm === 'unsupported' ? 'This browser has no desktop notifications. The inbox and the tab count still work.' : perm === 'denied' ? 'Notifications are blocked for this page in the browser\'s settings.' : 'A desktop notification when a session asks for permission or waits for a reply, while this tab is in the background.'

  const span = WINDOWS.find(w => w.h === hours)
  const K: { k: keyof Counts; label: string; color: string; dot: St }[] = [
    { k: 'needs', label: 'Needs you', color: 'var(--amber)', dot: 'waiting' }, { k: 'working', label: 'Working', color: 'var(--accent)', dot: 'working' },
    { k: 'quiet', label: 'Quiet', color: 'var(--amber)', dot: 'quiet' }, { k: 'queued', label: 'Queued', color: 'var(--ink3)', dot: 'queued' },
    { k: 'done', label: `Handed in · ${span?.s ?? ''}`, color: 'var(--fm-ok)', dot: 'done' }, { k: 'errors', label: 'Errors · 1h', color: 'var(--err)', dot: 'stopped' },
  ]

  // inbox: stacked above the tables it shows three cards until asked for more; beside them it scrolls on its own
  const perms = asks.filter(a => a.ask_kind === 'permission'), replies = asks.filter(a => a.ask_kind !== 'permission')
  const total = asks.length + trouble.length
  let left = beside || inboxAll ? Infinity : 3
  const take = <T,>(l: T[]) => { const t = l.slice(0, Math.max(0, left)); left -= t.length; return t }
  const P = take(perms), R = take(replies), T = take(trouble), hidden = total - P.length - R.length - T.length
  const card = (a: FleetAgent) => {
    const lead = a.kind === 'lead', st = stOf(a)
    return (
      <div key={a.kind + a.session + a.id} className={'fm-card' + (lead && a.ask_kind === 'permission' ? ' fm-ask' : '')}>
        <div className="fm-who">
          {lead ? <span className="fm-lead" style={{ width: 30, height: 30 }} aria-hidden="true"><i /></span> : <Avatar label={a.label} status={avatarStatus(st)} size={30} img={a.avatar_url} tint={a.avatar_tint} phaseColor="var(--accent)" />}
          <span><b>{lead ? title(a.session) : `${a.alias} · ${a.label}`}</b><small><i className="fm-pdot" style={{ background: projectColor(projOf(a.session)) }} /> {projOf(a.session)}{lead ? '' : ` · ${title(a.session)}`} · {ago(a.last, now)}</small></span>
        </div>
        <div className={'fm-why' + (lead ? '' : ' fm-amber')}>{lead ? askText(a) : attnOf(a)}</div>
        <div className="fm-acts">
          {lead ? <><CopyBtn pri text={`claude --resume ${a.session}`} label="Copy resume command" /><button className="fl-copy" onClick={() => showSession(a.session)}>Show session</button></>
            : <button className="fl-copy fm-pri" onClick={() => a.run ? onOpenAgent(a.run, a.id) : showSession(a.session)}>Show agent</button>}
        </div>
      </div>
    )
  }

  const heatN = 24, heatH = Math.min(hours, 6)
  const heat = (ag: FleetAgent[], pc: string) => {
    const t0 = now - heatH * 3600e3
    return <span className="fm-heat" style={{ ['--pc' as string]: pc }} role="img" aria-label={`Activity over the last ${heatH === 1 ? 'hour' : heatH + ' hours'}`}>{Array.from({ length: heatN }, (_, i) => {
      const a0 = t0 + (i / heatN) * (now - t0), a1 = t0 + ((i + 1) / heatN) * (now - t0)
      const n = ag.filter(a => a.start && new Date(a.start).getTime() < a1 && (['working', 'quiet'].includes(stOf(a)) ? now : new Date(a.last ?? a.start).getTime()) > a0).length
      return <i key={i} style={{ opacity: n ? Math.min(1, .2 + n * .16) : .08 }} />
    })}</span>
  }

  const agentLine = (a: FleetAgent) => { const st = stOf(a); return attnOf(a) ?? (st === 'done' ? handLine(a.result) || 'Finished.' : st === 'queued' ? 'Waiting for its turn.' : st === 'ended' ? 'Ended; Simmer can’t tell whether it finished.' : st === 'stopped' ? 'Stopped before handing in.' : a.now ?? 'Thinking') }

  const sessionRow = (r: { sid: string; lead?: FleetAgent; sa: FleetAgent[] }, pc: string) => {
    const { sid, lead, sa } = r, s = data.sessions[sid], lst: St = lead ? stOf(lead) : 'ended', open = openRows.has(sid)
    const need = !!lead && needsYou(lead)
    const runs = [...new Set(sa.flatMap(a => a.run ? [a.run] : []))]
    const liveA = sa.filter(a => stOf(a) === 'working').sort((x, y) => (y.last ?? '').localeCompare(x.last ?? ''))[0]
    const att = sa.find(a => attnOf(a))
    const shown = sa.filter(a => matches(a, filter)), list = (shown.length ? shown : sa).slice().sort((x, y) => Number(!!attnOf(y)) - Number(!!attnOf(x)) || Number(isLive(stOf(y))) - Number(isLive(stOf(x))) || ((y.last ?? '') > (x.last ?? '') ? 1 : -1))
    const leadWord = need ? 'waiting on you' : lst === 'waiting' ? 'idle' : lst === 'working' ? 'working' : 'ended'
    return (
      <Fragment key={sid}>
        <tr className={'fm-srow' + (open ? ' on' : '')} data-sid={sid} onClick={() => setOpenRows(o => flip(o, sid))}>
          <td><span className="fm-st"><i className={`fm-dot fm-s-${need ? 'waiting' : lst === 'waiting' ? 'ended' : lst}`} /><span><button className="fm-open" aria-expanded={open} onClick={e => { e.stopPropagation(); setOpenRows(o => flip(o, sid)) }}><b>{s?.title || 'Untitled session'}</b></button><small>lead {leadWord} · {sa.length} {sa.length === 1 ? 'agent' : 'agents'}</small></span></span></td>
          <td><span className="fm-dots">{sa.slice(0, 60).map(a => <i key={a.kind + a.id} className={`fm-s-${stOf(a)}` + (attnOf(a) ? ' fm-att' : '')} title={`${a.alias} · ${stOf(a)}`} />)}{sa.length > 60 && <em>+{sa.length - 60}</em>}</span></td>
          <td>{runs.length ? runs.map(run => {
            const ra = sa.filter(a => a.run === run), phases = phasesOf(ra), of = (ph: string) => ra.filter(a => (a.phase || 'agents') === ph)
            const cur = phases.find(ph => of(ph).some(a => stOf(a) !== 'done')) ?? phases[phases.length - 1]
            return <div key={run} className="fm-run">
              <div className="fm-prog" style={{ ['--pc' as string]: pc }}>{phases.map(ph => { const pa = of(ph), dn = pa.filter(a => stOf(a) === 'done').length; return <span key={ph} title={`${ph} ${dn}/${pa.length}`}><i style={{ width: `${(dn / pa.length) * 100}%` }} /></span> })}</div>
              <div className="fm-prog-l">{ra[0].run_name} · {cur} {of(cur).filter(a => stOf(a) === 'done').length}/{of(cur).length}</div>
            </div>
          }) : <span className="fm-muted">{sa.length ? `${sa.filter(a => stOf(a) === 'done').length}/${sa.length} subagents done` : 'no subagents'}</span>}</td>
          <td><span className="fm-now">{need ? <span className="fm-amber">{askText(lead!)}</span> : att ? <span className="fm-amber">{att.alias}: {attnOf(att)}</span>
            : liveA ? <><b>{liveA.alias}</b> {liveA.said ? `“${liveA.said}”` : liveA.now ?? 'Thinking'}</> : lst === 'working' ? 'Lead working' : lst === 'waiting' ? `Open, idle for ${ago(lead!.last, now).replace(' ago', '') || 'a while'}` : lst === 'ended' ? 'Session ended' : '—'}</span></td>
          <td>{heat(sa, pc)}</td>
          <td className="fm-when">{lst === 'working' ? 'now' : ago(lead?.last ?? sa[0]?.last ?? null, now)}</td>
        </tr>
        {open && <tr className="fm-agents"><td colSpan={6}>
          <div className="fm-sacts"><CopyBtn text={`claude --resume ${sid}`} label="Resume command" />{s?.cwd && <CopyBtn text={s.cwd} label="Folder" />}</div>
          {list.length > 0 && <table className="fm-atable"><thead><tr><th>Agent</th><th>Status</th><th>Doing / result</th><th>Calls</th><th>Model</th><th>Last</th></tr></thead><tbody>
            {list.map(a => { const st = stOf(a); return (
              <tr key={a.kind + a.id} className={a.run ? 'fm-link' : undefined} onClick={a.run ? () => onOpenAgent(a.run!, a.id) : undefined} title={a.run ? 'Show this agent\'s details' : undefined}>
                <td><span className="fm-st"><Avatar label={a.label} status={avatarStatus(st)} size={26} img={a.avatar_url} tint={a.avatar_tint} phaseColor="var(--accent)" /><span><b>{a.alias}</b><small>{a.label}{a.phase ? ` · ${a.phase}` : ''}</small></span></span></td>
                <td><i className={`fm-dot fm-s-${st}`} /> {st}</td>
                <td><span className={'fm-now' + (attnOf(a) ? ' fm-amber' : '')}>{agentLine(a)}</span></td>
                <td>{a.tool_calls ?? 0}<span className="fm-mlab"> calls</span>{a.errors > 0 && <span className="fm-err"> · {a.errors} err</span>}</td>
                <td className="mono fm-muted">{a.model.replace('claude-', '') || '-'}</td>
                <td className="fm-when">{st === 'working' ? 'now' : ago(a.last, now) || 'queued'}</td>
              </tr>) })}
          </tbody></table>}
        </td></tr>}
      </Fragment>
    )
  }

  const tables = projects.filter(x => project === 'all' || project === x.p).map(({ p, ag, rows }) => {
    const pc = projectColor(p), sub = ag.filter(a => a.kind !== 'lead')
    const hit = rows.filter(r => [...(r.lead ? [r.lead] : []), ...r.sa].some(a => matches(a, filter)))
    // ended sessions that started no agents sit behind a toggle, so a week of history does not bury what is running
    const lone = (r: typeof rows[number]) => !r.sa.length && (!r.lead || stOf(r.lead) === 'ended')
    const main = hit.filter(r => !lone(r)), ended = filter === 'all' ? hit.filter(lone) : []
    if (!main.length && !ended.length) return null
    const w = sub.filter(a => stOf(a) === 'working').length, at = ag.filter(needsAny).length, cwd = data.sessions[rows[0].sid]?.cwd
    return (
      <section key={p} className="fm-proj">
        <div className="fm-ph"><h3><i className="fm-pdot" style={{ background: pc }} />{p}</h3>
          <span className="fm-sum">{[w ? `${w} working` : '', at ? `${at} need you` : '', `${rows.length} ${rows.length === 1 ? 'session' : 'sessions'}`].filter(Boolean).map((t, i) => <span key={t} className={t.includes('need you') ? 'fm-amber' : undefined}>{i ? ' · ' : ''}{t}</span>)}</span>
          {cwd && <span className="fm-folder mono" title={cwd}>{cwd.replace(/^\/(Users|home)\/[^/]+/, '~')}</span>}</div>
        <div className="fm-scroll"><table className="fm-table"><thead><tr><th>Session</th><th>Agents</th><th>Progress</th><th>Now</th><th>Last {heatH === 1 ? 'hour' : heatH + 'h'}</th><th>Last</th></tr></thead>
          <tbody>{main.map(r => sessionRow(r, pc))}{showEnded.has(p) && ended.map(r => sessionRow(r, pc))}</tbody></table></div>
        {ended.length > 0 && <button className="fm-more fm-ended" aria-expanded={showEnded.has(p)} onClick={() => setShowEnded(s => flip(s, p))}>{showEnded.has(p) ? 'Hide' : 'Show'} {ended.length} ended {ended.length === 1 ? 'session' : 'sessions'} with no agents</button>}
      </section>
    )
  }).filter(Boolean)

  return (
    <div className="fm">
      <div className="fm-hbtns">
        <button className="fm-btn" aria-haspopup="dialog" onClick={() => setTopo(true)}><Network size={15} /><span>Topology</span></button>
        <button className={'fm-btn' + (alertsOn ? ' on' : '')} aria-pressed={alertsOn} title={alertNote} onClick={() => { if (!blocked || alertsOn) void toggleAlerts() }} aria-disabled={blocked && !alertsOn}>
          <Bell size={15} /><span className="fm-lbl-l">{alertsOn ? 'Alerts on: desktop and tab count' : blocked ? 'Desktop alerts unavailable here' : 'Alert me when a session needs me'}</span><span className="fm-lbl-s">{alertsOn ? 'Alerts on' : 'Alerts off'}</span>
        </button>
      </div>
      <div className="fm-kpis">
        {K.map(({ k, label, color, dot }) => (
          <button key={k} className={'fm-kpi' + (filter === k ? ' on' : '') + (k === 'needs' && counts.needs ? ' hot' : '')} aria-pressed={filter === k} onClick={() => setFilter(filter === k ? 'all' : k)}>
            <span className="fm-k"><i className={`fm-dot fm-s-${dot}`} />{label}</span><span className="fm-v">{counts[k]}</span><Spark v={hist.current[k]} color={color} />
          </button>
        ))}
      </div>
      <div className="fm-flt">
        <div className="fm-chips" role="group" aria-label="Filter by project">
          <button className={'dk-chip' + (project === 'all' ? ' on' : '')} aria-pressed={project === 'all'} onClick={() => setProject('all')}>All projects</button>
          {projects.map(({ p, live }) => <button key={p} className={'dk-chip' + (project === p ? ' on' : '')} aria-pressed={project === p} onClick={() => setProject(p)}><i className="fm-pdot" style={{ background: projectColor(p) }} />{p} <em>{live}</em></button>)}
        </div>
        <div className="st-seg sw fl-win" role="radiogroup" aria-label="Time window" style={{ ['--n' as string]: WINDOWS.length, ['--i' as string]: WINDOWS.findIndex(w => w.h === hours) } as CSSProperties}>
          {WINDOWS.map(w => <button key={w.h} role="radio" aria-checked={hours === w.h} onClick={() => setHours(w.h)}>{w.t}</button>)}
        </div>
      </div>
      <div className="fm-cols">
        <aside className="fm-inbox" aria-live="polite" data-lenis-prevent={beside ? '' : undefined}>
          <h3 className="fm-boxh">Needs you {total > 0 && <span className="fm-n-badge">{total}</span>}</h3>
          {P.length > 0 && <><div className="fm-grp">Asking permission</div>{P.map(card)}</>}
          {R.length > 0 && <><div className="fm-grp">Waiting for your reply</div>{R.map(card)}</>}
          {T.length > 0 && <><div className="fm-grp">Agents in trouble</div>{T.map(card)}</>}
          {hidden > 0 ? <button className="fm-more" onClick={() => setInboxAll(true)}>Show {hidden} more</button> : !beside && inboxAll && total > 3 ? <button className="fm-more" onClick={() => setInboxAll(false)}>Show fewer</button> : null}
          {!total && <div className="fm-card fm-muted">Nothing needs you. Everything else is in the tables.</div>}
          {idle > 0 && <p className="fm-idle">{idle} open {idle === 1 ? 'session has' : 'sessions have'} been idle for over an hour. {idle === 1 ? 'It is' : 'They are'} in the tables.</p>}
          {data.attention === false && <p className="fm-idle">Simmer can’t yet say why a session waits. Update the Simmer plugin and its hooks will record permission prompts and questions.</p>}
        </aside>
        <section className="fm-main" ref={mainRef}>
          {tables.length ? tables : <p className="sec-sub">{all.length ? 'Nothing matches these filters.' : `No Claude Code activity on this device in the last ${span?.t}.`}</p>}
          {filter !== 'all' && <button className="dk-chip on fm-clear" onClick={() => setFilter('all')}>Showing {K.find(x => x.k === filter)?.label.toLowerCase()} · clear</button>}
        </section>
      </div>
      <FleetTopology data={data} now={now} open={topo} onClose={() => setTopo(false)} onOpenAgent={onOpenAgent} />
      <div className="fm-toasts" role="status" aria-live="assertive">{toasts.map(t => <div key={t.key}><b>{t.title}</b><small>{t.sub}</small><span>{t.body}</span></div>)}</div>
    </div>
  )
}

export const validFilter = (f: unknown): Filter => FILTERS.includes(f as Filter) ? f as Filter : 'all'
