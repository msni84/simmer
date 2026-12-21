import { memo } from 'react'
import { AnimatePresence, motion } from 'motion/react'

// "*word*" marks an accent segment.
function tokens(text: string) {
  const out: { w: string; hl: boolean }[] = []
  text.split(/(\*[^*]+\*)/).forEach(part => {
    if (!part) return
    const hl = part.startsWith('*')
    const clean = hl ? part.slice(1, -1) : part
    clean.split(/(\s+)/).forEach(w => { if (w) out.push({ w, hl }) })
  })
  return out
}

// memo: the 3 s poll re-renders the hero, which would rebuild every glyph span
export const MorphText = memo(function MorphText({ text, className }: { text: string; className?: string }) {
  let n = 0
  return (
    <AnimatePresence mode="wait" initial>
      <motion.h1 key={text} className={className} aria-label={text.replace(/\*/g, '')} exit={{ opacity: 0, filter: 'blur(8px)', transition: { duration: 0.22 } }}>
        {tokens(text).map((t, i) => t.w.trim() === '' ? <span key={i}> </span> : (
          <span key={i} className={'mw' + (t.hl ? ' hl' : '')} aria-hidden="true">
            {[...t.w].map((c, j) => (
              <motion.span key={j} className="mc" initial={{ opacity: 0, y: '0.28em', filter: 'blur(14px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)', transitionEnd: { filter: 'none' } }}
                transition={{ duration: 0.7, delay: 0.05 + (n++) * 0.022, ease: [0.2, 0.8, 0.2, 1] }}>{c}</motion.span>
            ))}
          </span>
        ))}
      </motion.h1>
    </AnimatePresence>
  )
})
