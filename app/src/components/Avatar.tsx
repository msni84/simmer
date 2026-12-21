import { memo, useId } from 'react'
import { motion } from 'motion/react'
import type { UiStatus } from '../types'

// The server picks every portrait from avatars/cast.json; this covers a server without that file.
const FALLBACK = { img: '/avatars/helper/sunny.webp', tint: '#d97b54' }

interface Props { label: string; status: UiStatus; size?: number; layoutId?: string; phaseColor?: string; ghost?: boolean; img?: string | null; tint?: string | null }

export const Avatar = memo(function Avatar({ status, size = 40, layoutId, phaseColor = '#f78200', ghost, img, tint }: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const src = img || FALLBACK.img, tn = img ? tint : FALLBACK.tint
  if (ghost) return <span className="av av-ghost" style={{ width: size, height: size }} />
  return (
    <motion.span layoutId={layoutId} className={`av av-${status} av-photo` + (size >= 44 ? ' av-lg' : '')} style={{ width: size, height: size, ['--pc' as string]: phaseColor }} transition={{ type: 'spring', stiffness: 380, damping: 36 }}>
      <svg viewBox="-5 -5 74 74" aria-hidden="true" focusable="false">
        <defs>
          <radialGradient id={`g${uid}`} cx="35%" cy="25%" r="90%">
            <stop offset="0" className="d0" /><stop offset=".6" className="d1" /><stop offset="1" className="d2" />
          </radialGradient>
          <clipPath id={`c${uid}`}><circle cx="32" cy="32" r="31" /></clipPath>
        </defs>
        <circle className="av-ring" cx="32" cy="32" r="35" fill="none" strokeWidth="2.2" />
        <circle cx="32" cy="32" r="32" fill={`url(#g${uid})`} />
        <g clipPath={`url(#c${uid})`}>
          {tn && <rect width="64" height="64" fill={tn} opacity=".32" />}
          <image className="av-img" href={src} x="0" y="0" width="64" height="64" preserveAspectRatio="xMidYMid slice" />
          <circle cx="32" cy="32" r="31" fill="none" className="av-edge" strokeWidth="1" />
        </g>
      </svg>
    </motion.span>
  )
})
