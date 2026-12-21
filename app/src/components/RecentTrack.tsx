import type { Agent, LogEvent } from '../types'
import { clock, pastTense, phaseColor, statusOf } from '../utils'
import { Avatar } from './Avatar'

// one stop per agent, most recently active on the left: what each one is doing now or last did.
// agents that have not started yet sit at the right end
export function RecentTrack({ events, agents, phaseIdx, onOpen }: { events: LogEvent[]; agents: Agent[]; phaseIdx: Map<string, number>; onOpen: (id: string) => void }) {
  const last = new Map<string, LogEvent>()
  for (const e of events) if (e.kind !== 'said' && !last.has(e.agent)) last.set(e.agent, e) // events arrive newest first; an agent's own notes read oddly out of context
  const active = agents.filter(a => last.has(a.id)).map(a => ({ a, e: last.get(a.id)! as LogEvent | null })).sort((x, y) => (y.e!.ts > x.e!.ts ? 1 : -1))
  const stops = [...active, ...agents.filter(a => !last.has(a.id)).map(a => ({ a, e: null as LogEvent | null }))]
  if (stops.length < 2) return null
  const what = (e: LogEvent | null, a: Agent) => (!e ? 'waiting to start' : statusOf(a) === 'stopped' ? 'stopped' : e.kind === 'done' ? 'handed in' : e.kind === 'started' ? 'clocked in' : e.kind === 'error' ? 'hit an error' : pastTense(e.text).replace(/^./, c => c.toLowerCase()))
  return (
    <div className="track"><div className="track-in" role="list" aria-label="Each agent, most recently active first">
      <div className="track-line" aria-hidden="true" />
      {stops.map(({ a, e }, i) => (
        <button key={a.id} role="listitem" className={'track-stop' + (i === 0 && e ? ' now' : '') + (!e ? ' wait' : '')} onClick={() => onOpen(a.id)} title={`${a.alias}: ${what(e, a)}`}>
          <span className="track-lab"><b>{a.alias}</b> {what(e, a)}</span>
          <Avatar label={a.label} status={statusOf(a)} size={34} img={a.avatar_url} tint={a.avatar_tint} phaseColor={phaseColor(phaseIdx.get(a.phase) ?? 0)} />
          <time className="mono">{e ? clock(e.ts).slice(0, 5) : '–'}</time>
        </button>
      ))}
    </div></div>
  )
}
