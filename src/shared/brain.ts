/**
 * What Claude says about projects outside of runs: the chat, recommended next
 * steps, and plain-language versions of what got done. Shared by the engine
 * (which asks Claude) and the window (which shows the answers).
 */
import type { RunMode } from './runs'

/** One step Claude recommends for a project. */
export interface NextStep {
  title: string
  /** One short sentence on why this step, now. */
  why: string
  minutes?: number
}

/** Claude's latest look at one project, kept in projects/<id>/brief.json. */
export interface ProjectBrief {
  /** ISO time it was written. */
  at: string
  /** A fingerprint of what the project looked like then; a change means it is out of date. */
  basis: string
  steps: NextStep[]
  /** Plain-language versions of activity entries, keyed by the original text. */
  plain: Record<string, string>
}

export type ChatAction =
  | { kind: 'addTask'; projectId: string; projectName: string; title: string; status: 'done' | 'failed' }
  | {
      kind: 'startRun'
      projectId: string
      projectName: string
      goal: string
      mode: RunMode
      doneWhen?: string
      status: 'proposed' | 'started' | 'dismissed'
      runId?: string
    }

export interface ChatMessage {
  id: string
  /** ISO time. */
  at: string
  from: 'you' | 'claude'
  text: string
  /** The project open when it was said, if any. */
  projectId?: string
  actions?: ChatAction[]
  /** True when Claude could not answer (for example, not signed in). */
  error?: boolean
}

/** Strips commit-message habits ("feat:", "(#12)", trailing periods) for display. */
export function tidyActivity(text: string): string {
  let t = text.trim().split('\n')[0] ?? ''
  t = t.replace(/^(feat|fix|chore|docs|refactor|test|style|perf|build|ci)(\([^)]*\))?!?:\s*/i, '')
  t = t.replace(/\s*\(#\d+\)\s*$/, '').replace(/^Merge pull request #\d+ from \S+\s*/i, '')
  t = t.trim()
  if (!t) return text.trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}
