import type { Phase } from '../types'
import { phaseColor } from '../utils'
import { AnimatedNumber } from './AnimatedNumber'

type Props = { phases: Phase[]; done: number; total: number; state: string }

const phaseState = (p: Phase) => (p.total && p.done >= p.total ? 'done' : p.running ? 'now' : p.done ? 'part' : 'next')

// overview progress: agents finished as a figure, then one block per agent coloured by phase (running agents outlined)
export function Gauge({ phases, done, total, state }: Props) {
  const cells = phases.flatMap((p, i) => Array.from({ length: p.total }, (_, k) => ({ c: phaseColor(i), s: k < p.done ? 'd' : k < p.done + p.running ? 'r' : '' })))
  const cur = phases.find(p => phaseState(p) === 'now')
  const sub = state === 'complete' ? 'agents finished, run complete' : state === 'stopped' ? 'agents finished, run stopped' : cur ? `agents finished, ${cur.title} running` : 'agents finished'
  return (
    <div className="fig">
      <div className="fig-num"><AnimatedNumber value={done} /><span className="fig-of">/{total}</span></div>
      <div className="fig-sub">{sub}</div>
      <div className="fig-bar" aria-hidden="true">{cells.map((x, i) => <i key={i} className={x.s} style={{ ['--c' as string]: x.c }} />)}</div>
      <ol className="fig-legend">
        {phases.map((p, i) => <li key={p.title} className={`pr-${phaseState(p)}`} style={{ ['--c' as string]: phaseColor(i), flexGrow: p.total }}>{p.title}</li>)}
      </ol>
    </div>
  )
}
