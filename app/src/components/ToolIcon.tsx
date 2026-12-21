import { Bot, FilePen, FilePlus, FileText, FolderOpen, Globe, ListChecks, type LucideIcon, Plug, Search, Send, SquareTerminal, Wrench } from 'lucide-react'

// one small glyph per tool, so a call row reads at a glance; the tool's own name stays in the tooltip
const ICONS: Record<string, LucideIcon> = {
  Bash: SquareTerminal, Read: FileText, NotebookRead: FileText, Edit: FilePen, MultiEdit: FilePen, NotebookEdit: FilePen,
  Write: FilePlus, Grep: Search, Glob: Search, ToolSearch: Search, LS: FolderOpen, WebFetch: Globe, WebSearch: Globe,
  Agent: Bot, Task: Bot, TodoWrite: ListChecks, StructuredOutput: Send,
}

export function ToolIcon({ name }: { name: string }) {
  const I = ICONS[name] ?? (name.startsWith('mcp__') ? Plug : Wrench)
  const title = name.startsWith('mcp__') ? name.split('__').slice(1).join(' · ').replace(/_/g, ' ') : name
  return <span className="cl-ic" title={title} aria-label={title} role="img"><I size={14} strokeWidth={1.75} aria-hidden /></span>
}
