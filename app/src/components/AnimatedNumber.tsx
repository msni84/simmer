import { useEffect } from 'react'
import { animate, motion, useMotionValue, useTransform } from 'motion/react'

export function AnimatedNumber({ value, format = (n: number) => n.toLocaleString(), duration = 0.9 }: { value: number; format?: (n: number) => string; duration?: number }) {
  const mv = useMotionValue(value)
  const text = useTransform(mv, v => format(Math.round(v)))
  useEffect(() => {
    const c = animate(mv, value, { duration, ease: [0.2, 0.8, 0.2, 1] })
    return () => c.stop()
  }, [value, duration, mv])
  return <motion.span className="num">{text}</motion.span>
}
