import { AnimatePresence, motion } from 'motion/react'
import { ArrowRight, X } from 'lucide-react'
import type { Agent } from '../types'
import { freshSaid, nowText, phaseColor, statusOf } from '../utils'
import { Avatar } from './Avatar'
import { Pill } from './Pill'

export function Peek({ agent, phaseIdx, onClose, onOpen }: { agent: Agent | null; phaseIdx: number; onClose: () => void; onOpen: () => void }) {
  return (
    <AnimatePresence>
      {agent && (
        <motion.aside key={agent.id} className="peek" role="dialog" aria-label={`${agent.alias} summary`} initial={{ opacity: 0, x: 24, scale: 0.97 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 16 }} transition={{ type: 'spring', stiffness: 380, damping: 32 }}>
          <button className="icon-btn" onClick={onClose} aria-label="Close summary"><X size={15} /></button>
          <div className="peek-h"><Avatar label={agent.label} status={statusOf(agent)} size={64} img={agent.avatar_url} tint={agent.avatar_tint} phaseColor={phaseColor(phaseIdx)} />
            <div><h3>{agent.alias}</h3><span className="dim">{agent.role}</span><div><Pill status={statusOf(agent)} /></div></div></div>
          <p className="peek-bio">{agent.bio}</p>
          <p className="peek-now"><span className="lbl">Now</span>{nowText(agent)}</p>
          {freshSaid(agent) && <p className="quote">“{freshSaid(agent)}”</p>}
          <button className="peek-open" onClick={onOpen}>Open detail <ArrowRight size={14} /></button>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
