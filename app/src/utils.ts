import type { Agent, UiStatus } from './types'
import { quietS } from './settings'

export const phaseColor = (i: number) => `var(--ph${((i % 6) + 6) % 6})`

export function statusOf(a: Agent): UiStatus {
  if (a.status === 'running') return a.idle_s > quietS() ? 'quiet' : 'working'
  return a.status === 'done' || a.status === 'retried' || a.status === 'stopped' ? a.status : 'queued'
}
export const STATUS_TEXT: Record<UiStatus, string> = { working: 'Working', quiet: 'Quiet', done: 'Done', queued: 'Queued', retried: 'Retried', stopped: 'Stopped' }

export function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`
  if (m) return `${m}m ${String(x).padStart(2, '0')}s`
  return `${x}s`
}
export const fmtAgo = (sec: number) => (sec < 5 ? 'just now' : `${fmtDur(sec)} ago`)
export function clock(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = new Date(iso)
  return isNaN(+d) ? '-' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
export function freshSaid(a: Agent): string | null {
  // a remark stays while the agent is still acting on it: working, and at most four tool calls since
  return a.status === 'running' && a.said && (a.said_calls ?? 0) <= 4 ? a.said : null
}

export function nowText(a: Agent): string {
  if (a.status === 'queued') return 'Waiting for its turn'
  if (a.status === 'done') return a.now ? `Last: ${a.now}` : 'Finished'
  if (a.status === 'retried') return 'Replaced by a later attempt'
  if (a.status === 'stopped') return a.now ? `Stopped while ${lower1(a.now)}` : 'Stopped before handing in'
  return a.now || 'Getting started'
}
export const lower1 = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** Structural sharing: reuse previous references for anything that did not change. */
export function share<T>(prev: T, next: T): T {
  if (prev === next) return prev
  if (Array.isArray(prev) && Array.isArray(next)) {
    const out = next.map((n, i) => (i < prev.length ? share(prev[i], n) : n))
    return (out.length === prev.length && out.every((v, i) => v === prev[i]) ? prev : out) as T
  }
  if (prev && next && typeof prev === 'object' && typeof next === 'object' && !Array.isArray(prev) && !Array.isArray(next)) {
    const p = prev as Record<string, unknown>, n = next as Record<string, unknown>
    const keys = Object.keys(n)
    const out: Record<string, unknown> = {}
    let same = keys.length === Object.keys(p).length
    for (const k of keys) { out[k] = share(p[k], n[k]); if (out[k] !== p[k]) same = false }
    return (same ? prev : out) as T
  }
  return next
}

export const initials = (alias: string) => alias.replace(/^(Inspector|Captain|Madame)\s+/, '').slice(0, 2)

const PAST: [RegExp, string][] = [
  [/^Looking at the page in the browser/, 'Checked the page in the browser'],
  [/^Clicking around in the browser/, 'Clicked around in the browser'],
  [/^Running a shell command/, 'Ran a shell command'],
  ...([['Adding', 'Added'], ['Applying', 'Applied'], ['Building', 'Built'], ['Calling', 'Called'], ['Capturing', 'Captured'], ['Checking', 'Checked'], ['Cloning', 'Cloned'], ['Committing', 'Committed'], ['Comparing', 'Compared'], ['Confirming', 'Confirmed'], ['Connecting', 'Connected'], ['Converting', 'Converted'], ['Copying', 'Copied'], ['Counting', 'Counted'], ['Creating', 'Created'], ['Debugging', 'Debugged'], ['Deleting', 'Deleted'], ['Downloading', 'Downloaded'], ['Drafting', 'Drafted'], ['Exporting', 'Exported'], ['Extracting', 'Extracted'], ['Fetching', 'Fetched'], ['Filtering', 'Filtered'], ['Finding', 'Found'], ['Fixing', 'Fixed'], ['Generating', 'Generated'], ['Getting', 'Got'], ['Grouping', 'Grouped'], ['Implementing', 'Implemented'], ['Importing', 'Imported'], ['Inspecting', 'Inspected'], ['Installing', 'Installed'], ['Linting', 'Linted'], ['Listing', 'Listed'], ['Loading', 'Loaded'], ['Looking', 'Looked'], ['Making', 'Made'], ['Managing', 'Managed'], ['Measuring', 'Measured'], ['Merging', 'Merged'], ['Moving', 'Moved'], ['Opening', 'Opened'], ['Packing', 'Packed'], ['Parsing', 'Parsed'], ['Picking', 'Picked'], ['Processing', 'Processed'], ['Profiling', 'Profiled'], ['Pulling', 'Pulled'], ['Pushing', 'Pushed'], ['Putting', 'Put'], ['Querying', 'Queried'], ['Ranking', 'Ranked'], ['Re-running', 'Re-ran'], ['Reading', 'Read'], ['Rebasing', 'Rebased'], ['Rebuilding', 'Rebuilt'], ['Recording', 'Recorded'], ['Refreshing', 'Refreshed'], ['Reloading', 'Reloaded'], ['Removing', 'Removed'], ['Renaming', 'Renamed'], ['Rendering', 'Rendered'], ['Replacing', 'Replaced'], ['Rerunning', 'Reran'], ['Resetting', 'Reset'], ['Restarting', 'Restarted'], ['Restoring', 'Restored'], ['Rewriting', 'Rewrote'], ['Running', 'Ran'], ['Sampling', 'Sampled'], ['Scanning', 'Scanned'], ['Scoring', 'Scored'], ['Searching', 'Searched'], ['Seeding', 'Seeded'], ['Setting', 'Set'], ['Sorting', 'Sorted'], ['Splitting', 'Split'], ['Staging', 'Staged'], ['Starting', 'Started'], ['Stopping', 'Stopped'], ['Switching', 'Switched'], ['Tagging', 'Tagged'], ['Taking', 'Took'], ['Testing', 'Tested'], ['Tidying', 'Tidied'], ['Tweaking', 'Tweaked'], ['Type-checking', 'Type-checked'], ['Unpacking', 'Unpacked'], ['Updating', 'Updated'], ['Uploading', 'Uploaded'], ['Using', 'Used'], ['Validating', 'Validated'], ['Verifying', 'Verified'], ['Viewing', 'Viewed'], ['Wiring', 'Wired'], ['Writing', 'Wrote']] as [string, string][]).map(([w, p]) => [new RegExp('^' + w + ' '), p + ' '] as [RegExp, string]),
  [/^Reading /, 'Read '], [/^Writing /, 'Wrote '], [/^Editing /, 'Edited '], [/^Searching /, 'Searched '], [/^Querying /, 'Queried '],
  [/^Looking /, 'Looked '], [/^Opening /, 'Opened '], [/^Inspecting /, 'Inspected '], [/^Checking /, 'Checked '], [/^Resizing /, 'Resized '],
  [/^Starting /, 'Started '], [/^Using /, 'Used '], [/^Loading /, 'Loaded '], [/^Handing in /, 'Handed in '], [/^Stopping /, 'Stopped '], [/^Updating /, 'Updated '],
]
export function pastTense(t: string): string {
  for (const [re, to] of PAST) if (re.test(t)) return t.replace(re, to)
  return t
}

/** First sentence of an agent's returned summary, markdown stripped. */
export function firstSentence(md: string | null): string {
  if (!md) return ''
  const plain = md.replace(/^\s*\d+\s*\n+/, '').replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^\s*(#+|[-*]|\d+\.)\s+/gm, '').replace(/\s+/g, ' ').trim()
  const m = plain.match(/^(.+?[.!?])(\s|$)/)
  const s = m ? m[1] : plain
  return s.length > 190 ? s.slice(0, 187).trimEnd() + '…' : s
}

export const epoch = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() / 1000 : 0)
export const minutes = (sec: number) => { const m = Math.max(1, Math.round(sec / 60)); return m >= 90 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} ${m === 1 ? 'minute' : 'minutes'}` }

export function phaseSpan(agents: Agent[], phase: string, nowS: number): { t0: number; t1: number } | null {
  let t0 = Infinity, t1 = 0
  for (const a of agents) {
    if (a.phase !== phase || !a.start) continue
    const s = epoch(a.start), e = a.status === 'running' ? nowS : s + a.elapsed_s
    t0 = Math.min(t0, s); t1 = Math.max(t1, e)
  }
  return t0 === Infinity ? null : { t0, t1 }
}
