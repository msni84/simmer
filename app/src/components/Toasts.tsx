import { AnimatePresence, motion } from 'motion/react'
import { Check, Hourglass } from 'lucide-react'
import type { Agent } from '../types'
import { phaseColor } from '../utils'
import { Avatar } from './Avatar'

export interface ToastItem { id: string; agent: Agent; title: string; sub: string; phaseIdx: number; tone?: 'warn'; run?: string } // run: the toast is about another live run

export function Toasts({ items, onClick, onDismiss }: { items: ToastItem[]; onClick: (id: string, run?: string) => void; onDismiss: (id: string) => void }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence>
        {items.map(t => (
          <motion.div key={t.id} layout className={'toast' + (t.tone ? ' toast-' + t.tone : '')} initial={{ opacity: 0, x: 40, scale: 0.95 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 40, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 400, damping: 32 }}>
            <button className="toast-btn" onClick={() => { onClick(t.agent.id, t.run); onDismiss(t.id) }}>
              <Avatar label={t.agent.label} status={t.tone === 'warn' ? 'quiet' : 'done'} size={36} img={t.agent.avatar_url} tint={t.agent.avatar_tint} phaseColor={phaseColor(t.phaseIdx)} />
              <span className="toast-tx"><b>{t.tone === 'warn' ? <Hourglass size={13} /> : <Check size={13} />} {t.title}</b><small>{t.sub}</small></span>
            </button>
            <motion.span className="toast-bar" initial={{ scaleX: 1 }} animate={{ scaleX: 0 }} transition={{ duration: 7, ease: 'linear' }} onAnimationComplete={() => onDismiss(t.id)} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
