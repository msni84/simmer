import { useTick } from '../api'
import { fmtAgo, fmtDur } from '../utils'

export function Elapsed({ since, fixed }: { since: string | null; fixed?: number }) {
  const live = fixed == null && !!since
  const now = useTick(live ? 1000 : 60000)
  if (!live) return <span className="num">{fixed != null ? fmtDur(fixed) : '-'}</span>
  return <span className="num">{fmtDur((now - new Date(since!).getTime()) / 1000)}</span>
}
export function Ago({ at }: { at: string | null }) {
  const now = useTick(1000)
  if (!at) return <span>-</span>
  return <span>{fmtAgo((now - new Date(at).getTime()) / 1000)}</span>
}
