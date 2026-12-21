import { AnimatePresence, motion } from 'motion/react'
import type { UiStatus } from '../types'
import { STATUS_TEXT } from '../utils'

export function Pill({ status }: { status: UiStatus }) {
  return (
    <span className={`pill pill-${status}`}>
      <i />
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={status} initial={{ y: 8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -8, opacity: 0 }} transition={{ duration: 0.22 }}>
          {STATUS_TEXT[status]}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}
