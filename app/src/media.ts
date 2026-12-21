import { useEffect, useState } from 'react'

export function useMedia(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const mq = window.matchMedia(q), fn = () => setM(mq.matches)
    fn()
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [q])
  return m
}

/** The Bridge stacks into one scrolling column below this. */
export const STACKED = '(max-width: 959px), (max-height: 639px)'
