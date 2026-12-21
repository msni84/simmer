import type { ReactNode } from 'react'

function inline(s: string, k: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:[^)]+\)|\*[^*\s][^*]*\*)/g
  let last = 0, i = 0, m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    const t = m[0]
    if (t.startsWith('**')) out.push(<strong key={k + i}>{t.slice(2, -2)}</strong>)
    else if (t.startsWith('`')) out.push(<code key={k + i}>{t.slice(1, -1)}</code>)
    else if (t.startsWith('[')) { const mm = t.match(/\[([^\]]+)\]\(([^)]+)\)/)!; out.push(<a key={k + i} href={mm[2]} target="_blank" rel="noopener noreferrer">{mm[1]}</a>) }
    else out.push(<em key={k + i}>{t.slice(1, -1)}</em>)
    last = m.index + t.length; i++
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}

export function Md({ text }: { text: string }) {
  const nodes: ReactNode[] = []
  let k = 0
  text.split(/\n{2,}/).forEach(block => {
    const lines = block.split('\n').filter(l => l.trim())
    let para: string[] = [], list: { ord: boolean; items: string[] } | null = null
    const flushP = () => { if (para.length) { nodes.push(<p key={k++}>{inline(para.join(' '), `p${k}`)}</p>); para = [] } }
    const flushL = () => { if (list) { const L = list; const Tag = L.ord ? 'ol' : 'ul'; nodes.push(<Tag key={k++}>{L.items.map((t, i) => <li key={i}>{inline(t, `l${k}-${i}`)}</li>)}</Tag>); list = null } }
    for (const l of lines) {
      const o = l.match(/^\s*\d+\.\s+(.*)/), u = l.match(/^\s*[-*]\s+(.*)/), h = l.match(/^#{1,4}\s+(.*)/)
      if (o || u) { flushP(); const ord = !!o; if (list && list.ord !== ord) flushL(); if (!list) list = { ord, items: [] }; list.items.push((o ?? u)![1]) }
      else if (h) { flushP(); flushL(); nodes.push(<h5 key={k++}>{inline(h[1], `h${k}`)}</h5>) }
      else { flushL(); para.push(l.trim()) }
    }
    flushP(); flushL()
  })
  return <div className="md">{nodes}</div>
}
