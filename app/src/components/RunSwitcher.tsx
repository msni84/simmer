import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronsUpDown, Search } from 'lucide-react'
import type { RunListItem } from '../types'

const LIVE_MS = 120000
const OLDER_SHOWN = 15 // older runs listed before "Show more"; search always covers every run

type Row = { kind: 'latest' } | { kind: 'run'; run: RunListItem; live: boolean }

function groupOf(r: RunListItem, now: number, live: boolean) {
  if (live) return 'Live now'
  const day = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }
  const days = Math.round((day(now) - day(new Date(r.mtime).getTime())) / 86400000) // by last activity, the order the list is sorted in
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return 'This week'
  return 'Older'
}

export function RunSwitcher({ runs, currentId, pinned, onPick }: { runs: RunListItem[]; currentId: string; pinned: boolean; onPick: (id: string | null) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [more, setMore] = useState(false)
  const [hi, setHi] = useState(0)
  const [shift, setShift] = useState(0) // keeps the menu inside the screen on phones
  const ref = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) { setQ(''); setMore(false); return }
    requestAnimationFrame(() => input.current?.focus())
    const box = ref.current?.getBoundingClientRect()
    if (box) { const vw = document.documentElement.clientWidth; setShift(Math.min(0, vw - 12 - box.left - Math.min(380, vw - 24))) }
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [open])

  // names repeat when the same workflow runs again: tell those apart by a short id
  const dupes = useMemo(() => {
    const n = new Map<string, number>()
    runs.forEach(r => n.set(r.name, (n.get(r.name) ?? 0) + 1))
    return n
  }, [runs])

  const { groups, rows, hidden } = useMemo(() => {
    const now = Date.now(), needle = q.trim().toLowerCase()
    const match = (r: RunListItem) => !needle || [r.name, r.id, r.project ?? ''].some(s => s.toLowerCase().includes(needle))
    const out = new Map<string, Row[]>()
    let older = 0, hidden = 0
    for (const r of runs) {
      if (!match(r)) continue
      const live = now - new Date(r.mtime).getTime() < LIVE_MS
      const g = groupOf(r, now, live)
      if (g === 'Older' && !needle && !more && ++older > OLDER_SHOWN) { hidden++; continue }
      if (!out.has(g)) out.set(g, [])
      out.get(g)!.push({ kind: 'run', run: r, live })
    }
    const order = ['Live now', 'Today', 'Yesterday', 'This week', 'Older']
    const groups: [string, Row[]][] = needle ? [] : [['', [{ kind: 'latest' }]]]
    order.forEach(g => out.has(g) && groups.push([g, out.get(g)!]))
    return { groups, rows: groups.flatMap(([, rs]) => rs), hidden }
  }, [runs, q, more])

  useEffect(() => { setHi(0) }, [q])
  useEffect(() => { list.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }) }, [hi])

  const pick = (row: Row) => { onPick(row.kind === 'latest' ? null : row.run.id); setOpen(false) }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter' && rows[hi]) { e.preventDefault(); pick(rows[hi]) }
  }

  const cur = runs.find(r => r.id === currentId)
  const when = (r: RunListItem) => new Date(r.born).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  let i = -1
  return (
    <div className="runsw" ref={ref}>
      <button className="runsw-btn" onClick={() => setOpen(o => !o)} aria-haspopup="listbox" aria-expanded={open}>
        <span className="runsw-name">{cur?.name ?? currentId}</span>
        <span className="runsw-tag">{pinned ? 'pinned' : 'auto'}</span>
        <ChevronsUpDown size={14} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="runsw-menu" style={{ left: shift }} initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}>
            <div className="runsw-search">
              <Search size={14} />
              <input ref={input} value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey} placeholder={`Search ${runs.length} runs`} aria-label="Search runs" aria-controls="runsw-list" />
            </div>
            <div className="runsw-list" id="runsw-list" role="listbox" ref={list} data-lenis-prevent>
              {groups.map(([g, rs]) => (
                <div key={g || 'top'}>
                  {g && <div className="runsw-group">{g}<span>{rs.length}</span></div>}
                  {rs.map(row => {
                    i++
                    const n = i
                    if (row.kind === 'latest') return (
                      <div key="latest" data-i={n} role="option" aria-selected={!pinned} className={hi === n ? 'hi' : ''} onMouseEnter={() => setHi(n)} onClick={() => pick(row)}>
                        <b>Latest run</b><small>auto-follow</small>
                      </div>
                    )
                    const r = row.run
                    return (
                      <div key={r.id} data-i={n} role="option" aria-selected={pinned && r.id === currentId} className={hi === n ? 'hi' : ''} onMouseEnter={() => setHi(n)} onClick={() => pick(row)}>
                        <b>{r.name}{(dupes.get(r.name) ?? 0) > 1 && <code> {r.id.slice(3, 9)}</code>}</b>
                        <small>{when(r)}{r.project && <> · {r.project}</>}{row.live && <em> live</em>}</small>
                      </div>
                    )
                  })}
                </div>
              ))}
              {!rows.length && <p className="runsw-empty">No runs match “{q}”.</p>}
              {hidden > 0 && <button className="runsw-more" onClick={() => setMore(true)}>Show {hidden} older {hidden === 1 ? 'run' : 'runs'}</button>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
