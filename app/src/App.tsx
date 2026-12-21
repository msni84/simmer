import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MotionConfig } from 'motion/react'
import Lenis from 'lenis'
import { Command, Monitor, Moon, Settings2, Sun } from 'lucide-react'
import { useSwarm, useOtherLive, liveRuns } from './api'
import { CrewRoster } from './components/CrewRoster'
import { Fleet } from './components/Fleet'
import type { Agent, Status } from './types'
import { epoch, minutes, phaseSpan } from './utils'
import { useTheme } from './theme'
import { Logo } from './components/Logo'
import { Gauge } from './components/Gauge'
import { Hero } from './components/Hero'
import { FlightPaths, type Axis } from './components/FlightPaths'
import { Sheet } from './components/Sheet'
import { ActivityFeed } from './components/ActivityFeed'
import { ActivitySide } from './components/ActivitySide'
import { RecentTrack } from './components/RecentTrack'
import { StatStrip } from './components/Stats'
import { Peek } from './components/Peek'
import { stage, setScroller, prefersReduced, emitSmoothScroll } from './stage'
import { HeatChart } from './components/Heat'
import { Palette } from './components/Palette'
import { RunSwitcher } from './components/RunSwitcher'
import { Toasts, type ToastItem } from './components/Toasts'
import { Celebrate, type Done } from './components/Celebrate'
import { ControlDeck, type FilterKey } from './components/ControlDeck'
import { SettingsPanel } from './components/SettingsPanel'
import { getSettings, quietS, useSettings } from './settings'
import { notify } from './notify'
import { statusOf, fmtDur } from './utils'
import { useMedia } from './media'


// loading placeholder: the same containers as the real page (header, hero, overview on Report; tile grid on Bridge), so nothing jumps when data lands
const FOOT_KEYS: [string[], string][] = [[['j', 'k'], 'move'], [['enter'], 'open'], [['e'], 'next failed call'], [['v'], 'bridge'], [[','], 'settings'], [['⌘', 'K'], 'search'], [['esc'], 'close']]

// Report footer: brand, shortcuts, and three of the run's crew standing on the bottom edge. They rise into place once, the first time the footer scrolls into view.
function Footer({ agents }: { agents: Agent[] }) {
  const ref = useRef<HTMLElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    if (!('IntersectionObserver' in window)) { setSeen(true); return }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setSeen(true) }, { threshold: .5 })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  const faces = [...new Set(agents.map(a => a.avatar_url).filter((u): u is string => !!u))].slice(0, 3)
  return (
    <footer ref={ref} className={'foot' + (seen ? ' in' : '')}>
      <div className="col"><div className="foot-row">
        <span className="foot-brand"><Logo height={20} /><span>© {new Date().getFullYear()}</span></span>
        <span className="foot-keys">{FOOT_KEYS.map(([keys, what]) => <span key={what}>{keys.map(k => <kbd key={k}>{k}</kbd>)}{what}</span>)}</span>
        <div className="foot-trio" aria-hidden="true">{faces.map(src => <img key={src} src={src} alt="" loading="lazy" />)}</div>
      </div></div>
    </footer>
  )
}

function Skeleton({ view }: { view: 'report' | 'deck' }) {
  const bar = (
    <header className="topbar"><div className="topbar-in">
      <span className="sk sk-logo" /><span className="sk sk-pill" /><span className="grow" />
      <span className="sk sk-pill" /><span className="sk sk-btn" /><span className="sk sk-btn" />
    </div></header>
  )
  if (view === 'deck') return (
    <>{bar}
      <div className="deck sk-deck" aria-busy="true" aria-label="Loading">
        <div className="sk-tiles">{[0, 1, 2].map(i => <span key={i} className="sk sk-tile" />)}</div>
        <span className="sk" style={{ gridArea: 'roster' }} /><span className="sk" style={{ gridArea: 'side' }} /><span className="sk" style={{ gridArea: 'pulse' }} />
      </div>
    </>
  )
  return (
    <div aria-busy="true" aria-label="Loading">{bar}
      <section className="hero2 sk-hero"><div className="hero-copy">
        <span className="sk sk-line sk-l1" /><span className="sk sk-line sk-l2" />
        <span className="sk sk-text" /><div className="sk-chips"><span className="sk sk-chip" /><span className="sk sk-chip" /></div>
      </div></section>
      <main><section className="sec col">
        <span className="sk sk-h2" />
        <div className="ov"><span className="sk sk-fig" /><div><div className="sk-strip">{[0, 1, 2, 3].map(i => <span key={i} className="sk sk-stat" />)}</div><span className="sk sk-chart" /></div></div>
      </section></main>
    </div>
  )
}

// shown until the first workflow runs on this machine; the page swaps to the live run by itself once one starts
function FirstRun({ onFleet }: { onFleet: () => void }) {
  return (
    <main className="col firstrun">
      <Logo height={40} />
      <h1>No swarms yet.</h1>
      <p className="fr-lede">Simmer shows each multi-agent workflow live: its phases, every agent with a face and a name, what each one is doing and what it hands back. Nothing has run on this device yet, so there is nothing to show.</p>
      <ol className="fr-steps">
        <li><b>Start a swarm.</b> Ask Claude Code to use a workflow for a task, for example <span className="mono">"use a workflow to review this branch"</span>. Simmer opens on its own when the run starts.</li>
        <li><b>Leave this page open.</b> It checks every few seconds and switches to the run as soon as the first agent starts.</li>
        <li><b>Label agents by job.</b> Labels such as <span className="mono">review:api</span>, <span className="mono">build:checkout</span> or <span className="mono">research:pricing</span> give each agent a face that matches its work. Vague labels get the general helper face.</li>
      </ol>
      <p className="fr-fleet">No swarm needed to look around: <button className="fr-link" onClick={onFleet}>open Fleet</button> to see every Claude Code session on this device and the subagents they start.</p>
      <p className="fr-foot">Simmer only reads workflow logs on this device and sends nothing anywhere. Type <span className="mono">/simmer</span> in Claude Code to open it again later.</p>
    </main>
  )
}

// shown when more than one swarm is running: how many, and a list to jump between them
function LivePill({ data, onPick }: { data: Status; onPick: (id: string) => void }) {
  const live = liveRuns(data)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc) }
  }, [open])
  if (live.length < 2) return null
  return (
    <div className="livepill-wrap" ref={box}>
      <button className="hpill livepill" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(o => !o)} title="More than one swarm is running"><i />{live.length} live</button>
      {open && <div className="livepill-menu" role="menu">
        {live.map(r => (
          <button key={r.id} role="menuitem" className={r.id === data.run.id ? 'on' : ''} onClick={() => { onPick(r.id); setOpen(false) }}>
            <b>{r.name}</b><small>{r.project || 'workflow'}{r.id === data.run.id ? ' · on screen' : ''}</small>
          </button>
        ))}
      </div>}
    </div>
  )
}

// the three views, with the line their tab's tooltip shows
const VIEWS = [
  { id: 'deck', label: 'Bridge', tip: "One run's agents on a single screen, with live status, filters and the run clock. Made for watching a run in progress." },
  { id: 'fleet', label: 'Fleet', tip: 'Every agent on this device, across all sessions and projects, including subagents started outside swarms.' },
] as const

type View = 'report' | 'deck' | 'fleet'
// the Report button's mark: a miniature of whichever hero visual is chosen in Settings
function ViewMark() {
  const viz = useSettings().heroViz
  const body = viz === 'radar' ? (<>
      <circle className="sm-ring" cx="8" cy="8" r="6.6" /><circle className="sm-ring" cx="8" cy="8" r="3.6" />
      <path className="sm-orbit" d="M8 8 L13.4 4.2" /><circle className="sm-core" cx="8" cy="8" r="1.3" />
      <circle className="sm-agent" cx="11.6" cy="10.8" r="1.2" />
    </>) : viz === 'pipeline' ? (<>
      <path className="sm-orbit" d="M1.5 8 H14.5" />
      <rect className="sm-core" x="1.2" y="5.6" width="3.6" height="4.8" rx="1.2" />
      <rect className="sm-ring" x="6.2" y="5.6" width="3.6" height="4.8" rx="1.2" />
      <rect className="sm-ring" x="11.2" y="5.6" width="3.6" height="4.8" rx="1.2" />
      <circle className="sm-agent" cx="8" cy="8" r="1.1" />
    </>) : viz === 'hive' ? (<>
      {[[5, 4.2], [11, 4.2], [2, 9.4], [8, 9.4], [14, 9.4], [5, 14.6], [11, 14.6]].map(([x, y], k) => (
        <path key={k} className={k === 3 ? 'sm-core' : k === 1 ? 'sm-agent' : 'sm-ring'} transform={`translate(${x} ${y - 1.4})`} d="M0 -2.6 L2.25 -1.3 L2.25 1.3 L0 2.6 L-2.25 1.3 L-2.25 -1.3 Z" />
      ))}
    </>) : (<>
      <circle className="sm-core" cx="8" cy="8" r="2.6" />
      <circle className="sm-ring" cx="8" cy="8" r="4.4" />
      <ellipse className="sm-orbit" cx="8" cy="8" rx="7.1" ry="2.7" transform="rotate(-24 8 8)" />
      <circle className="sm-agent" cx="14.3" cy="5.4" r="1.3" />
    </>)
  return <svg className={'sunmark is-' + viz} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">{body}</svg>
}

function ViewSwitch({ view, onPick }: { view: View; onPick: (v: View) => void }) {
  const i = VIEWS.findIndex(v => v.id === view)
  return (<div className="views">
    <div className={'viewsw sw' + (i < 0 ? ' sw-none' : '')} role="tablist" aria-label="View" style={{ ['--n' as string]: VIEWS.length, ['--i' as string]: Math.max(0, i) }}>
      {VIEWS.map(v => (
        <button key={v.id} role="tab" aria-label={v.label} aria-selected={view === v.id} aria-describedby={`vtip-${v.id}`} onClick={() => onPick(v.id)}>
          <span className="vlab">{v.label}</span><span className="tip tip-down" role="tooltip" id={`vtip-${v.id}`}><b>{v.label}</b><small>{v.tip}</small></span>
        </button>
      ))}
    </div>
    {/* Report sits apart from the two live views: a read-through of one run, to grow into a presentation mode */}
    <button className={'kbtn rep-btn' + (view === 'report' ? ' on' : '')} aria-pressed={view === 'report'} aria-describedby="vtip-report" onClick={() => onPick('report')}>
      <ViewMark /><span>Report</span>
      <span className="tip tip-down" role="tooltip" id="vtip-report"><b>Report</b><small>One run, read top to bottom: where it stands, what each agent is doing and what they handed in.</small></span>
    </button>
  </div>)
}

export default function App() {
  const [view, setViewState] = useState<View>(() => { const v = new URLSearchParams(location.search).get('view'); return v === 'report' ? 'report' : v === 'fleet' ? 'fleet' : v === 'bridge' || v === 'deck' ? 'deck' : getSettings().defaultView })
  const [pinnedRun, setPinnedRun] = useState<string | null>(() => new URLSearchParams(location.search).get('run'))
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [sheetId, setSheetId] = useState<string | null>(null)
  const [palette, setPalette] = useState(false)
  const [peekId, setPeekId] = useState<string | null>(null)
  const settings = useSettings()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const reduced = useMedia('(prefers-reduced-motion: reduce)') || settings.motion === 'reduced'
  const { mode, resolved, cycle, set: setTheme } = useTheme()
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [done, setDone] = useState<Done | null>(null)
  const dataRef = useRef<Status | null>(null)

  const pushToast = useCallback((a: Agent, idx: number) => {
    const file = a.files.length ? a.files[a.files.length - 1].name : null
    const t: ToastItem = { id: `${a.id}-${Date.now()}`, agent: a, title: `${a.alias} finished`, sub: file ? `wrote ${file}` : 'Task complete', phaseIdx: idx }
    if (!getSettings().toasts) return
    setToasts(l => [...l.slice(-3), t])
  }, [])

  const { data, online, empty } = useSwarm(pinnedRun, {
    onFinished: a => {
      const file = a.files.length ? a.files[a.files.length - 1].name : null
      notify(`${a.alias} finished`, file ? `Wrote ${file}` : 'Handed in the work', `done-${a.id}`, () => { setSelectedId(a.id); setSheetId(a.id) })
      pushToast(a, dataRef.current?.phases.findIndex(p => p.title === a.phase) ?? 0)
    },
    onRunComplete: s => {
      notify('Run complete', `All ${s.run.total} agents in ${s.run.name} have finished.`, `run-${s.run.id}`)
      if (getSettings().celebrate) setDone({ name: s.run.name, total: s.run.total, seconds: (new Date(s.run.ended ?? s.now).getTime() - new Date(s.run.started ?? s.now).getTime()) / 1000 })
    },
  })
  dataRef.current = data

  // the other live runs: alerts carry the run's name, and clicking one opens that run
  const otherToast = (a: Agent, s: Status, title: string, sub: string, tone?: 'warn') => {
    if (getSettings().toasts) setToasts(l => [...l.slice(-3), { id: `o-${s.run.id}-${a.id}-${Date.now()}`, agent: a, title, sub, phaseIdx: Math.max(0, s.phases.findIndex(p => p.title === a.phase)), tone, run: s.run.id }])
  }
  useOtherLive(data, {
    onRunDone: s => {
      notify(`${s.run.name} is complete`, `All ${s.run.total} agents have finished.`, `run-${s.run.id}`, () => pickRunRef.current(s.run.id))
      const last = s.agents[s.agents.length - 1]
      if (last) otherToast(last, s, `${s.run.name} is complete`, `All ${s.run.total} agents finished · open it`)
    },
    onQuiet: (a, s) => {
      notify(`${a.alias} has gone quiet`, `In ${s.run.name}. No tool calls for ${getSettings().quietMin} minutes.`, `quiet-${a.id}`, () => pickRunRef.current(s.run.id))
      otherToast(a, s, `${a.alias} has gone quiet`, `in ${s.run.name} · last: ${a.now ?? 'unknown'}`, 'warn')
    },
    onStopped: (a, s) => {
      notify(`${a.alias} stopped`, `In ${s.run.name}, before handing in.`, `stop-${a.id}`, () => pickRunRef.current(s.run.id))
      otherToast(a, s, `${a.alias} stopped`, `in ${s.run.name} · before handing in`, 'warn')
    },
  })

  // browser notification when a working agent goes quiet
  const quietSeen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!data) return
    const now = new Set(data.agents.filter(a => statusOf(a) === 'quiet').map(a => a.id))
    if (quietSeen.current) for (const a of data.agents) if (now.has(a.id) && !quietSeen.current.has(a.id)) {
      if (getSettings().toasts) setToasts(l => [...l.slice(-3), { id: `q-${a.id}-${Date.now()}`, agent: a, title: `${a.alias} has gone quiet`, sub: `No tool calls for ${getSettings().quietMin} min · last: ${a.now ?? 'unknown'}`, phaseIdx: phaseIdxRef.current.get(a.phase) ?? 0, tone: 'warn' }])
      notify(`${a.alias} has gone quiet`, `No tool calls for ${getSettings().quietMin} minutes. Last: ${a.now ?? 'unknown'}`, `quiet-${a.id}`, () => { setSelectedId(a.id); setSheetId(a.id) })
    }
    quietSeen.current = now
  }, [data])

  const phaseIdx = useMemo(() => new Map((data?.phases ?? []).map((p, i) => [p.title, i])), [data?.phases])
  const phaseIdxRef = useRef(phaseIdx)
  phaseIdxRef.current = phaseIdx
  const [filterReq, setFilterReq] = useState<{ f: FilterKey; n: number } | null>(null)
  const active = useMemo(() => {
    let best: Agent | null = null, bk = -1
    for (const a of data?.agents ?? []) {
      if (a.status === 'queued') continue
      const k = (a.status === 'running' ? (a.idle_s > quietS() ? 1e15 : 2e15) : 0) + (a.last_activity ? new Date(a.last_activity).getTime() : 0)
      if (k > bk) { bk = k; best = a }
    }
    return best ?? data?.agents[0] ?? null
  }, [data?.agents])
  const sheetAgent = (sheetId && data?.agents.find(a => a.id === sheetId)) || null

  // built from primitives: a finished run keeps the same axis object, so memoised rows skip the 3 s poll
  const t0 = data?.run.started ? epoch(data.run.started) : 0
  const t1 = data ? (data.run.ended ? epoch(data.run.ended) : epoch(data.now)) : 0
  const live = data ? data.run.state !== 'complete' && data.run.state !== 'stopped' : false
  const axis: Axis = useMemo(() => ({ t0, t1, live }), [t0, t1, live])

  const openDetail = useCallback((id: string) => { setSelectedId(id); setSheetId(id); setPeekId(null) }, [])
  // a shared link can open one agent, and one of its calls; '__err' asks for its first failed call
  const [linkCall, setLinkCall] = useState<string | null>(() => new URLSearchParams(location.search).get('call'))
  const linkAgent = useRef(new URLSearchParams(location.search).get('agent'))
  useEffect(() => {
    const id = linkAgent.current
    if (!id || !data?.agents.some(a => a.id === id)) return
    linkAgent.current = null
    openDetail(id)
    const u = new URL(location.href); u.searchParams.delete('agent'); u.searchParams.delete('call'); history.replaceState(null, '', u)
  }, [data, openDetail])
  const closeSheet = useCallback(() => { setSheetId(null); setLinkCall(null) }, [])
  const pickRun = useCallback((id: string | null) => {
    setPinnedRun(id); setSelectedId(null); setSheetId(null)
    const u = new URL(location.href)
    if (id) u.searchParams.set('run', id); else u.searchParams.delete('run')
    history.replaceState(null, '', u)
  }, [])
  // Fleet opens an agent's detail sheet in place, switching to its run first when needed
  const openAgent = useCallback((run: string, id: string) => {
    if (data?.run.id === run && data.agents.some(a => a.id === id)) { openDetail(id); return }
    pickRun(run); linkAgent.current = id
  }, [data, openDetail, pickRun])
  const pickRunRef = useRef(pickRun)
  pickRunRef.current = pickRun

  const setView = useCallback((v: View) => {
    setViewState(v); setPeekId(null)
    const u = new URL(location.href)
    u.searchParams.set('view', v === 'deck' ? 'bridge' : v)
    if (v === getSettings().defaultView) u.searchParams.delete('view')
    history.replaceState(null, '', u)
    window.scrollTo({ top: 0 })
  }, [])
  useEffect(() => { document.documentElement.classList.toggle('deck-mode', view === 'deck') }, [view])

  // keyboard: j/k, Enter, Esc, Cmd/Ctrl+K, v switches view
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(p => !p); return }
      if (palette) { if (e.key === 'Escape') setPalette(false); return }
      if (sheetId || settingsOpen) return
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return
      const rows = view === 'deck' ? [...document.querySelectorAll<HTMLElement>('.dk-row[data-id]')].map(el => data?.agents.find(a => a.id === el.dataset.id)).filter((a): a is Agent => !!a) : null
      const list = rows ?? data?.phases.flatMap(p => data.agents.filter(a => a.phase === p.title)) ?? []
      if (!list.length) return
      const i = list.findIndex(a => a.id === selectedId)
      const go = (n: Agent) => { setSelectedId(n.id); document.querySelector(`.crew[data-id="${n.id}"], .dk-row[data-id="${n.id}"]`)?.scrollIntoView({ block: 'nearest' }) }
      const deep = view === 'deck' || window.scrollY > 200
      if (e.key === 'j' || (e.key === 'ArrowDown' && !t?.closest('[role=listbox]') && deep)) { e.preventDefault(); go(list[Math.min(list.length - 1, i + 1)]) }
      else if (e.key === 'k' || (e.key === 'ArrowUp' && deep)) { e.preventDefault(); go(list[Math.max(0, i - 1)]) }
      else if (e.key === 'Enter' && selectedId && !t?.closest('.crew, .dk-row, button, a')) openDetail(selectedId)
      else if (e.key === 'Escape') { setSelectedId(null); setDone(null); setPeekId(null) }
      else if (e.key === '/') { e.preventDefault(); setPalette(true) }
      else if (e.key === 'v') setView(view === 'deck' ? 'fleet' : 'deck')
      else if (e.key === 'r') setView(view === 'report' ? getSettings().defaultView : 'report')
      else if (e.key === ',') { e.preventDefault(); setSettingsOpen(true) }
      else if (e.key === 'e' || e.key === 'E') {
        // next agent with a failed call, in the order the screen shows them
        const bad = list.filter(a => a.errors > 0)
        if (!bad.length) return
        const j = bad.findIndex(a => a.id === selectedId)
        const n = bad[j < 0 ? (e.key === 'E' ? bad.length - 1 : 0) : (j + (e.key === 'E' ? -1 : 1) + bad.length) % bad.length]
        go(n); setLinkCall('__err'); openDetail(n.id)
      }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [data, selectedId, sheetId, palette, openDetail, view, setView, settingsOpen])

  // smooth scroll (Lenis) and cursor-following card spotlight
  useEffect(() => {
    let raf = 0, lenis: Lenis | null = null
    if (!prefersReduced() && view === 'report') {
      lenis = new Lenis({ lerp: 0.1, smoothWheel: true })
      lenis.on('scroll', emitSmoothScroll)
      setScroller({ scrollTo: (el, o) => lenis!.scrollTo(el as HTMLElement, { offset: o?.offset ?? 0, duration: o?.duration ?? 1.2 }), stop: () => lenis!.stop(), start: () => lenis!.start() })
      const loop = (t: number) => { lenis!.raf(t); raf = requestAnimationFrame(loop) }
      raf = requestAnimationFrame(loop)
    } else setScroller(null)
    const move = (e: PointerEvent) => {
      const c = (e.target as HTMLElement | null)?.closest?.('.card, .crew') as HTMLElement | null
      if (!c) return
      const r = c.getBoundingClientRect()
      c.style.setProperty('--mx', `${e.clientX - r.left}px`); c.style.setProperty('--my', `${e.clientY - r.top}px`)
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => { cancelAnimationFrame(raf); lenis?.destroy(); setScroller(null); window.removeEventListener('pointermove', move) }
  }, [reduced, view])

  // test hooks
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__simmer = {
      toast: () => { const a = dataRef.current?.agents[0]; if (a) pushToast({ ...a, files: a.files.length ? a.files : [{ path: 'x', name: 'index.html', url: null, ts: null }] }, 0) },
      complete: () => { const s = dataRef.current; if (s) setDone({ name: s.run.name, total: s.run.total, seconds: 1450 }) },
      fps: () => stage.fps, stage,
    }
  }, [pushToast])

  // ?state=firstrun or ?state=loading previews those screens on a machine that already has runs
  const forced = new URLSearchParams(location.search).get('state')
  // Fleet needs no workflow run, so it works on a device that has never run one
  if (view === 'fleet' && (!data || forced === 'firstrun')) return (
    <><div className="bg" />
      <header className="topbar"><div className="topbar-in">
        <a className="brand" href="/" aria-label="simmer home"><Logo height={34} /></a><span className="sep" />
        <ViewSwitch view={view} onPick={setView} /><span className="grow" />
      </div></header>
      <Fleet onOpenAgent={openAgent} />
    </>
  )
  if (forced === 'firstrun') return <><div className="bg" /><FirstRun onFleet={() => setView('fleet')} /></>
  if (forced === 'loading') return <><div className="bg" /><Skeleton view={view === 'deck' ? 'deck' : 'report'} /></>
  if (!data) return <><div className="bg" />{empty ? <FirstRun onFleet={() => setView('fleet')} /> : <Skeleton view={view === 'deck' ? 'deck' : 'report'} />}</>

  const working = data.run.running > 0
  const calls = data.agents.reduce((n, a) => n + a.tool_calls, 0)
  const nowS = epoch(data.now)
  const rate = data.heat.counts.length ? data.heat.counts.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, data.heat.counts.length) : 0
  const energy = data.run.state === 'complete' ? 0.22 : Math.max(0.1, Math.min(1, 0.1 + data.run.running * 0.15 + (rate / 30) * 0.55))
  const peek = peekId ? data.agents.find(a => a.id === peekId) ?? null : null
  const runSecs = Math.max(0, axis.t1 - axis.t0)
  const complete = data.run.state === 'complete'
  const stopped = data.run.state === 'stopped'
  const quietN = data.agents.filter(a => statusOf(a) === 'quiet').length
  const peak = Math.max(0, ...data.heat.counts)
  const peakAt = data.heat.counts.indexOf(peak)

  // section headlines, derived from the data
  const hOverview = stopped ? `${data.run.done} of ${data.run.total} agents handed in before the run stopped.` : complete ? `${data.run.total} agents made ${calls.toLocaleString()} tool calls in ${minutes(runSecs)}.`
    : working ? `${data.run.running} ${data.run.running === 1 ? 'agent is' : 'agents are'} working. ${data.run.done} of ${data.run.total} have finished.`
      : `${data.run.done} of ${data.run.total} agents have finished.`
  const curPhase = data.phases.find(p => p.running > 0) ?? [...data.phases].reverse().find(p => p.total && p.done === p.total) ?? data.phases[0]
  const cpSpan = curPhase ? phaseSpan(data.agents, curPhase.title, nowS) : null
  const hTimeline = !curPhase ? 'Waiting for the first agent.' : curPhase.running > 0 || curPhase.done < curPhase.total
    ? `${curPhase.title} is under way: ${curPhase.done} of ${curPhase.total} agents done.`
    : `${curPhase.title} took ${curPhase.total} ${curPhase.total === 1 ? 'agent' : 'agents'}${cpSpan ? ` and ${minutes(cpSpan.t1 - cpSpan.t0)}` : ''}.`
  const top = [...data.agents].sort((a, b) => b.tool_calls - a.tool_calls)[0]
  const hCrew = top && top.tool_calls ? `${top.alias} did the heavy lifting: ${top.tool_calls} calls over ${minutes(top.status === 'running' ? nowS - epoch(top.start) : top.elapsed_s)}.` : 'The crew is getting ready.'
  const lastPhase = data.phases[data.phases.length - 1]
  const lpSpan = lastPhase ? phaseSpan(data.agents, lastPhase.title, nowS) : null
  const hActivity = complete && lastPhase && lpSpan ? `${lastPhase.title} finished in ${minutes(lpSpan.t1 - lpSpan.t0)}.` : active ? `${active.alias} acted most recently.` : 'Nothing has happened yet.'
  const ThemeIcon = mode === 'system' ? Monitor : mode === 'light' ? Sun : Moon

  return (
    <MotionConfig reducedMotion={settings.motion === 'reduced' ? 'always' : 'user'}>
      <div className={'bg' + (working ? ' bg-live' : '')} aria-hidden="true" />
      <header className="topbar">
        <div className="topbar-in">
          <a className="brand" href="/" aria-label="simmer home"><Logo live={working} height={34} /></a>
          <span className="sep" />
          <RunSwitcher runs={data.runs} currentId={data.run.id} pinned={!!pinnedRun} onPick={pickRun} />
          <LivePill data={data} onPick={pickRun} />
          {!(online && working && liveRuns(data).length > 1) && <span className={'hpill conn-run' + (online ? (working ? ' live' : stopped ? ' stopped' : '') : ' off')}><i />{online ? (working ? 'Live' : stopped ? 'Stopped' : 'Connected') : 'Reconnecting'}</span>}
          {quietN > 0 && <button className="hpill quietbtn" onClick={() => { setView('deck'); setFilterReq({ f: 'quiet', n: Date.now() }) }} title="Show the quiet agents on the Bridge"><i />{quietN} quiet</button>}
          <span className="sep" />
          <ViewSwitch view={view} onPick={setView} />
          <span className="grow" />
          <button className="kbtn kbtn-theme" onClick={cycle} aria-label={`Theme: ${mode}. Click to change`} title={`Theme: ${mode}`}><ThemeIcon size={14} /></button>
          <button className="kbtn" onClick={() => setSettingsOpen(true)} aria-label="Settings (comma)" title="Settings"><Settings2 size={14} /></button>
          <button className="kbtn kbtn-pal" onClick={() => setPalette(true)} aria-label="Open command palette (Command K)"><Command size={13} /><span>K</span></button>
        </div>
      </header>
      {stopped && (
        <div className="stale-bar" role="status">
          <i />
          <span><b>This run looks stopped.</b> No agent has done anything for {fmtDur(data.run.idle_s)}, and {data.run.total - data.run.done} of {data.run.total} never handed in. Simmer calls a run stopped after 30 minutes with no activity, and picks it back up if an agent carries on.</span>
        </div>
      )}

      {view === 'fleet' ? <Fleet onOpenAgent={openAgent} /> : view === 'deck' ? <ControlDeck data={data} axis={axis} nowS={nowS} phaseIdx={phaseIdx} selectedId={selectedId} onOpen={openDetail} filterReq={filterReq} /> : <>
      <Hero light={resolved === 'light'} data={data} active={active} energy={energy} reduced={reduced} phaseIdx={phaseIdx} running={working} onPick={id => setPeekId(id)} viz={settings.heroViz} />
      <Peek agent={peek} phaseIdx={peek ? phaseIdx.get(peek.phase) ?? 0 : 0} onClose={() => setPeekId(null)} onOpen={() => peek && openDetail(peek.id)} />

      <main>
        <section className="sec col" id="overview" aria-labelledby="h-overview">
          <h2 className="sec-h" id="h-overview">{hOverview}</h2>
          <div className="ov">
            <div className="ov-gauge">
              <Gauge phases={data.phases} done={data.run.done} total={data.run.total} state={data.run.state} />
              
            </div>
            <div className="ov-main">
              <StatStrip run={data.run} agents={data.agents} heat={data.heat} working={working} />
              <div className="ov-chart">
                <div className="ov-cap"><b>Tool calls per minute</b><span className="mono">{peak ? `busiest minute: ${peak} calls at ${new Date(((data.heat.start ?? 0) + peakAt * data.heat.step) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'no calls yet'}</span></div>
                <HeatChart heat={data.heat} live={working} />
              </div>
            </div>
          </div>
        </section>

        <section className="sec col" id="activity" aria-labelledby="h-activity">
          <h2 className="sec-h" id="h-activity">{hActivity}</h2>
          <p className="sec-sub">Latest first. Consecutive actions by one agent are grouped into bursts.</p>
          <RecentTrack events={data.events} agents={data.agents} phaseIdx={phaseIdx} onOpen={openDetail} />
          <div className="act-grid">
            <ActivityFeed events={data.events} agents={data.agents} phaseIdx={phaseIdx} onOpen={openDetail} />
            <ActivitySide agents={data.agents} events={data.events} phaseIdx={phaseIdx} onOpen={openDetail} />
          </div>
        </section>

        <section className="sec col" id="timeline" aria-labelledby="h-timeline">
          <h2 className="sec-h" id="h-timeline">{hTimeline}</h2>
          <p className="sec-sub">One line per agent. Each tick is a tool call, and dotted stretches are time spent thinking or waiting.</p>
          <FlightPaths agents={data.agents} phases={data.phases} axis={axis} nowS={nowS} selectedId={selectedId} onOpen={openDetail} />
        </section>

        <section className="sec col" id="agents" aria-labelledby="h-agents">
          <h2 className="sec-h" id="h-agents">{hCrew}</h2>
          <p className="sec-sub">Select an agent to see the full summary, files and activity.</p>
          <CrewRoster phases={data.phases} agents={data.agents} selectedId={selectedId} onOpen={openDetail} />
        </section>

        <Footer agents={data.agents} />
      </main>
      </>}

      <Sheet agent={sheetAgent} phaseIdx={sheetAgent ? phaseIdx.get(sheetAgent.phase) ?? 0 : 0} onClose={closeSheet} runId={data?.run.id} initialCall={linkCall} />
      <Toasts items={toasts} onClick={(id, run) => run ? pickRun(run) : openDetail(id)} onDismiss={id => setToasts(l => l.filter(t => t.id !== id))} />
      <Celebrate done={done} onClose={() => setDone(null)} />
      <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} theme={mode} onTheme={setTheme} />
      <Palette open={palette} onClose={() => setPalette(false)} agents={data.agents} runs={data.runs} phaseIdx={phaseIdx} onSelect={openDetail} onRun={pickRun} onFollow={() => setSelectedId(null)} />
    </MotionConfig>
  )
}
