export type RawStatus = 'queued' | 'running' | 'done' | 'retried' | 'stopped'
export type UiStatus = 'working' | 'quiet' | 'done' | 'queued' | 'retried' | 'stopped'

export interface FileOut { path: string; name: string; url: string | null; ts: string | null }
export interface AgentEvent { ts: string; kind: 'tool' | 'said' | 'error'; text: string }
export interface ToolError { ts: string | null; tool: string; text: string }
export interface UsageGroup { model: string; kind: string; fast: boolean; input: number; output: number; cache_read: number; cache_write_5m: number; cache_write_1h: number; calls: number }
export interface Agent {
  id: string; label: string; phase: string; status: RawStatus; attempt: number; model: string | null; usage: UsageGroup[]
  start: string | null; last_activity: string | null; end: string | null
  elapsed_s: number; idle_s: number; tool_calls: number
  now: string | null; now_ts: string | null; said: string | null; said_ts: string | null; said_calls?: number; mix?: Record<string, number>
  files: FileOut[]; result: string | null; brief: string | null; errors: number; err_list: ToolError[]; err_ts: number[]; events: AgentEvent[]; spans: [number, number][]; calls: [number, number][]; acts: string[]
  avatar_url: string | null; avatar_tint: string | null; alias: string; role: string; bio: string; avatar: string[]; unit: string
}
export interface Phase { title: string; detail: string; total: number; done: number; running: number; queued: number; stopped: number }
export interface RunInfo { id: string; name: string; started: string | null; ended: string | null; total: number; done: number; running: number; last_activity: string | null; idle_s: number; state: 'working' | 'complete' | 'idle' | 'stopped' }
export interface RunListItem { id: string; name: string; mtime: string; born: string; current: boolean; project?: string }
export interface LogEvent { ts: string; kind: 'tool' | 'said' | 'started' | 'done' | 'error'; text: string; alias: string; label: string; agent: string }
export interface Heat { start: number | null; step: number; counts: number[] }
export interface Status {
  run: RunInfo; runs: RunListItem[]; phases: Phase[]; agents: Agent[]; events: LogEvent[]; heat: Heat; now: string
}
