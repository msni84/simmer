import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo } from 'react'
import { fmtDur } from '../utils'
import { stage } from '../stage'

export interface Done { name: string; total: number; seconds: number }

export function Celebrate({ done, onClose }: { done: Done | null; onClose: () => void }) {
  useEffect(() => {
    if (!done) return
    const t = window.setTimeout(onClose, 9000)
    return () => window.clearTimeout(t)
  }, [done, onClose])
  const origin = useMemo(() => ({ x: stage.cx || window.innerWidth / 2, y: stage.cy || window.innerHeight * 0.4 }), [done]) // eslint-disable-line react-hooks/exhaustive-deps
  const bits = useMemo(() => Array.from({ length: 64 }, (_, i) => {
    const a = Math.random() * Math.PI * 2, v = 160 + Math.random() * 520
    return { i, x: Math.cos(a) * v, up: Math.sin(a) * v * 0.8, size: 6 + Math.random() * 10, d: Math.random() * 0.25, fall: 160 + Math.random() * 280, o: 0.55 + Math.random() * 0.45 }
  }), [done]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AnimatePresence>
      {done && (
        <motion.div className="celebrate" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }} onClick={onClose}>
          <motion.div className="flash" style={{ left: origin.x, top: origin.y }} initial={{ opacity: 0.9, scale: 0.2 }} animate={{ opacity: 0, scale: 6 }} transition={{ duration: 1.6, ease: 'easeOut' }} />
          {[0, 1, 2].map(i => (
            <motion.span key={i} className="shock" style={{ left: origin.x, top: origin.y }} initial={{ scale: 0.05, opacity: 0.9 }} animate={{ scale: 34, opacity: 0 }} transition={{ duration: 2.4, delay: i * 0.28, ease: [0.15, 0.7, 0.2, 1] }} />
          ))}
          {bits.map(b => (
            <motion.span key={b.i} className="deg" style={{ left: origin.x, top: origin.y, width: b.size, height: b.size, borderWidth: Math.max(1.5, b.size / 4) }}
              initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }}
              animate={{ x: [0, b.x * 0.6, b.x], y: [0, -b.up, -b.up + b.fall], opacity: [0, b.o, b.o, 0], scale: [0.4, 1, 1, 0.8], rotate: [0, 90, 220] }}
              transition={{ duration: 2.8, delay: b.d, times: [0, 0.35, 1], ease: 'easeOut' }} />
          ))}
          <motion.div className="celebrate-card" initial={{ y: 30, opacity: 0, scale: 0.94 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 20, opacity: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 26, delay: 0.5 }}>
            <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
              <motion.circle cx="20" cy="20" r="15" fill="none" stroke="var(--accent)" strokeWidth="4" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.8, delay: 0.7 }} />
              <motion.path d="M13 20.5l5 5 9-10" fill="none" stroke="#f4f6ff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4, delay: 1.3 }} />
            </svg>
            <div><b>Run complete</b><span>{done.name} · {done.total} agents · {fmtDur(done.seconds)}</span></div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
