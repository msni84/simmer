import { useTick } from '../api'

export function RunClock({ started, ended }: { started: string | null; ended: string | null }) {
  const now = useTick(ended ? 60000 : 1000)
  if (!started) return <>-</>
  const s = Math.max(0, Math.floor(((ended ? new Date(ended).getTime() : now) - new Date(started).getTime()) / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return <span className="num">{h ? `${h}:${p(m)}` : p(m)}<small>{h ? 'h' : `:${p(x)}`}</small></span>
}
