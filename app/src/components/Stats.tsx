import type { Agent, Heat, RunInfo } from '../types'
import { clock } from '../utils'
import { AnimatedNumber } from './AnimatedNumber'
import { MiniSpark } from './Heat'
import { RunClock } from './RunClock'

export function StatStrip({ run, agents, heat, working }: { run: RunInfo; agents: Agent[]; heat: Heat; working: boolean }) {
  const calls = agents.reduce((n, a) => n + a.tool_calls, 0)
  const fails = agents.reduce((n, a) => n + a.errors, 0)
  const failing = agents.filter(a => a.errors > 0).length
  const lastMin = heat.counts.length ? heat.counts[heat.counts.length - 1] : 0
  const latest = [...agents].filter(a => a.last_activity).sort((a, b) => (b.last_activity! > a.last_activity! ? 1 : -1))[0]
  return (
    <dl className="strip">
      <div className="stat">
        <dd className="big"><AnimatedNumber value={fails} /></dd>
        <dt>failed calls</dt>
        <p>{fails ? `across ${failing} agent${failing === 1 ? '' : 's'}` : 'none so far'}</p>
      </div>
      <div className="stat">
        <dd className="big"><AnimatedNumber value={run.running} />{working && <i className="kdot" />}</dd>
        <dt>working right now</dt>
        <p>{latest ? `${latest.alias} acted last` : 'nobody yet'}</p>
      </div>
      <div className="stat">
        <dd className="big"><AnimatedNumber value={calls} /></dd>
        <dt>tool calls</dt>
        <p><MiniSpark values={heat.counts.slice(-24)} w={56} h={20} accent={working} /><span>{lastMin} last minute</span></p>
      </div>
      <div className="stat">
        <dd className="big"><RunClock started={run.started} ended={run.ended} /></dd>
        <dt>{run.state === 'complete' ? 'total run time' : 'run time so far'}</dt>
        <p>started {clock(run.started).slice(0, 5)}</p>
      </div>
    </dl>
  )
}
