import { fmtDur } from './utils'
import { quietS } from './settings'

// every agent on this device: the lead of each Claude Code session, the subagents it starts and its workflow swarms
export interface FleetAgent {
  id: string; kind: 'swarm' | 'subagent' | 'lead'; label: string; type: string; model: string; session: string; parent: string | null
  run: string | null; run_name: string | null; phase: string | null; status: string; start: string | null; last: string | null
  idle_s: number; tool_calls: number | null; now: string | null; errors: number; attn: string | null; result: string | null; said?: string | null
  alias: string; role: string; avatar_url: string | null; avatar_tint: string | null
  // leads only, from the plugin's hooks: why the session waits. Absent on servers and plugins older than 0.2.27
  ask_kind?: 'permission' | 'reply' | null; ask?: string | null
  err_1h?: number
}
export interface FleetSession { title: string | null; cwd: string; project: string; live: boolean; state: string }
export interface FleetData { agents: FleetAgent[]; sessions: Record<string, FleetSession>; hours: number; older: number; runs: number; now: string; attention?: boolean }
export type St = 'working' | 'quiet' | 'waiting' | 'done' | 'stopped' | 'ended' | 'queued'
export type Filter = 'all' | 'needs' | 'working' | 'quiet' | 'queued' | 'done' | 'errors'
export const FILTERS: Filter[] = ['all', 'needs', 'working', 'quiet', 'queued', 'done', 'errors']

export const stOf = (a: FleetAgent): St => a.status === 'running' ? (a.kind !== 'lead' && a.idle_s > quietS() ? 'quiet' : 'working')
  : a.status === 'waiting' ? 'waiting' : a.status === 'done' ? 'done' : a.status === 'stopped' ? 'stopped' : a.status === 'ended' ? 'ended' : 'queued'
export const isLive = (s: St) => s === 'working' || s === 'quiet' || s === 'queued' || s === 'waiting'
// an agent that needs a look: the server's reasons (recent errors on a running agent, a swarm agent that stopped this hour), or quiet
export const attnOf = (a: FleetAgent) => a.kind === 'lead' ? null : a.attn ?? (stOf(a) === 'quiet' ? `quiet for ${fmtDur(a.idle_s)}` : null)

// A session needs you while a permission prompt is open, and for an hour after it stopped to wait for a reply.
// Every open session that is not busy reports "waiting", so without the hour a session left open for days would
// sit in the inbox for good.
export const FRESH_S = 3600
export const needsYou = (l: FleetAgent) => l.kind === 'lead' && stOf(l) === 'waiting' && (l.ask_kind === 'permission' || l.idle_s < FRESH_S)
export const askText = (l: FleetAgent) => l.ask || (l.ask_kind === 'permission' ? 'Asking for permission.' : 'Waiting for your reply.')
export const needsAny = (a: FleetAgent) => a.kind === 'lead' ? needsYou(a) : !!attnOf(a)

export const matches = (a: FleetAgent, f: Filter) => {
  const st = stOf(a)
  return f === 'all' ? true : f === 'needs' ? needsAny(a) : f === 'errors' ? (a.err_1h ?? 0) > 0 : a.kind !== 'lead' && st === f
}

export interface Counts { needs: number; working: number; quiet: number; queued: number; done: number; errors: number }
export function countsOf(all: FleetAgent[]): Counts {
  const sub = all.filter(a => a.kind !== 'lead'), n = (s: St) => sub.filter(a => stOf(a) === s).length
  return { needs: all.filter(needsAny).length, working: n('working'), quiet: n('quiet'), queued: n('queued'), done: n('done'), errors: sub.reduce((s, a) => s + (a.err_1h ?? 0), 0) }
}

export const ago = (iso: string | null, now: number) => {
  if (!iso) return ''
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000)
  return s < 45 ? 'now' : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ${String(Math.round((s % 3600) / 60) % 60).padStart(2, '0')}m ago` : `${Math.floor(s / 86400)}d ago`
}

export const projectName = (s?: FleetSession) => s?.project || 'No folder'
// one steady colour per project, from its name
export function projectColor(name: string) {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return `oklch(0.72 0.13 ${h % 360})`
}

// phases in the order their first agent started; phases that have not started keep the order they arrive in
export function phasesOf(agents: FleetAgent[]): string[] {
  const first = new Map<string, number>()
  agents.forEach((a, i) => {
    const ph = a.phase || 'agents', t = a.start ? new Date(a.start).getTime() : Number.MAX_SAFE_INTEGER - agents.length + i
    if (!first.has(ph) || t < first.get(ph)!) first.set(ph, t)
  })
  return [...first.entries()].sort((x, y) => x[1] - y[1]).map(e => e[0])
}

export const avatarStatus = (st: St) => st === 'ended' || st === 'stopped' ? 'stopped' as const : st === 'waiting' ? 'queued' as const : st
export const ST_WORD: Record<St, string> = { working: 'working', quiet: 'quiet', queued: 'queued', waiting: 'waiting on you', done: 'done', ended: 'ended', stopped: 'stopped' }
