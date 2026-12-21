import type { Agent, Phase } from '../types'
import { fmtDur, freshSaid, nowText, phaseColor, statusOf } from '../utils'
import { Avatar } from './Avatar'
import { Elapsed } from './Elapsed'
import { handLine } from './ActivitySide'

const line = (a: Agent) => a.status === 'done' ? handLine(a.result) || 'Finished its task.' : a.status === 'queued' ? 'Waiting for its turn.' : nowText(a) + '.'
const time = (a: Agent) => a.status === 'queued' ? '-' : a.status === 'running' ? <Elapsed since={a.start} /> : fmtDur(a.elapsed_s)

type P = { phases: Phase[]; agents: Agent[]; selectedId: string | null; onOpen: (id: string) => void }

// the Report's agents section: one short row per agent, grouped by phase, two columns on wide screens
export function CrewRoster({ phases, agents, selectedId, onOpen }: P) {
  return (
    <div className="ros">
      {phases.map((ph, i) => {
        const list = agents.filter(a => a.phase === ph.title)
        if (!list.length) return null
        return (
          <div key={ph.title} className="ros-ph" style={{ ['--c' as string]: phaseColor(i) }}>
            <div className="ros-h"><i />{ph.title}<span className="mono">{ph.done}/{ph.total}</span></div>
            <div className="ros-grid">
              {list.map(a => {
                const st = statusOf(a)
                return (
                  <button key={a.id} className={`ros-row ros-${st}` + (a.id === selectedId ? ' on' : '')} onClick={() => onOpen(a.id)}>
                    <Avatar label={a.label} status={st} size={40} img={a.avatar_url} tint={a.avatar_tint} phaseColor={phaseColor(i)} />
                    <span className="ros-id"><b>{a.alias}</b><small>{a.role}</small></span>
                    {freshSaid(a) ? <span className="ros-line ros-two"><span>{line(a)}</span><i key={a.said_ts ?? ''} className="fl-fade">“{freshSaid(a)}”</i></span> : <span className="ros-line">{line(a)}</span>}
                    <span className="ros-st mono">{time(a)}<em>{a.tool_calls} calls{a.errors > 0 && <u> · {a.errors} err</u>}</em></span>
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
