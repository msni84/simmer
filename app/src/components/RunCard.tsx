import type { Phase, RunInfo } from '../types'
import { clock, phaseColor } from '../utils'
import { RunClock } from './RunClock'
import { RUN_ART as A } from './runArt'
import type { HeroViz } from '../settings'

type Props = { run: RunInfo; phases: Phase[]; complete: boolean; stopped: boolean; cur?: Phase; viz: HeroViz }

// the hero's visual, echoed behind the tile: a slice of it peeking in from the right, faded out towards the text
const R = A.r, CX = A.cx, CY = A.cy
const hexes = (() => {
  // pointy hexagons on a staggered grid; a few cells filled, picked by a fixed hash so the pattern never shuffles
  const r = 26, w = Math.sqrt(3) * r, out: { d: string; on: boolean }[] = []
  for (let row = 0; row * r * 1.5 < A.h + r; row++) for (let col = 0; col * w < A.w + w; col++) {
    const x = col * w + (row % 2 ? w / 2 : 0), y = row * r * 1.5
    const d = 'M' + Array.from({ length: 6 }, (_, k) => { const a = Math.PI / 3 * k - Math.PI / 6; return `${(x + (r - 2) * Math.cos(a)).toFixed(1)} ${(y + (r - 2) * Math.sin(a)).toFixed(1)}` }).join('L') + 'Z'
    out.push({ d, on: ((row * 7 + col * 13) * 2654435761 >>> 0) % 5 === 0 })
  }
  return out
})()
const flows = Array.from({ length: 9 }, (_, k) => {
  // the pipeline's flow lines: gentle waves, each a little out of phase with the next
  const y0 = 22 + k * 23, pts: string[] = []
  for (let x = 0; x <= A.w; x += 10) pts.push(`${x} ${(y0 + Math.sin(x / 46 + k * 0.9) * 9 + Math.sin(x / 19 + k) * 2.5).toFixed(1)}`)
  return 'M' + pts.join('L')
})

function Art({ viz }: { viz: HeroViz }) {
  const round = viz === 'core' || viz === 'radar'
  return (
    <svg className={`rc-art rc-art-${viz}`} viewBox={`0 0 ${A.w} ${A.h}`} preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <defs>
        {/* the round patterns thin out towards their rim instead of stopping dead where they were clipped */}
        <radialGradient id="rc-art-fade" gradientUnits="userSpaceOnUse" cx={CX} cy={CY} r={R}>
          <stop offset="0.45" stopColor="#fff" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id="rc-art-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={A.w} height={A.h}><rect width={A.w} height={A.h} fill="url(#rc-art-fade)" /></mask>
      </defs>
      <g mask={round ? 'url(#rc-art-mask)' : undefined}>
        {viz === 'core' && <>
          <circle cx={CX} cy={CY} r={R} className="rc-art-disc" />
          <path d={A.d} className="rc-art-lines" />
        </>}
        {viz === 'radar' && <>
          <circle cx={CX} cy={CY} r={R} className="rc-art-disc" />
          {[1, 2, 3, 4, 5, 6].map(k => <circle key={k} cx={CX} cy={CY} r={R * k / 6} className="rc-art-lines" />)}
          {Array.from({ length: 12 }, (_, k) => { const a = Math.PI / 6 * k; return <line key={k} x1={CX} y1={CY} x2={CX + R * Math.cos(a)} y2={CY + R * Math.sin(a)} className="rc-art-ring" /> })}
          <path d={`M${CX} ${CY}L${CX + R * Math.cos(3.6)} ${CY + R * Math.sin(3.6)}A${R} ${R} 0 0 1 ${CX + R * Math.cos(4.1)} ${CY + R * Math.sin(4.1)}Z`} className="rc-art-sweep" />
          {[[3.75, .55], [4.4, .78], [3.3, .36], [4.9, .62]].map(([a, d], k) => <circle key={k} cx={CX + R * d * Math.cos(a)} cy={CY + R * d * Math.sin(a)} r="3.2" className="rc-art-dot" />)}
        </>}
        {viz === 'pipeline' && <>
          {flows.map((d, k) => <path key={k} d={d} className="rc-art-lines" />)}
          {[150, 250, 350].map(x => <line key={x} x1={x} y1="20" x2={x} y2={A.h - 10} className="rc-art-ring" strokeDasharray="2 5" />)}
          {[150, 250, 350].flatMap((x, i) => [1, 3, 5, 7].map(k => { const kk = k + i % 2; return <circle key={`${x}-${k}`} cx={x} cy={22 + kk * 23 + Math.sin(x / 46 + kk * 0.9) * 9 + Math.sin(x / 19 + kk) * 2.5} r="3.4" className="rc-art-dot" /> }))}
        </>}
        {viz === 'hive' && hexes.map((h, k) => <path key={k} d={h.d} className={h.on ? 'rc-art-cell' : 'rc-art-lines'} />)}
      </g>
      {viz === 'core' && <ellipse cx={CX} cy={CY} rx={R * 1.32} ry={R * 0.42} transform={`rotate(-14 ${CX} ${CY})`} className="rc-art-ring" />}
    </svg>
  )
}

const Check = () => <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>

// The Bridge's lead tile: run clock, a running/complete badge and a phase stepper. It goes solid accent when the run lands.
export function RunCard({ run, phases, complete, stopped, cur, viz }: Props) {
  const s = complete ? 'done' : stopped ? 'stopped' : 'live'
  return (
    <div className={`dk-tile dk-run rc rc-${s}`}>
      <Art viz={viz} />
      {/* same four rows as the other tiles (label, number, bar, caption); the pill already says how the run stands, so the label row carries the times */}
      <div className="rc-top">
        <span className="dk-k">{[!complete && !stopped && (cur ? `${cur.title} phase` : 'Run'), `started ${clock(run.started).slice(0, 5)}`, run.ended && `${stopped ? 'last activity' : 'ended'} ${clock(run.ended).slice(0, 5)}`].filter(Boolean).join(' · ')}</span>
        <span className={`rc-chip rc-chip-${s}`}>{complete ? <Check /> : <i />}{complete ? 'Complete' : stopped ? 'Stopped' : 'Running'}</span>
      </div>
      <span className="dk-v rc-clock"><RunClock started={run.started} ended={run.ended} /></span>
      <ol className="rc-steps" aria-label="Phases">
        {phases.map((ph, i) => {
          const st = ph.total && ph.done >= ph.total ? 'done' : ph.running ? 'now' : 'next'
          return <li key={ph.title} className={`rc-step rc-step-${st}`} style={{ ['--c' as string]: phaseColor(i) }} title={`${ph.title}: ${ph.done} of ${ph.total} done`}><b />{ph.title}</li>
        })}
      </ol>
    </div>
  )
}
