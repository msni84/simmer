import { useEffect, useState } from 'react'
import { countsOf, stOf, type FleetData, type Filter } from '../fleetModel'
import { FleetBoard, validFilter } from './FleetBoard'

export type { FleetAgent } from '../fleetModel'

const WINDOW_TEXT: Record<number, string> = { 1: '1 hour', 24: '24 hours', 168: '7 days' }
// the filters survive a trip to Report and back
const KEY = 'simmer-fleet'
const saved = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}') as { hours?: number; filter?: string; project?: string } } catch { return {} } }

export function Fleet({ onOpenAgent }: { onOpenAgent: (run: string, id: string) => void }) {
  const [hours, setHours] = useState(() => saved().hours ?? 24)
  const [filter, setFilter] = useState<Filter>(() => validFilter(saved().filter))
  const [project, setProject] = useState(() => saved().project ?? 'all')
  const [data, setData] = useState<FleetData | null>(null)
  const [offline, setOffline] = useState(false)
  useEffect(() => { sessionStorage.setItem(KEY, JSON.stringify({ hours, filter, project })) }, [hours, filter, project])

  useEffect(() => {
    let dead = false, timer: number | undefined
    const tick = async () => {
      try {
        const d = (await (await fetch(`/api/fleet?hours=${hours}`, { cache: 'no-store' })).json()) as FleetData
        if (!dead && d.agents) { setData(d); setOffline(false) }
      } catch { if (!dead) setOffline(true) }
      if (!dead) timer = window.setTimeout(tick, 4000)
    }
    tick()
    return () => { dead = true; window.clearTimeout(timer) }
  }, [hours])

  const now = data ? new Date(data.now).getTime() : Date.now()
  const all = data?.agents ?? []
  const c = countsOf(all)
  const busy = all.filter(a => a.kind === 'lead' && stOf(a) === 'working').length
  const sessions = new Set(all.map(a => a.session)).size
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
  const head = !data ? 'Looking for agents…'
    : c.needs ? `${n(c.needs, 'thing needs', 'things need')} you · ${n(c.working, 'agent', 'agents')} working`
    : c.working ? `${n(c.working, 'agent', 'agents')} working · nothing needs you`
    : busy ? `${n(busy, 'session', 'sessions')} working · no agents running`
    : `Nothing running · ${n(sessions, 'session', 'sessions')} in the last ${WINDOW_TEXT[hours] ?? hours + ' hours'}`

  return (
    <main className="fleet">
      <section className="sec col" aria-labelledby="h-fleet">
        <h2 className="sec-h fl-h" id="h-fleet" aria-live="polite"><span key={head} className="fl-fade">{head}</span></h2>
        <p className="sec-sub fm-sub">What needs you first, then every project on this device. One row per session; open a row for its agents.</p>
        {offline && <p className="fl-offline"><i />Simmer can’t reach its server, so these figures may be out of date. It keeps trying.</p>}
        {data && <FleetBoard data={data} now={now} hours={hours} setHours={setHours} filter={filter} setFilter={setFilter} project={project} setProject={setProject} onOpenAgent={onOpenAgent} />}
        {data && data.older > 0 && <p className="fl-foot">{data.older} older subagents fall outside this window.</p>}
      </section>
    </main>
  )
}
