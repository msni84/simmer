import { useSyncExternalStore } from 'react'

/* Dashboard preferences, kept in localStorage and applied as attributes and CSS variables on <html>. */

export interface Settings {
  accent: string
  defaultView: 'deck' | 'fleet'
  density: 'comfortable' | 'compact'
  motion: 'full' | 'reduced'
  toasts: boolean
  celebrate: boolean
  quietMin: number
  browserNotify: boolean
  heroViz: HeroViz
  /** what the cost column, tile and details table show */
  costMode: 'cost' | 'tokens' | 'off'
  /** parts that can be hidden; flat keys so later additions survive a saved older object */
  showActivity: boolean; showTime: boolean; showCalls: boolean; showFilesTile: boolean
  showPulse: boolean; showLog: boolean; showOutputs: boolean
  showSpark: boolean; showTimeline: boolean
  prices: Record<string, { input: number; output: number; cacheRead: number }>
}

export type HeroViz = 'core' | 'radar' | 'pipeline' | 'hive'

export const DEFAULTS: Settings = { accent: '#d97b54', defaultView: 'deck', density: 'comfortable', motion: 'full', toasts: true, celebrate: true, quietMin: 10, browserNotify: false, heroViz: 'core', costMode: 'off', prices: {},
  showActivity: true, showTime: true, showCalls: true, showFilesTile: true, showPulse: true, showLog: true, showOutputs: true, showSpark: true, showTimeline: true }

export const SWATCHES: { name: string; hex: string }[] = [
  { name: 'Simmer', hex: '#d97b54' }, { name: 'Ember', hex: '#b23532' }, { name: 'Saffron', hex: '#e2af6f' }, { name: 'Lime', hex: '#92a869' },
  { name: 'Teal', hex: '#78b0be' }, { name: 'Sky', hex: '#6e90d9' }, { name: 'Violet', hex: '#a184bc' }, { name: 'Rose', hex: '#d47b9e' },
  /* from Polymet's "10 palettes" post (Dec 2026); its Ember, Clay, Saffron and Abyss were too close to the presets above */
  { name: 'Tide', hex: '#1f5bd8' }, { name: 'Moss', hex: '#a3e35f' }, { name: 'Fern', hex: '#0b7a52' }, { name: 'Dusk', hex: '#9277ff' },
  { name: 'Cherry', hex: '#ff3355' }, { name: 'Bloom', hex: '#d92a75' },
]
/** Old preset hexes, so a saved choice moves to its film-palette replacement. */
const OLD_SWATCHES: Record<string, string> = { '#fb6001': '#d97b54', '#e5383b': '#b23532', '#e8a317': '#e2af6f', '#5cb85c': '#92a869',
  '#14b8a6': '#78b0be', '#3b82f6': '#6e90d9', '#8b5cf6': '#a184bc', '#ec4899': '#d47b9e' }

const KEY = 'simmer-settings'
const listeners = new Set<() => void>()
let current: Settings = load()

function load(): Settings {
  try { const s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; s.accent = OLD_SWATCHES[s.accent?.toLowerCase()] ?? s.accent; if (s.defaultView === 'report') s.defaultView = 'deck'; return s } catch { return { ...DEFAULTS } }
}

/** Hue of a hex colour in degrees (0 for greys). */
function hue(hex: string): number {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  if (!d) return 0
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (h * 60 + 360) % 360
}

/** OKLCH hue of a hex colour, the space the phase colours are derived in. */
function okHue(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  const f = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  const r = f(n >> 16), g = f((n >> 8) & 255), b = f(n & 255)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q
  return (Math.atan2(B, A) * 180 / Math.PI + 360) % 360
}
const hueGap = (a: number, b: number) => { const x = Math.abs(a - b) % 360; return Math.min(x, 360 - x) }
/** The hue for quiet and other attention states: a companion to the accent, at least 45° from it, clear of the
 *  error red (~25°) and of green, which reads as success. */
export function quietHue(accent: string): number {
  const a = okHue(accent)
  for (const o of [50, -50, 90, -90, 130, -130, 180]) {
    const h = (a + o + 360) % 360
    if (hueGap(h, a) >= 45 && hueGap(h, 25) >= 45 && !(h > 115 && h < 165)) return Math.round(h)
  }
  return 85
}

export function apply(s: Settings = current) {
  const de = document.documentElement
  de.style.setProperty('--accent', s.accent)
  de.style.setProperty('--q-h', String(quietHue(s.accent)))
  // the WebGL core is drawn in Simmer orange; turn its hue towards the chosen accent.
  // 'none' at 0: browsers keep hue-rotate(0deg) as a real filter pass over the live canvas
  const rot = Math.round(hue(s.accent) - hue(DEFAULTS.accent))
  de.style.setProperty('--accent-filter', rot ? `hue-rotate(${rot}deg)` : 'none')
  de.dataset.density = s.density
  de.dataset.motion = s.motion
}

export function getSettings() { return current }

export function setSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch }
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* private mode */ }
  apply()
  listeners.forEach(l => l())
}

export function resetSettings() { setSettings({ ...DEFAULTS }) }

export function useSettings(): Settings {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn) }, () => current)
}

/** Seconds without activity before a running agent counts as quiet. */
export const quietS = () => current.quietMin * 60

apply()
