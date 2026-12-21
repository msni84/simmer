export function Logo({ live = false, height = 30 }: { live?: boolean; height?: number }) {
  return (
    <svg className={'logo' + (live ? ' logo-live' : '')} viewBox="0 0 244 80" height={height} role="img" aria-label="simmer">
      <title>simmer</title>
      <text x="6" y="60" fontFamily="'Avenir Next','Futura','Century Gothic','Averta CY',Inter,sans-serif" fontWeight="700" fontSize="58"
        letterSpacing="-1.5" textLength="204" lengthAdjust="spacingAndGlyphs" fill="currentColor">simmer</text>
      <circle className="logo-ring" cx="226" cy="22" r="8" fill="none" stroke="var(--accent)" strokeWidth="4.6" />
    </svg>
  )
}
