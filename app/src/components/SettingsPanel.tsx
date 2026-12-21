import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { Bell, Check, Monitor, Moon, RotateCcw, Sun, X } from 'lucide-react'
import { askPermission, notifyState, type NotifyState } from '../notify'
import { DEFAULTS, SWATCHES, resetSettings, setSettings, useSettings, type HeroViz, type Settings } from '../settings'
import type { ThemeMode } from '../theme'
import { lockScroll } from '../stage'
import { DEFAULT_PRICES, modelName, prices, type Price } from '../cost'

const VIZ: { v: HeroViz; label: string; sub: string; art: React.ReactNode }[] = [
  { v: 'core', label: 'Core', sub: 'Agents orbit a live 3D core', art: <><circle cx="32" cy="20" r="9" className="a-fill" /><ellipse cx="32" cy="20" rx="24" ry="8" className="a-line" /><circle cx="10" cy="22" r="3" className="a-dot" /><circle cx="50" cy="15" r="3" className="a-dot" /></> },
  { v: 'radar', label: 'Radar', sub: 'Phases as rings, a sweep pings workers', art: <><circle cx="32" cy="20" r="17" className="a-line" /><circle cx="32" cy="20" r="11" className="a-line" /><circle cx="32" cy="20" r="5" className="a-line" /><path d="M32 20 L46 10 A17 17 0 0 1 49 20 Z" className="a-fill" /><circle cx="42" cy="13" r="2.6" className="a-dot" /><circle cx="22" cy="26" r="2.6" className="a-dim" /></> },
  { v: 'pipeline', label: 'Pipeline', sub: 'Phases left to right, work flowing on', art: <><path d="M14 20 C20 12, 24 28, 30 20 M34 20 C40 12, 44 28, 50 20" className="a-line" /><circle cx="10" cy="14" r="3" className="a-dim" /><circle cx="10" cy="24" r="3" className="a-dim" /><circle cx="32" cy="14" r="3" className="a-dot" /><circle cx="32" cy="24" r="3" className="a-dot" /><circle cx="54" cy="20" r="3" className="a-dim" /></> },
  { v: 'hive', label: 'Hive', sub: 'A cell per agent, lit by recent calls', art: <>{[[12, 10, .9], [24, 10, .4], [36, 10, .15], [48, 10, .6], [18, 21, .25], [30, 21, 1], [42, 21, .3], [24, 32, .1], [36, 32, .5]].map(([x, y, o], k) => <path key={k} d={`M${x} ${y - 6}l5.2 3v6l-5.2 3l-5.2-3v-6z`} className="a-hex" style={{ fillOpacity: o as number }} />)}</> },
]

function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; label: string; icon?: React.ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="st-seg sw" role="radiogroup" aria-label={label} style={{ ['--n' as string]: options.length, ['--i' as string]: Math.max(0, options.findIndex(o => o.v === value)) }}>
      {options.map(o => (
        <button key={String(o.v)} role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)}>{o.icon}{o.label}</button>
      ))}
    </div>
  )
}

type Flag = 'showActivity' | 'showTime' | 'showCalls' | 'showPulse' | 'showLog' | 'showOutputs' | 'showSpark' | 'showTimeline'
/** A row of on/off chips: several small switches that belong together. */
function Chips({ label, items }: { label: string; items: { k: Flag; label: string }[] }) {
  const s = useSettings()
  return (
    <div className="st-chips" role="group" aria-label={label}>
      {items.map(it => <button key={it.k} role="checkbox" aria-checked={s[it.k]} className={s[it.k] ? 'on' : ''} onClick={() => setSettings({ [it.k]: !s[it.k] })}><i aria-hidden="true" />{it.label}</button>)}
    </div>
  )
}

function Toggle({ on, onChange, label, sub }: { on: boolean; onChange: (v: boolean) => void; label: string; sub: string }) {
  return (
    <button className="st-toggle" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span className="st-tx"><b>{label}</b><small>{sub}</small></span>
      <span className="st-sw"><i /></span>
    </button>
  )
}

function Row({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="st-row">
      <div className="st-tx"><b>{title}</b>{sub && <small>{sub}</small>}</div>
      {children}
    </section>
  )
}

export function SettingsPanel({ open, onClose, theme, onTheme }: { open: boolean; onClose: () => void; theme: ThemeMode; onTheme: (m: ThemeMode) => void }) {
  const s = useSettings()
  const closeRef = useRef<HTMLButtonElement>(null)
  const set = (p: Partial<Settings>) => setSettings(p)
  useEffect(() => {
    if (!open) return
    lockScroll(true)
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', k, true)
    setTimeout(() => closeRef.current?.focus(), 60)
    return () => { window.removeEventListener('keydown', k, true); lockScroll(false) }
  }, [open, onClose])
  const [perm, setPerm] = useState<NotifyState>(notifyState)
  useEffect(() => { if (open) setPerm(notifyState()) }, [open])
  const toggleNotify = async (v: boolean) => {
    if (!v) { set({ browserNotify: false }); return }
    const p = perm === 'granted' ? perm : await askPermission()
    setPerm(p); set({ browserNotify: p === 'granted' })
  }
  const test = () => { try { new Notification('Simmer test', { body: 'Notifications are working. You get these while the tab is in the background.', icon: '/favicon.svg' }) } catch { /* ignore */ } }
  const blocked = perm === 'insecure' || perm === 'unsupported' || perm === 'denied'
  const notifyNote = perm === 'insecure' ? `Browsers only allow notifications on secure addresses. Open Simmer at http://localhost:${location.port || '8771'}, or in Chrome add ${location.origin} under chrome://flags → “Insecure origins treated as secure”.`
    : perm === 'unsupported' ? 'This browser does not support notifications.'
      : perm === 'denied' ? 'Blocked for this site. Allow notifications in the browser’s site settings, then try again.'
        : 'A system notification when an agent finishes or goes quiet, or the run completes, while this tab is in the background.'
  const custom = !SWATCHES.some(w => w.hex.toLowerCase() === s.accent.toLowerCase())
  const changed = JSON.stringify(s) !== JSON.stringify(DEFAULTS) || theme !== 'system'

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div key="bd" className="st-bd" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.aside key="st" className="st" role="dialog" aria-modal="true" aria-label="Settings" initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 320, damping: 36 }}>
            <header className="st-h">
              <div><h2>Settings</h2><p>Saved in this browser. Changes show straight away.</p></div>
              <button ref={closeRef} className="sheet-x st-x" onClick={onClose} aria-label="Close settings (Esc)"><X size={18} /></button>
            </header>

            <div className="st-body" data-lenis-prevent>
              <h3 className="st-sec">Look</h3>
              <Row title="Primary colour" sub="Live indicators, highlights, the logo ring and the core.">
                <div className="st-swatches" role="radiogroup" aria-label="Primary colour">
                  {SWATCHES.map(w => (
                    <button key={w.hex} role="radio" aria-checked={s.accent.toLowerCase() === w.hex} aria-label={w.name} title={w.name} className="st-swatch" style={{ background: w.hex }} onClick={() => set({ accent: w.hex })}>
                      {s.accent.toLowerCase() === w.hex && <Check size={14} strokeWidth={3} />}
                    </button>
                  ))}
                  <label className={'st-swatch st-custom' + (custom ? ' on' : '')} title="Custom colour" style={custom ? { background: s.accent } : undefined}>
                    <input type="color" value={s.accent} onChange={e => set({ accent: e.target.value })} aria-label="Custom colour" />
                    {custom ? <Check size={14} strokeWidth={3} /> : <span>+</span>}
                  </label>
                </div>
                <div className="st-preview" aria-hidden="true">
                  <span className="pill pill-working"><i /><span>Working</span></span>
                  <span className="st-prev-bar"><i /></span>
                  <span className="mono st-hex">{s.accent}</span>
                </div>
              </Row>
              <Row title="Hero visual" sub="What fills the top of the Report view.">
                <div className="st-viz" role="radiogroup" aria-label="Hero visual">
                  {VIZ.map(v => (
                    <button key={v.v} role="radio" aria-checked={s.heroViz === v.v} className={'st-vizopt' + (s.heroViz === v.v ? ' on' : '')} onClick={() => set({ heroViz: v.v })}>
                      <svg viewBox="0 0 64 40" aria-hidden="true">{v.art}</svg>
                      <b>{v.label}</b><small>{v.sub}</small>
                    </button>
                  ))}
                </div>
              </Row>
              <Row title="Appearance">
                <Seg label="Appearance" value={theme} onChange={onTheme} options={[{ v: 'system', label: 'System', icon: <Monitor size={13} /> }, { v: 'light', label: 'Light', icon: <Sun size={13} /> }, { v: 'dark', label: 'Dark', icon: <Moon size={13} /> }]} />
              </Row>
              <Row title="Density" sub="Compact fits more rows on the Bridge.">
                <Seg label="Density" value={s.density} onChange={v => set({ density: v })} options={[{ v: 'comfortable', label: 'Comfortable' }, { v: 'compact', label: 'Compact' }]} />
              </Row>
              <Row title="Motion" sub="Reduced stops the animated core, pulsing dots and smooth scrolling.">
                <Seg label="Motion" value={s.motion} onChange={v => set({ motion: v })} options={[{ v: 'full', label: 'Full' }, { v: 'reduced', label: 'Reduced' }]} />
              </Row>

              <h3 className="st-sec">Behaviour</h3>
              <Row title="Default view" sub="The view Simmer opens in. A link that names a view still opens that view.">
                <Seg label="Default view" value={s.defaultView} onChange={v => set({ defaultView: v })} options={[{ v: 'deck', label: 'Bridge' }, { v: 'fleet', label: 'Fleet' }]} />
              </Row>
              <Row title="Quiet after" sub="How long a working agent can go without a tool call before it's flagged as quiet.">
                <Seg label="Quiet after" value={s.quietMin} onChange={v => set({ quietMin: v })} options={[5, 10, 15, 30].map(m => ({ v: m, label: `${m} min` }))} />
              </Row>
              <Toggle on={s.toasts} onChange={v => set({ toasts: v })} label="Finish notices" sub="A notice in the corner when an agent hands in its work." />
              <Toggle on={s.celebrate} onChange={v => set({ celebrate: v })} label="Run complete screen" sub="The full-screen moment when every agent has finished." />
              <div className={'st-notify' + (blocked ? ' off' : '')}>
                <Toggle on={s.browserNotify && perm === 'granted'} onChange={v => { if (!blocked) void toggleNotify(v) }} label="Browser notifications" sub={notifyNote} />
                {s.browserNotify && perm === 'granted' && <button className="st-reset st-test" onClick={test}><Bell size={13} />Send a test</button>}
              </div>

              <h3 className="st-sec">View</h3>
              <Row title="Bridge panels" sub="A hidden panel gives its space to the Crew table.">
                <Chips label="Bridge panels" items={[{ k: 'showPulse', label: 'Pulse' }, { k: 'showLog', label: 'Live log' }, { k: 'showOutputs', label: 'Latest outputs' }]} />
              </Row>
              <Row title="Crew columns" sub="Narrow windows drop Activity first, then everything but Time.">
                <Chips label="Crew columns" items={[{ k: 'showActivity', label: 'Activity' }, { k: 'showTime', label: 'Time' }, { k: 'showCalls', label: 'Calls' }]} />
              </Row>
              <Row title="Agent details" sub="Sections in the panel that opens for one agent.">
                <Chips label="Agent details" items={[{ k: 'showTimeline', label: 'Call timeline' }, { k: 'showSpark', label: 'Calls per minute' }]} />
              </Row>

              <h3 className="st-sec">Cost</h3>
              <Row title="Tokens and cost" sub="Cost prices each agent's tokens at API list rates. Off hides the tile, the column and the details table.">
                <Seg label="Tokens and cost" value={s.costMode} onChange={v => set({ costMode: v })} options={[{ v: 'cost', label: 'Cost' }, { v: 'tokens', label: 'Tokens' }, { v: 'off', label: 'Off' }]} />
              </Row>
              {s.costMode === 'cost' && <PriceTable />}
            </div>

            <footer className="st-f">
              <button className="st-reset" onClick={() => { resetSettings(); onTheme('system') }} disabled={!changed}><RotateCcw size={13} />Reset to defaults</button>
              <span className="mono">press , to open</span>
            </footer>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}

function PriceTable() {
  const s = useSettings()
  const all = prices()
  const edit = (model: string, k: keyof Price, v: string) => {
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0) return
    const next = { ...s.prices, [model]: { ...all[model], [k]: n } }
    const d = DEFAULT_PRICES[model]
    if (d && d.input === next[model].input && d.output === next[model].output && d.cacheRead === next[model].cacheRead) delete next[model]
    setSettings({ prices: next })
  }
  const edited = Object.keys(s.prices).length
  return (
    <details className="st-prices">
      <summary>Price table <small>US$ per million tokens{edited ? ` · ${edited} edited` : ''}</small></summary>
      <p className="st-pnote">Cache writes cost 1.25x input for a 5-minute entry and 2x for a 1-hour entry. Fast mode doubles the rate. The defaults are Anthropic's first-party API list prices as of November 2026.</p>
      <table>
        <thead><tr><th>Model</th><th>Input</th><th>Output</th><th>Cache read</th></tr></thead>
        <tbody>
          {Object.keys(all).map(m => (
            <tr key={m} className={s.prices[m] ? 'on' : ''}>
              <th>{modelName(m)}</th>
              {(['input', 'output', 'cacheRead'] as const).map(k => (
                <td key={k}><input className="mono" type="number" min={0} step="0.01" value={all[m][k]} aria-label={`${modelName(m)} ${k === 'cacheRead' ? 'cache read' : k} price`} onChange={e => edit(m, k, e.target.value)} onKeyDown={e => e.stopPropagation()} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {edited > 0 && <button className="st-reset" onClick={() => setSettings({ prices: {} })}><RotateCcw size={13} />Restore list prices</button>}
    </details>
  )
}
