// turns a JSON hand-in into markdown for the agent sheet: keys become headings, lists become bullets.
// Prose results pass through untouched.

const human = (k: string) => k.replace(/[_-]+/g, ' ').trim()
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1)
const label = (k: string) => cap(human(k))
const oneLine = (s: string) => s.replace(/\s*\n+\s*/g, ' ').trim()

// the server cuts results at 6,000 characters, so long JSON can arrive unfinished: close what is open and parse that
function repair(t: string): unknown {
  t = t.replace(/…$/, '')
  const stack: string[] = []
  let inStr = false, esc = false
  for (const ch of t) {
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue }
    if (ch === '"') inStr = true
    else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']')
    else if (ch === '}' || ch === ']') stack.pop()
  }
  let s = t
  if (esc) s = s.slice(0, -1)
  if (inStr) s += '"'
  // drop a dangling comma, colon or key that has no value yet
  const inObj = stack[stack.length - 1] === '}'
  for (let i = 0; i < 4; i++) {
    const before = s
    s = s.replace(/,\s*$/, '')
      .replace(/([{,])\s*"(?:[^"\\]|\\.)*"\s*:\s*$/, (_, p) => p === '{' ? '{' : '') // a key with no value
    if (inObj) s = s.replace(/([{,])\s*"(?:[^"\\]|\\.)*"\s*$/, (_, p) => p === '{' ? '{' : '') // a key cut off mid-name
    if (s === before) break
  }
  try { return JSON.parse(s + stack.reverse().join('')) } catch { return undefined }
}

function scalar(x: unknown): string {
  if (typeof x === 'boolean') return x ? 'yes' : 'no'
  if (x === null) return '–'
  return oneLine(String(x))
}

const isScalar = (x: unknown) => x === null || ['string', 'number', 'boolean'].includes(typeof x)

function objLine(o: Record<string, unknown>): string {
  return Object.entries(o).map(([k, x]) => isScalar(x) ? `**${label(k)}:** ${scalar(x)}` : Array.isArray(x) && x.every(isScalar) ? `**${label(k)}:** ${x.map(scalar).join(', ')}` : `**${label(k)}:** ${oneLine(JSON.stringify(x))}`).join(' · ')
}

function block(k: string | null, x: unknown, out: string[]) {
  if (isScalar(x)) {
    const s = scalar(x)
    if (k && typeof x === 'string' && s.length > 60) out.push(`#### ${label(k)}`, s)
    else out.push(k ? `**${label(k)}:** ${s}` : s)
  } else if (Array.isArray(x)) {
    if (k) out.push(`#### ${label(k)}`)
    if (!x.length) { out.push('None.'); return }
    out.push(x.map(i => `- ${isScalar(i) ? scalar(i) : Array.isArray(i) ? i.map(scalar).join(', ') : objLine(i as Record<string, unknown>)}`).join('\n'))
  } else if (x && typeof x === 'object') {
    if (k) out.push(`#### ${label(k)}`)
    const short: string[] = []
    for (const [kk, v] of Object.entries(x)) {
      if (isScalar(v) && !(typeof v === 'string' && v.length > 60)) { short.push(`- **${label(kk)}:** ${scalar(v)}`); continue }
      if (short.length) { out.push(short.join('\n')); short.length = 0 }
      block(kk, v, out)
    }
    if (short.length) out.push(short.join('\n'))
  }
}

export function resultMd(raw: string): { md: string; cut: boolean } {
  const t = raw.trim()
  if (!t.startsWith('{') && !t.startsWith('[')) return { md: raw, cut: false }
  let v: unknown, cut = false
  try { v = JSON.parse(t) } catch { v = repair(t); cut = v !== undefined }
  if (v === undefined) return { md: raw, cut: false }
  const out: string[] = []
  block(null, v, out)
  return { md: out.join('\n\n'), cut }
}
