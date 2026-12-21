import { useEffect, useRef, useState } from 'react'
import type { Agent, Status } from './types'
import { share, statusOf } from './utils'

export interface Handlers {
  onFinished?: (a: Agent) => void
  onRunComplete?: (s: Status) => void
}

export function useSwarm(runId: string | null, handlers: Handlers) {
  const [data, setData] = useState<Status | null>(null)
  const [online, setOnline] = useState(true)
  const [empty, setEmpty] = useState(false)
  const [loadedAt, setLoadedAt] = useState(0)
  const prev = useRef<Status | null>(null)
  const hnd = useRef(handlers)
  hnd.current = handlers

  useEffect(() => {
    let dead = false
    let timer: number | undefined
    let ctl: AbortController | null = null
    prev.current = null
    setData(null)

    const tick = async () => {
      ctl = new AbortController()
      try {
        // auto mode sticks to the run on screen while it is still going, so a second live swarm writing to its log
        // can't flip the view back and forth; once the run lands or stops (the server calls a run stopped after
        // SIMMER_STALE_MIN quiet minutes), follow the newest again
        const p0 = prev.current
        const stick = !runId && p0 && p0.run.state !== 'complete' && p0.run.state !== 'stopped'
        const want = runId ?? (stick ? p0.run.id : null)
        const r = await fetch('/api/status' + (want ? `?run=${encodeURIComponent(want)}` : ''), { cache: 'no-store', signal: ctl.signal })
        const next = (await r.json()) as Status & { error?: string }
        // a fresh install: the server is up but no workflow has run on this machine yet
        if (!dead && !next.run && next.error === 'no runs found') { setEmpty(true); setOnline(true); timer = window.setTimeout(tick, 3000); return }
        if (dead || !next.run) throw new Error('no run')
        setEmpty(false)
        // an older server sends fewer fields; fill them so every view can rely on them
        next.run.last_activity ??= null; next.run.idle_s ??= 0
        next.phases.forEach(ph => { ph.stopped ??= 0 })
        next.agents.forEach(ag => { ag.brief ??= null; ag.usage ??= []; ag.errors ??= 0; ag.err_list ??= []; ag.err_ts ??= [] })
        const p = prev.current
        if (p && p.run.id === next.run.id) {
          const was = new Map(p.agents.map(a => [a.id, a.status]))
          next.agents.forEach(a => { if (was.get(a.id) === 'running' && a.status === 'done') hnd.current.onFinished?.(a) })
          if (p.run.state !== 'complete' && next.run.state === 'complete') hnd.current.onRunComplete?.(next)
        }
        const shared = p ? share(p, next) : next
        prev.current = shared
        setData(shared)
        setOnline(true)
        setLoadedAt(Date.now())
      } catch {
        if (!dead) setOnline(false)
      }
      if (!dead) timer = window.setTimeout(tick, 3000)
    }
    tick()
    return () => { dead = true; ctl?.abort(); window.clearTimeout(timer) }
  }, [runId])

  return { data, online, loadedAt, empty }
}

// a run counts as live while its log changed in the last two minutes (the run switcher uses the same window)
export const LIVE_MS = 120000
export function liveRuns(s: Status) {
  const now = new Date(s.now).getTime()
  return s.runs.filter(r => now - new Date(r.mtime).getTime() < LIVE_MS)
}

export interface BgHandlers { onRunDone?: (s: Status) => void; onQuiet?: (a: Agent, s: Status) => void; onStopped?: (a: Agent, s: Status) => void }
// keeps an eye on the live runs that are not on screen, so their quiet agents, stops and finishes still raise an alert
export function useOtherLive(data: Status | null, handlers: BgHandlers) {
  const ids = data ? liveRuns(data).map(r => r.id).filter(id => id !== data.run.id).sort().join(',') : ''
  const hnd = useRef(handlers)
  hnd.current = handlers
  const prev = useRef(new Map<string, Status>())
  useEffect(() => {
    if (!ids) return
    let dead = false, timer: number | undefined
    const list = ids.split(',')
    const tick = async () => {
      for (const id of list) {
        try {
          const s = (await (await fetch(`/api/status?run=${encodeURIComponent(id)}`, { cache: 'no-store' })).json()) as Status
          if (dead || !s.run) continue
          s.agents.forEach(ag => { ag.errors ??= 0 })
          const p = prev.current.get(id)
          if (p) {
            if (p.run.state !== 'complete' && s.run.state === 'complete') hnd.current.onRunDone?.(s)
            const was = new Map(p.agents.map(a => [a.id, statusOf(a)]))
            for (const a of s.agents) {
              const st = statusOf(a), w = was.get(a.id)
              if (st === w) continue
              if (st === 'quiet') hnd.current.onQuiet?.(a, s)
              else if (st === 'stopped') hnd.current.onStopped?.(a, s)
            }
          }
          prev.current.set(id, s)
        } catch { /* the next tick tries again */ }
      }
      if (!dead) timer = window.setTimeout(tick, 6000)
    }
    tick()
    return () => { dead = true; window.clearTimeout(timer) }
  }, [ids])
}

let tickers: Record<number, { listeners: Set<() => void>; id: number }> = {}
export function useTick(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = tickers[ms] ?? (tickers[ms] = { listeners: new Set(), id: 0 })
    const fn = () => setNow(Date.now())
    t.listeners.add(fn)
    if (t.listeners.size === 1) t.id = window.setInterval(() => t.listeners.forEach(l => l()), ms)
    return () => {
      t.listeners.delete(fn)
      if (t.listeners.size === 0) { window.clearInterval(t.id) }
    }
  }, [ms])
  return now
}
