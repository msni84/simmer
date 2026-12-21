// Mutable state shared by the hero layers (read every frame, so it lives outside React).
export const stage = {
  energy: 0.2, // target 0..1
  pulse: 0, // transient kick when a spark lands
  p: 0, // scroll progress 0..1
  cx: 0, cy: 0, // current core centre on screen (px)
  coreD: 360, // core diameter at p = 0 (px)
  fps: 0,
}

export const prefersReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

let scroller: { scrollTo: (el: HTMLElement | number, o?: { offset?: number; duration?: number }) => void; stop?: () => void; start?: () => void } | null = null
export const setScroller = (s: typeof scroller) => { scroller = s }
export function scrollToEl(el: Element | null, offset = -76) {
  if (!el) return
  if (scroller) scroller.scrollTo(el as HTMLElement, { offset })
  else window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY + offset, behavior: prefersReduced() ? 'auto' : 'smooth' })
}
// Lenis scrolls inside its own rAF: listeners run from its scroll event see the new offset in that same frame
const smoothSubs = new Set<() => void>()
export const onSmoothScroll = (fn: () => void) => { smoothSubs.add(fn); return () => { smoothSubs.delete(fn) } }
export const emitSmoothScroll = () => smoothSubs.forEach(fn => fn())
export const smoothScrolling = () => scroller !== null
export function scrollToTop() { if (scroller) scroller.scrollTo(0); else window.scrollTo({ top: 0 }) }

export const lockScroll = (on: boolean) => { document.documentElement.classList.toggle('sheet-open', on); if (on) scroller?.stop?.(); else scroller?.start?.() }
