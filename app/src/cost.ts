import type { Agent, UsageGroup } from './types'
import { getSettings } from './settings'

/* Estimated API cost from the token counts in the transcripts.
   Prices are US dollars per million tokens at Anthropic's first-party list rates (cached 2026-11-03).
   Cache writes are priced from input: 1.25x for a 5-minute entry, 2x for a 1-hour entry.
   Fast mode doubles the rate. Anyone on a subscription plan pays differently; the figure is what the
   same tokens would cost on the API, and the table can be edited in Settings. */

export interface Price { input: number; output: number; cacheRead: number }

export const DEFAULT_PRICES: Record<string, Price> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
  'claude-mythos-5-2': { input: 8, output: 40, cacheRead: 0.2 },
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.25 },
  'claude-mythos-5-1': { input: 10, output: 50, cacheRead: 0.25 },
  'claude-fable-5': { input: 10, output: 50, cacheRead: 1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-6': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheRead: 0.3 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1 },
}

/** The price-table key for a model id, ignoring date suffixes, platform prefixes and "[1m]". */
export function modelKey(model: string | null | undefined): string | null {
  if (!model) return null
  const m = model.toLowerCase().replace(/\[.*?\]/g, '').replace(/^.*?(claude-)/, '$1')
  const keys = Object.keys(prices()).sort((a, b) => b.length - a.length)
  // a date or @version suffix belongs to the same model; claude-fable-5-3 is not claude-fable-5
  return keys.find(k => m === k || new RegExp('^' + k + '(-\\d{8}|@.*)$').test(m)) ?? null
}

export function prices(): Record<string, Price> {
  return { ...DEFAULT_PRICES, ...(getSettings().prices ?? {}) }
}

export function priceFor(model: string | null | undefined): Price | null {
  const k = modelKey(model)
  return k ? prices()[k] : null
}

/** Short display name: claude-opus-5-5 -> Opus 5.5 */
export function modelName(model: string | null | undefined): string {
  if (!model) return '-'
  const k = modelKey(model) ?? model
  const m = k.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?/)
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? '.' + m[3] : ''}` : model
}

export const tokensIn = (g: UsageGroup) => g.input + g.cache_read + g.cache_write_5m + g.cache_write_1h
export const tokensAll = (g: UsageGroup) => tokensIn(g) + g.output

export function groupCost(g: UsageGroup): number | null {
  const p = priceFor(g.model)
  if (!p) return null
  const usd = (g.input * p.input + g.output * p.output + g.cache_read * p.cacheRead
    + g.cache_write_5m * p.input * 1.25 + g.cache_write_1h * p.input * 2) / 1e6
  return g.fast ? usd * 2 : usd
}

export interface Tally { usd: number; tokens: number; output: number; unpriced: number; groups: number }

/** Sum over usage groups. unpriced counts tokens from models with no price; they are left out of usd. */
export function tally(groups: UsageGroup[]): Tally {
  const t: Tally = { usd: 0, tokens: 0, output: 0, unpriced: 0, groups: groups.length }
  for (const g of groups) {
    const c = groupCost(g)
    t.tokens += tokensAll(g); t.output += g.output
    if (c === null) t.unpriced += tokensAll(g)
    else t.usd += c
  }
  return t
}

export const agentTally = (a: Agent) => tally(a.usage ?? [])
export const runTally = (agents: Agent[]) => tally(agents.flatMap(a => a.usage ?? []))

export function fmtUsd(n: number): string {
  if (n === 0) return '$0'
  if (n < 0.01) return '<$0.01'
  if (n < 10) return '$' + n.toFixed(2)
  if (n < 1000) return '$' + n.toFixed(1)
  return '$' + Math.round(n).toLocaleString('en-GB')
}

export function fmtTok(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1e6) return (n / 1e3).toFixed(n < 1e4 ? 1 : 0) + 'k'
  return (n / 1e6).toFixed(n < 1e7 ? 2 : 1) + 'M'
}

/** What a row shows: dollars when every token is priced, otherwise the token count. */
export function costLabel(t: Tally): string {
  if (!t.tokens) return '-'
  if (getSettings().costMode !== 'cost' || t.unpriced === t.tokens) return fmtTok(t.tokens)
  return fmtUsd(t.usd) + (t.unpriced ? '+' : '')
}
