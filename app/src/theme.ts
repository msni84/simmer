import { useCallback, useEffect, useState } from 'react'

export type ThemeMode = 'system' | 'light' | 'dark'
const KEY = 'simmer-theme'
const read = (): ThemeMode => { try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system' } catch { return 'system' } }

export function useTheme() {
  const [mode, setMode] = useState<ThemeMode>(read)
  const [sysDark, setSysDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)'), fn = () => setSysDark(mq.matches)
    mq.addEventListener('change', fn); return () => mq.removeEventListener('change', fn)
  }, [])
  const resolved: 'light' | 'dark' = mode === 'system' ? (sysDark ? 'dark' : 'light') : mode
  useEffect(() => { document.documentElement.dataset.theme = resolved; document.documentElement.style.colorScheme = resolved }, [resolved])
  const cycle = useCallback(() => setMode(m => {
    const n: ThemeMode = m === 'system' ? 'light' : m === 'light' ? 'dark' : 'system'
    try { if (n === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, n) } catch { /* ignore */ }
    return n
  }), [])
  const set = useCallback((n: ThemeMode) => {
    try { if (n === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, n) } catch { /* ignore */ }
    setMode(n)
  }, [])
  return { mode, resolved, cycle, set }
}
