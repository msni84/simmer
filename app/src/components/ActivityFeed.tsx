import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Agent, LogEvent } from '../types'
import { clock, epoch, pastTense, phaseColor, statusOf } from '../utils'
import { Avatar } from './Avatar'

interface Burst { key: string; agent: Agent; items: LogEvent[]; actions: number; newest: number; oldest: number; milestone: boolean }

function build(events: LogEvent[], byId: Map<string, Agent>): Burst[] {
  const out: Burst[] = []
  for (const e of events) {
    const a = byId.get(e.agent); if (!a) continue
    const t = epoch(e.ts)
    const milestone = e.kind === 'started' || e.kind === 'done'
    const cur = out[out.length - 1]
    if (cur && !milestone && !cur.milestone && cur.agent.id === a.id && cur.oldest - t < 180) {
      cur.items.push(e); cur.oldest = t; if (e.kind === 'tool') cur.actions++
    } else out.push({ key: '', agent: a, items: [e], actions: e.kind === 'tool' ? 1 : 0, newest: t, oldest: t, milestone })
  }
  out.forEach(b => { b.key = `${b.agent.id}|${b.milestone ? b.items[0].kind : ''}|${b.oldest}` })
  return out
}
const dur = (s: number) => (s < 60 ? 'under a minute' : `${Math.round(s / 60)} min`)

export function ActivityFeed({ events, agents, phaseIdx, onOpen }: { events: LogEvent[]; agents: Agent[]; phaseIdx: Map<string, number>; onOpen: (id: string) => void }) {
  const byId = useMemo(() => new Map(agents.map(a => [a.id, a])), [agents])
  const bursts = useMemo(() => build(events, byId), [events, byId])
  const [open, setOpen] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const shown = all ? bursts : bursts.slice(0, 9)
  return (
    <ol className="feed">
      <AnimatePresence initial={false}>
        {shown.map((b, i) => {
          const a = b.agent, st = statusOf(a)
          const isOpen = open === b.key
          const tools = b.items.filter(e => e.kind === 'tool')
          const errN = b.items.filter(e => e.kind === 'error').length
          const head = b.milestone ? `${a.alias} ${b.items[0].kind === 'started' ? 'clocked in' : 'handed in the work'}` : `${a.alias} · ${b.actions || 1} ${b.actions === 1 ? 'action' : 'actions'} in ${dur(b.newest - b.oldest)}`
          return (
            <motion.li key={b.key} layout="position" className={'feed-i' + (i === 0 && st === 'working' ? ' live' : '')} initial={{ opacity: 0, y: -12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 34 }}>
              <span className="feed-dot" />
              <div className="feed-main">
                <button className="feed-head" onClick={() => (b.milestone ? onOpen(a.id) : setOpen(isOpen ? null : b.key))} aria-expanded={b.milestone ? undefined : isOpen}>
                  <Avatar label={a.label} status={st} size={30} img={a.avatar_url} tint={a.avatar_tint} phaseColor={phaseColor(phaseIdx.get(a.phase) ?? 0)} />
                  <span className="feed-t"><b>{head}{errN > 0 && <em className="feed-err"> · {errN} {errN === 1 ? 'error' : 'errors'}</em>}</b>{!b.milestone && tools[0] && <small>{pastTense(tools[0].text)}</small>}</span>
                  <time className="mono">{clock(b.items[0].ts).slice(0, 5)}</time>
                  {!b.milestone && <ChevronDown size={15} className={'feed-chev' + (isOpen ? ' o' : '')} />}
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.ul className="feed-more" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }}>
                      {b.items.map((e, k) => <li key={k} className={e.kind === 'error' ? 'err' : undefined}><time className="mono">{clock(e.ts)}</time><span>{e.kind === 'said' ? `“${e.text}”` : e.kind === 'error' ? e.text : pastTense(e.text)}</span></li>)}
                    </motion.ul>
                  )}
                </AnimatePresence>
              </div>
            </motion.li>
          )
        })}
      </AnimatePresence>
      {bursts.length > 9 && <li className="feed-all"><button onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show ${bursts.length - 9} earlier bursts`}</button></li>}
      {bursts.length === 0 && <li className="empty">No activity yet.</li>}
    </ol>
  )
}
