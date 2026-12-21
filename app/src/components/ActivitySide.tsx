import { FileText } from 'lucide-react'
import type { Agent, LogEvent } from '../types'
import { clock, firstSentence, phaseColor, statusOf } from '../utils'
import { Avatar } from './Avatar'

// a JSON hand-in becomes a short line: a summary-like field if there is one, else a count of each list in it
const human = (k: string) => k.replace(/[_-]+/g, ' ').trim()
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1)

// a readable line from a JSON hand-in: a summary field if there is one, else the first point of a list of notes,
// else the headline numbers ("34 checked · 3 corrected · not all verified")
function jsonLine(v: Record<string, unknown>): string | null {
  for (const k of ['summary', 'verdict', 'conclusion', 'message', 'result']) if (typeof v[k] === 'string' && (v[k] as string).trim()) return firstSentence(v[k] as string)
  for (const [k, x] of Object.entries(v)) {
    if (Array.isArray(x) && x.length && typeof x[0] === 'string' && x[0].length > 20) {
      const more = x.length - 1
      return `${firstSentence(x[0])}${more > 0 ? ` (+${more} more ${human(k)})` : ''}`
    }
  }
  const bits: string[] = []
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'number') bits.push(`${Number.isInteger(x) ? x : +x.toFixed(3)} ${human(k)}`)
    else if (typeof x === 'boolean') bits.push(x ? human(k) : `not ${human(k)}`)
    else if (typeof x === 'string' && x.length <= 40 && !/[\n{]/.test(x)) bits.push(`${human(k)}: ${x}`)
    else if (Array.isArray(x)) bits.push(`${x.length} ${human(k)}`)
    if (bits.length === 3) break
  }
  return bits.length ? cap(bits.join(' · ')) : null
}

export function handLine(raw: string | null): string {
  const t = (raw ?? '').trim()
  if (!t.startsWith('{') && !t.startsWith('[')) return firstSentence(t.split('\n').filter(l => !/^\s*(#|\||:?-{3})/.test(l)).join('\n')) || 'Handed in.' // headings and table rows say less than the first sentence of prose
  try {
    const v = JSON.parse(t)
    if (Array.isArray(v)) return typeof v[0] === 'string' ? `${firstSentence(v[0])}${v.length > 1 ? ` (+${v.length - 1} more)` : ''}` : `${v.length} ${v.length === 1 ? 'item' : 'items'}`
    const line = v && typeof v === 'object' ? jsonLine(v) : null
    if (line) return line
  } catch {
    // the server caps results at 6,000 characters, so long JSON arrives cut off: read what we can straight from the text
    const un = (x: string) => x.replace(/\\n/g, ' ').replace(/\\"/g, '"')
    const key = t.match(/^\{\s*"([\w-]+)"\s*:/)?.[1]
    const first = t.match(/"(?:summary|verdict|reason|problem|message|conclusion)"\s*:\s*"((?:[^"\\]|\\.){8,})"/)?.[1]
    const numsFirst = /^\{\s*"[\w-]+"\s*:\s*(-?\d|true|false)/.test(t) // a result that opens with figures leads with them
    if (first && !numsFirst) return `${key ? cap(human(key)) + ': ' : ''}${firstSentence(un(first))}`
    const listed = t.match(/^\{\s*"[\w-]+"\s*:\s*\[\s*"((?:[^"\\]|\\.){20,})"/)?.[1]
    if (listed) return firstSentence(un(listed))
    const nums = [...t.matchAll(/"([\w-]+)"\s*:\s*(-?\d+(?:\.\d+)?|true|false)\b/g)].slice(0, 3)
      .map(([, k, x]) => x === 'true' ? human(k) : x === 'false' ? `not ${human(k)}` : `${x} ${human(k)}`)
    if (nums.length) return cap(nums.join(' · '))
  }
  return 'Returned structured data.'
}

// sits beside the activity feed on wide screens: what each agent handed back, and the files the run wrote
export function ActivitySide({ agents, events, phaseIdx, onOpen }: { agents: Agent[]; events: LogEvent[]; phaseIdx: Map<string, number>; onOpen: (id: string) => void }) {
  const doneAt = new Map<string, string>()
  for (const e of events) if (e.kind === 'done' && !doneAt.has(e.agent)) doneAt.set(e.agent, e.ts) // events arrive newest first
  const handed = agents.filter(a => a.result && doneAt.has(a.id)).sort((x, y) => (doneAt.get(y.id)! > doneAt.get(x.id)! ? 1 : -1))
  const files = agents.flatMap(a => a.files.map(f => ({ ...f, a }))).sort((x, y) => ((y.ts ?? '') > (x.ts ?? '') ? 1 : -1))
  return (
    <aside className="act-side">
      <section>
        <header className="act-sh"><b>Handed in</b><span className="mono">{handed.length} of {agents.length}</span></header>
        <ul className="act-hand">
          {handed.slice(0, 6).map(a => (
            <li key={a.id}><button onClick={() => onOpen(a.id)}>
              <Avatar label={a.label} status={statusOf(a)} size={30} img={a.avatar_url} tint={a.avatar_tint} phaseColor={phaseColor(phaseIdx.get(a.phase) ?? 0)} />
              <span className="act-hand-t"><b>{a.alias}<time className="mono">{clock(doneAt.get(a.id)).slice(0, 5)}</time></b><small>{handLine(a.result)}</small></span>
            </button></li>
          ))}
          {handed.length === 0 && <li className="empty">Nothing handed in yet.</li>}
        </ul>
      </section>
      <section>
        <header className="act-sh"><b>Files written</b><span className="mono">{files.length}</span></header>
        <ul className="dk-files act-files">
          {files.slice(0, 6).map(f => (
            <li key={f.a.id + f.path}>
              {f.url
                ? <a href={f.url} target="_blank" rel="noopener noreferrer" title={f.path}><FileText size={13} /><span className="mono">{f.name}</span><small>{f.a.alias}{f.ts ? ` · ${clock(f.ts).slice(0, 5)}` : ''}</small></a>
                : <button onClick={() => onOpen(f.a.id)} title={`${f.path} (no longer on disk)`}><FileText size={13} /><span className="mono">{f.name}</span><small>{f.a.alias} · missing</small></button>}
            </li>
          ))}
          {files.length === 0 && <li className="empty">Nothing written yet.</li>}
        </ul>
      </section>
    </aside>
  )
}
