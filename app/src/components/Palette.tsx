import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CornerDownLeft, GitBranch, Search, Sparkles } from 'lucide-react'
import type { Agent, RunListItem } from '../types'
import { phaseColor, statusOf, STATUS_TEXT } from '../utils'
import { Avatar } from './Avatar'

interface Item { id: string; kind: 'agent' | 'run' | 'action'; title: string; sub: string; agent?: Agent; phaseIdx?: number; run: () => void }

export function Palette({ open, onClose, agents, runs, phaseIdx, onSelect, onRun, onFollow }: {
  open: boolean; onClose: () => void; agents: Agent[]; runs: RunListItem[]; phaseIdx: Map<string, number>
  onSelect: (id: string) => void; onRun: (id: string | null) => void; onFollow: () => void
}) {
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) { setQ(''); setIdx(0); setTimeout(() => input.current?.focus(), 30) } }, [open])

  const items = useMemo<Item[]>(() => {
    const all: Item[] = [
      { id: 'follow', kind: 'action', title: 'Follow the active agent', sub: 'Clear the selection', run: onFollow },
      { id: 'latest', kind: 'action', title: 'Switch to the latest run', sub: 'Auto-follow new runs', run: () => onRun(null) },
      ...agents.map(a => ({ id: a.id, kind: 'agent' as const, title: a.alias, sub: `${a.role} · ${a.label}`, agent: a, phaseIdx: phaseIdx.get(a.phase) ?? 0, run: () => onSelect(a.id) })),
      ...runs.map(r => ({ id: r.id, kind: 'run' as const, title: r.name, sub: `Run · ${new Date(r.born).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, run: () => onRun(r.id) })),
    ]
    const toks = q.toLowerCase().split(/\s+/).filter(Boolean)
    return all.filter(i => toks.every(t => (i.title + ' ' + i.sub + ' ' + (i.agent?.bio ?? '') + ' ' + (i.agent?.phase ?? '')).toLowerCase().includes(t)))
  }, [q, agents, runs, phaseIdx, onSelect, onRun, onFollow])

  useEffect(() => setIdx(0), [q])
  const pick = (i: Item | undefined) => { if (i) { i.run(); onClose() } }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx(i => Math.min(items.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(i => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); pick(items[idx]) }
    else if (e.key === 'Escape') { e.preventDefault(); onClose() }
  }
  useEffect(() => { document.querySelector('.pal-item.on')?.scrollIntoView({ block: 'nearest' }) }, [idx])

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="pal-back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.div className="pal" role="dialog" aria-modal="true" aria-label="Command palette" initial={{ y: -12, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: -8, scale: 0.98, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 460, damping: 36 }} onMouseDown={e => e.stopPropagation()}>
            <div className="pal-in"><Search size={16} /><input ref={input} value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey} placeholder="Jump to an agent or run…" aria-label="Search agents and runs" /><kbd>esc</kbd></div>
            <ul className="pal-list" role="listbox" data-lenis-prevent>
              {items.map((it, i) => (
                <li key={it.kind + it.id} role="option" aria-selected={i === idx} className={'pal-item' + (i === idx ? ' on' : '')} onMouseMove={() => setIdx(i)} onClick={() => pick(it)}>
                  {it.agent ? <Avatar label={it.agent.label} status={statusOf(it.agent)} size={28} img={it.agent.avatar_url} tint={it.agent.avatar_tint} phaseColor={phaseColor(it.phaseIdx ?? 0)} />
                    : <span className="pal-ico">{it.kind === 'run' ? <GitBranch size={15} /> : <Sparkles size={15} />}</span>}
                  <span className="pal-tx"><b>{it.title}</b><small>{it.sub}</small></span>
                  {it.agent && <span className="pal-st">{STATUS_TEXT[statusOf(it.agent)]}</span>}
                  {i === idx && <CornerDownLeft size={14} className="dim" />}
                </li>
              ))}
              {items.length === 0 && <li className="pal-empty">No matches</li>}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
