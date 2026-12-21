import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { X } from 'lucide-react'
import { ST_WORD, ago, askText, attnOf, avatarStatus, isLive, needsYou, phasesOf, projectColor, projectName, stOf, type FleetAgent, type FleetData, type FleetSession, type St } from '../fleetModel'
import { Avatar } from './Avatar'

/* Who started whom: project › session lead › swarm runs and subagents › phases › agents. Lines flow while an agent
   works and turn amber where something needs you. Phases and projects fold. */

type Base = { id: string; x: number; y: number; w: number; children: TNode[] }
type TNode = Base & (
  | { type: 'proj'; name: string; all: FleetAgent[]; leads: FleetAgent[]; working: number; attn: number; waiting: number; folded: boolean }
  | { type: 'ses'; sid: string; s: FleetSession; lead?: FleetAgent; ag: FleetAgent[] }
  | { type: 'run'; name: string; ag: FleetAgent[] }
  | { type: 'phase'; key: string; ph: string; ag: FleetAgent[]; open: boolean }
  | { type: 'agent'; a: FleetAgent })

const SC: Record<St, string> = { working: 'var(--accent)', quiet: 'var(--amber)', queued: 'var(--ink3)', done: 'var(--fm-ok)', ended: 'var(--line2)', stopped: 'var(--err)', waiting: 'var(--acc-ink)' }
const COLS = ['Projects', 'Sessions', 'Runs and subagents', 'Phases and subagents', 'Agents']
const base = (id: string): Base => ({ id, x: 0, y: 0, w: 0, children: [] })
const trouble = (a: FleetAgent) => a.kind === 'lead' ? needsYou(a) : !!attnOf(a)

function buildTree(d: FleetData, openPh: Set<string>, closedPh: Set<string>, folded: Set<string>): TNode[] {
  const A = d.agents, byProj = new Map<string, { sid: string; s: FleetSession; lead?: FleetAgent; ag: FleetAgent[] }[]>()
  Object.entries(d.sessions).forEach(([sid, s]) => {
    const lead = A.find(a => a.id === 'lead-' + sid), ag = A.filter(a => a.session === sid && a.kind !== 'lead')
    if (!lead && !ag.length) return
    // an ended session with no agents says nothing about who started whom
    if (!ag.length && lead && stOf(lead) === 'ended') return
    const p = projectName(s)
    byProj.set(p, [...(byProj.get(p) ?? []), { sid, s, lead, ag }])
  })
  return [...byProj.entries()].map(([p, ss]): TNode => {
    const all = ss.flatMap(x => x.ag), leads = ss.flatMap(x => x.lead ? [x.lead] : [])
    const proj: TNode = { ...base('p:' + p), type: 'proj', name: p, all, leads, folded: folded.has(p),
      working: all.filter(a => stOf(a) === 'working').length, attn: all.filter(a => attnOf(a)).length, waiting: leads.filter(needsYou).length }
    if (!proj.folded) ss.forEach(({ sid, s, lead, ag }) => {
      const ses: TNode = { ...base('s:' + sid), type: 'ses', sid, s, lead, ag }
      const ids = new Set(ag.map(a => a.id))
      const kids = (parent: string | null): TNode[] => ag.filter(a => a.kind === 'subagent' && ((a.parent && ids.has(a.parent) ? a.parent : null) === parent))
        .map(a => ({ ...base('a:' + sid + '/' + a.id), type: 'agent' as const, a, children: kids(a.id) }))
      ses.children.push(...kids(null))
      ;[...new Set(ag.flatMap(a => a.run ? [a.run] : []))].forEach(run => {
        const ra = ag.filter(a => a.run === run)
        const rn: TNode = { ...base('r:' + run), type: 'run', name: ra[0].run_name || 'Swarm', ag: ra }
        phasesOf(ra).forEach(ph => {
          const pa = ra.filter(a => (a.phase || 'agents') === ph), key = run + '/' + ph
          const active = pa.some(a => ['working', 'quiet'].includes(stOf(a)) || attnOf(a))
          const open = openPh.has(key) || (active && !closedPh.has(key))
          rn.children.push({ ...base('ph:' + key), type: 'phase', key, ph, ag: pa, open, children: open ? pa.map(a => ({ ...base('a:' + sid + '/' + a.id), type: 'agent' as const, a })) : [] })
        })
        ses.children.push(rn)
      })
      proj.children.push(ses)
    })
    return proj
  }).sort((a, b) => a.type === 'proj' && b.type === 'proj' ? (b.attn + b.waiting) - (a.attn + a.waiting) || b.working - a.working || a.name.localeCompare(b.name) : 0)
}

function layout(projects: TNode[], W: number, narrow: boolean) {
  const nodes: TNode[] = [], edges: [TNode, TNode][] = []
  const colW = narrow ? 185 : Math.max(200, (W - 40 - 190) / 4)
  const NW = (narrow ? [160, 165, 160, 160, 160] : [170, 215, 190, 190, 190]).map(w => Math.min(w, colW - 22))
  let y = 48
  const place = (n: TNode, depth: number, parent: TNode | null) => {
    n.x = 20 + depth * colW; n.w = NW[Math.min(depth, 4)]
    if (n.children.length) { n.children.forEach(c => place(c, depth + 1, n)); n.y = (n.children[0].y + n.children[n.children.length - 1].y) / 2 }
    else { n.y = y + 20; y += 48 }
    if (n.type === 'ses') y += 10
    // a phase box is taller than the others, so the next row starts further down
    if (n.type === 'phase') y = Math.max(y, n.y + 40)
    nodes.push(n); if (parent) edges.push([parent, n])
  }
  projects.forEach(p => { place(p, 0, null); y += 26 })
  return { nodes, edges, H: y + 10, colW }
}

function edgeState(c: TNode) {
  const ag = c.type === 'agent' ? [c.a] : c.type === 'proj' ? [...c.all, ...c.leads] : c.type === 'ses' ? [...(c.lead ? [c.lead] : []), ...c.ag] : c.ag
  if (ag.some(trouble)) return 'attn'
  if (ag.some(a => a.kind !== 'lead' && stOf(a) === 'working')) return 'working'
  return ag.some(a => isLive(stOf(a)) && (a.kind !== 'lead' || stOf(a) === 'working')) ? 'live' : 'idle'
}

const Lead = ({ size }: { size: number }) => <span className="fm-lead" style={{ width: size, height: size }} aria-hidden="true"><i /></span>

export function FleetTopology({ data, now, open, onClose, onOpenAgent }: { data: FleetData; now: number; open: boolean; onClose: () => void; onOpenAgent: (run: string, id: string) => void }) {
  const dlg = useRef<HTMLDialogElement>(null), host = useRef<HTMLDivElement>(null)
  const [openPh, setOpenPh] = useState<Set<string>>(new Set()), [closedPh, setClosedPh] = useState<Set<string>>(new Set()), [folded, setFolded] = useState<Set<string>>(new Set())
  const [width, setWidth] = useState(0)
  const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null)

  useEffect(() => {
    const d = dlg.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
    if (!open) setTip(null)
  }, [open])
  useEffect(() => {
    const el = host.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const narrow = width < 700
  const W = narrow ? 20 + 4 * 185 + 165 : Math.max(1040, width - 2)
  const { nodes, edges, H, colW } = useMemo(() => open && width ? layout(buildTree(data, openPh, closedPh, folded), W, narrow) : { nodes: [], edges: [], H: 0, colW: 0 }, [data, openPh, closedPh, folded, W, narrow, open, width])
  const byId = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes])

  const toggle = (set: Set<string>, key: string, on: boolean) => { const s = new Set(set); if (on) s.add(key); else s.delete(key); return s }
  const pick = (n: TNode) => {
    if (n.type === 'phase') { setOpenPh(s => toggle(s, n.key, !n.open)); setClosedPh(s => toggle(s, n.key, n.open)) }
    else if (n.type === 'proj') setFolded(s => toggle(s, n.name, !n.folded))
    else if (n.type === 'agent' && n.a.run) { onClose(); onOpenAgent(n.a.run, n.a.id) }
  }
  const move = (e: MouseEvent) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('.fm-n')?.dataset.id, n = id ? byId.get(id) : undefined
    setTip(n && (n.type === 'agent' || n.type === 'ses') ? { id: n.id, x: Math.min(e.clientX + 14, innerWidth - 330), y: Math.min(e.clientY + 14, innerHeight - 150) } : null)
  }

  const node = (n: TNode) => {
    const pos = (h: number): CSSProperties => ({ left: n.x, top: n.y - h, width: n.w })
    if (n.type === 'proj') {
      const bits = [n.working && `${n.working} working`, n.waiting && `${n.waiting} waiting on you`, n.attn && `${n.attn} in trouble`].filter(Boolean).join(' · ') || 'nothing running'
      return <button key={n.id} className="fm-n fm-n-proj" data-id={n.id} aria-expanded={!n.folded} style={pos(22)} onClick={() => pick(n)}>
        <span className="fm-pdot" style={{ background: projectColor(n.name) }} /><span className="fm-tx"><span className="fm-t">{n.name}</span><span className="fm-s">{bits}</span></span><span className="fm-tog">{n.folded ? '+' : '−'}</span>
      </button>
    }
    if (n.type === 'ses') {
      const s: St = n.lead ? stOf(n.lead) : 'ended', need = !!n.lead && needsYou(n.lead)
      return <div key={n.id} className={'fm-n' + (s === 'ended' ? ' fm-dim' : '') + (need ? ' fm-attn' : '')} data-id={n.id} style={pos(22)}>
        <Lead size={28} /><span className="fm-tx"><span className="fm-t">{n.s.title || 'Untitled session'}</span><span className="fm-s"><i className={`fm-dot fm-s-${s}`} /> lead · {need ? 'waiting on you' : s === 'waiting' ? 'idle' : ST_WORD[s]}</span></span>
      </div>
    }
    if (n.type === 'run') {
      const done = n.ag.filter(a => stOf(a) === 'done').length
      return <div key={n.id} className="fm-n" data-id={n.id} style={pos(20)}><span className="fm-dia" /><span className="fm-tx"><span className="fm-t">{n.name}</span><span className="fm-s">swarm · {done}/{n.ag.length} handed in</span></span></div>
    }
    if (n.type === 'phase') {
      const w = n.ag.filter(a => stOf(a) === 'working').length, at = n.ag.filter(a => attnOf(a)).length
      const sub = w ? `${w} working` : at ? `${at} in trouble` : n.ag.every(a => stOf(a) === 'queued') ? 'waiting to start' : n.ag.every(a => stOf(a) === 'done') ? 'all handed in' : 'not running'
      return <button key={n.id} className={'fm-n' + (at ? ' fm-attn' : '')} data-id={n.id} aria-expanded={n.open} style={pos(20)} onClick={() => pick(n)}>
        <span className="fm-tx"><span className="fm-t">{n.ph} ×{n.ag.length}</span><span className="fm-s">{sub}</span>
          <span className="fm-bar">{(['working', 'quiet', 'queued', 'done', 'stopped', 'ended'] as St[]).map(s => { const c = n.ag.filter(a => stOf(a) === s).length; return c ? <i key={s} style={{ width: `${(c / n.ag.length) * 100}%`, background: SC[s] }} /> : null })}</span></span>
        <span className="fm-tog">{n.open ? '−' : '+'}</span>
      </button>
    }
    const a = n.a, s = stOf(a), cls = 'fm-n' + (['done', 'ended'].includes(s) ? ' fm-dim' : '') + (attnOf(a) ? ' fm-attn' : '')
    const inner = <><Avatar label={a.label} status={avatarStatus(s)} size={28} img={a.avatar_url} tint={a.avatar_tint} phaseColor="var(--accent)" /><span className="fm-tx"><span className="fm-t">{a.alias}</span><span className="fm-s">{a.label}</span></span><i className={`fm-dot fm-s-${s}`} title={ST_WORD[s]} /></>
    return a.run ? <button key={n.id} className={cls} data-id={n.id} style={pos(21)} title="Show this agent's details" onClick={() => pick(n)}>{inner}</button> : <div key={n.id} className={cls} data-id={n.id} style={pos(21)}>{inner}</div>
  }

  const tn = tip ? byId.get(tip.id) : undefined
  return (
    <dialog ref={dlg} className="fm-topo-d" aria-label="Fleet topology" data-lenis-prevent onClose={onClose} onClick={e => { if (e.target === dlg.current) onClose() }}>
      <button className="fm-topo-x" aria-label="Close topology" onClick={onClose}><X size={16} /></button>
      <div className="fm-tc" ref={host} data-lenis-prevent>
        <div className="fm-tc-c" style={{ width: W, height: H }} onMouseMove={move} onMouseLeave={() => setTip(null)}>
          <svg width={W} height={H} aria-hidden="true">
            {edges.map(([p, c]) => {
              const x1 = p.x + p.w, x2 = c.x, mx = (x1 + x2) / 2, s = edgeState(c)
              return <path key={p.id + '>' + c.id} d={`M${x1},${p.y} C${mx},${p.y} ${mx},${c.y} ${x2},${c.y}`} fill="none" className={s === 'working' ? 'fm-flow' : undefined}
                stroke={s === 'attn' ? 'var(--amber)' : s === 'working' ? 'var(--accent)' : s === 'live' ? 'var(--ink3)' : 'var(--line2)'} strokeWidth={s === 'working' ? 1.8 : 1.2} />
            })}
          </svg>
          {nodes.length > 0 && COLS.map((h, i) => <span key={h} className="fm-tc-h" style={{ left: 20 + i * colW }}>{h}</span>)}
          {nodes.map(node)}
          {open && width > 0 && !nodes.length && <p className="fm-tc-empty">No sessions or agents in this window.</p>}
        </div>
      </div>
      {tip && tn && (tn.type === 'agent' || tn.type === 'ses') && <div className="fm-tip" style={{ left: tip.x, top: tip.y }}>
        {tn.type === 'agent' ? <>
          <b>{tn.a.alias} · {tn.a.label}</b>
          <span><i className={`fm-dot fm-s-${stOf(tn.a)}`} /> {ST_WORD[stOf(tn.a)]}{tn.a.now && stOf(tn.a) === 'working' ? <> · <span className="mono">{tn.a.now}</span></> : null}</span>
          {attnOf(tn.a) && <span className="fm-amber">{attnOf(tn.a)}</span>}
          {tn.a.said && <span>“{tn.a.said}”</span>}
          <small>{tn.a.tool_calls ?? 0} tool calls{tn.a.model ? ` · ${tn.a.model.replace('claude-', '')}` : ''} · {ago(tn.a.last, now) || 'not started'}</small>
        </> : <>
          <b>{tn.s.title || 'Untitled session'}</b>
          {tn.lead && <span><i className={`fm-dot fm-s-${stOf(tn.lead)}`} /> lead {needsYou(tn.lead) ? 'waiting on you' : stOf(tn.lead) === 'waiting' ? 'idle' : ST_WORD[stOf(tn.lead)]}</span>}
          {tn.lead && needsYou(tn.lead) && <span className="fm-amber">{askText(tn.lead)}</span>}
          <small>{tn.ag.length} {tn.ag.length === 1 ? 'agent' : 'agents'} · {projectName(tn.s)}</small>
        </>}
      </div>}
    </dialog>
  )
}
