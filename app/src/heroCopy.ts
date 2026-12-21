// What the hero tells you at a glance, in priority order: something that needs you, then progress, then the outcome.
// Call counts stay in the stat strip below; no finish estimate, because later phases routinely run longer than earlier ones.
import type { Status } from './types'
import { epoch, statusOf } from './utils'

export type Tone = 'live' | 'warn' | 'ok' | ''
export interface Pill { text: string; tone: Tone }
export interface HeroCopy { headline: string; pills: Pill[]; phase: string; clock: 'live' | 'ran' | 'stopped'; outcome: { text: string; tone: Tone } | null }

const ERR_RECENT_S = 120

// "7 min", "under a minute", "1h 05m"
export function durShort(sec: number): string {
  const s = Math.max(0, sec)
  if (s < 60) return 'under a minute'
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60)
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`
}
const nth = (n: number) => (['first', 'second', 'third', 'fourth', 'fifth'][n - 1] ?? `${n}th`)
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

// The final agent's verdict as one short line: a "Verdict:" line wins, else the first sentence. Raw JSON results are skipped.
export function outcomeOf(d: Status): HeroCopy['outcome'] {
  const last = [...d.phases].reverse().find(p => p.total > 0)
  if (!last) return null
  const finals = d.agents.filter(a => a.phase === last.title && a.status === 'done' && a.result).sort((a, b) => epoch(b.end) - epoch(a.end))
  const a = finals[0]
  const raw = (a?.result ?? '').trim()
  if (!a || !raw || raw.startsWith('{') || raw.startsWith('[')) return null
  const plain = raw.replace(/^#+[^\n]*\n+/, '').replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^\s*([-*]|\d+\.)\s+/gm, '').replace(/\s+/g, ' ').trim()
  const v = plain.match(/verdict\s*:?\s*(.+)/i)
  const body = v ? v[1] : plain
  // two sentences for a verdict, so "build passes. Review fails on 3 bugs" keeps its second half
  const sents = body.match(/[^.!?]+[.!?]+/g) ?? [body]
  let text = sents.slice(0, v ? 2 : 1).map(x => x.trim()).join(' ')
  if (text.length > 150) text = text.slice(0, 147).trimEnd() + '…'
  const tone: Tone = /\b(fail|fails|failed|failing|bugs?|broken|regression|blocker|not pass)/i.test(text) ? 'warn' : /\b(pass|passes|passed|clean|all good|no issues)\b/i.test(text) ? 'ok' : ''
  return { text: `${a.alias}: ${text.charAt(0).toLowerCase() + text.slice(1)}`, tone }
}

export function heroCopy(d: Status): HeroCopy {
  const now = epoch(d.now)
  const { done, total } = d.run
  const working = d.agents.filter(a => statusOf(a) === 'working')
  const quiet = d.agents.filter(a => statusOf(a) === 'quiet').sort((a, b) => b.idle_s - a.idle_s)
  const running = d.agents.filter(a => a.status === 'running')
  const erroring = running.filter(a => a.err_ts.length && now - a.err_ts[a.err_ts.length - 1] <= ERR_RECENT_S)
  const retry = running.filter(a => a.attempt > 1).sort((a, b) => b.attempt - a.attempt)
  const stoppedAgents = d.agents.filter(a => a.status === 'stopped')
  const queued = d.agents.filter(a => a.status === 'queued')
  const cur = d.phases.find(p => p.running > 0) ?? d.phases.find(p => p.done < p.total) ?? d.phases[d.phases.length - 1]
  const ranS = (epoch(d.run.ended ?? d.now) - epoch(d.run.started ?? d.now))
  const doneP: Pill = { text: `${done}/${total} done`, tone: '' }
  const workingP: Pill = { text: `${working.length} working`, tone: working.length ? 'live' : '' }

  if (d.run.state === 'complete') {
    const outcome = outcomeOf(d)
    const flagged = outcome?.tone === 'warn'
    const finalAgent = flagged ? outcome!.text.split(':')[0] : ''
    const headline = stoppedAgents.length ? `*Done* in ${durShort(ranS)}, but ${plural(stoppedAgents.length, 'agent')} stopped.`
      : flagged ? `*Done* in ${durShort(ranS)}. ${finalAgent} flagged issues.`
        : `*Done.* ${plural(total, 'agent')} in ${durShort(ranS)}.`
    const problem: Pill = stoppedAgents.length ? { text: `${stoppedAgents.length} stopped`, tone: 'warn' } : flagged ? { text: 'issues flagged', tone: 'warn' } : { text: 'clean', tone: 'ok' }
    return { headline, pills: [doneP, problem], phase: plural(d.phases.length, 'phase'), clock: 'ran', outcome }
  }

  if (d.run.state === 'stopped') {
    const ago = Math.max(0, d.run.idle_s)
    const pills: Pill[] = [{ text: `${done}/${total} handed in`, tone: '' }]
    if (stoppedAgents.length) pills.push({ text: `${stoppedAgents.length} stopped`, tone: 'warn' })
    pills.push({ text: `stopped ${durShort(ago)} ago`, tone: '' })
    return { headline: `*Stopped* ${durShort(ago)} ago. ${done} of ${total} handed in.`, pills, phase: cur ? `in ${cur.title}` : 'no phase', clock: 'stopped', outcome: null }
  }

  const phase = cur ? `${cur.title} phase` : 'no phase'
  // first match wins; the matched problem leads the pills, with a count of any others
  const problems: { headline: string; pill: Pill }[] = []
  if (quiet.length) {
    const q = quiet[0], mins = durShort(q.idle_s)
    problems.push(quiet.length === 1
      ? { headline: `*${q.alias}* has gone quiet for ${mins}.`, pill: { text: `1 quiet ${mins}`, tone: 'warn' } }
      : { headline: `*${quiet.length} agents* quiet, longest ${mins}.`, pill: { text: `${quiet.length} quiet`, tone: 'warn' } })
  }
  if (erroring.length) {
    const e = erroring[0]
    problems.push({ headline: erroring.length === 1 ? `*${e.alias}* is hitting errors in ${e.phase}.` : `*${erroring.length} agents* are hitting errors.`, pill: { text: plural(erroring.reduce((n, a) => n + a.errors, 0), 'error'), tone: 'warn' } })
  }
  if (retry.length) {
    const r = retry[0]
    problems.push({ headline: `*${r.alias}* is on its ${nth(r.attempt)} attempt.`, pill: { text: `attempt ${r.attempt}`, tone: 'warn' } })
  }
  if (problems.length) {
    const [p, ...rest] = problems
    const pill = rest.length ? { ...p.pill, text: `${p.pill.text} +${rest.length}` } : p.pill
    return { headline: p.headline, pills: [pill, doneP, workingP], phase, clock: 'live', outcome: null }
  }

  if (d.agents.length && queued.length === d.agents.length) {
    return { headline: `Starting up. *${plural(queued.length, 'agent')}* queued.`, pills: [{ text: `${queued.length} queued`, tone: '' }, doneP], phase, clock: 'live', outcome: null }
  }
  const phaseP = (c: typeof cur): Pill => ({ text: `${c!.title} ${c!.done}/${c!.total}`, tone: '' })
  if (running.length && cur) {
    return { headline: `*${cur.title}* phase, ${done} of ${total} agents done.`, pills: [workingP, doneP, phaseP(cur)], phase, clock: 'live', outcome: null }
  }
  const next = d.phases.find(p => p.queued > 0)
  if (next) {
    return { headline: `Between phases. *${next.title}* starts next.`, pills: [workingP, doneP, phaseP(next)], phase, clock: 'live', outcome: null }
  }
  return { headline: `${done} of ${total} agents done. Standing *by.*`, pills: [workingP, doneP], phase, clock: 'live', outcome: null }
}

