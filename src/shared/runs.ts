/**
 * Runs: Claude working on one task in a project folder, on its own git branch,
 * inside the hard rules. Shared by the engine (which runs them) and the window.
 */

/** How much Claude may do before it stops and asks. */
export type Tier = 'supervised' | 'balanced' | 'goal'

export const TIERS: { id: Tier; name: string; blurb: string }[] = [
  { id: 'supervised', name: 'Supervised', blurb: 'Reads on its own. Asks before every change or command.' },
  { id: 'balanced', name: 'Balanced', blurb: 'Edits files in the project on its own. Asks before commands and the internet.' },
  { id: 'goal', name: 'Run to goal', blurb: 'Works on its own until done. Still stops at the hard rules.' }
]

export type RunStatus = 'preparing' | 'running' | 'waiting' | 'done' | 'failed' | 'stopped'

export interface RunStep {
  at: string
  kind: 'note' | 'think' | 'tool' | 'asked' | 'allowed' | 'denied' | 'blocked' | 'result'
  text: string
}

/** A question Claude is waiting on. */
export interface Approval {
  id: string
  tool: string
  /** Plain-language description of what Claude wants to do. */
  summary: string
  /** Why it has to ask. */
  reason: string
}

export interface RunCaps {
  /** Spend cap in US dollars. */
  usd: number
  /** Time cap in minutes. */
  minutes: number
}

export const DEFAULT_CAPS: RunCaps = { usd: 5, minutes: 30 }

export interface RunRecord {
  id: string
  projectId: string
  projectName: string
  commitmentId?: string
  goal: string
  doneWhen?: string
  tier: Tier
  caps: RunCaps
  status: RunStatus
  /** The git branch the work is saved on. */
  branch: string
  /** The copy of the project Claude works in (a git worktree), on this computer. */
  workDir: string
  startedAt: string
  endedAt?: string
  costUsd: number
  steps: RunStep[]
  approval?: Approval
  /** Claude's own summary when it finishes. */
  summary?: string
  /** Files changed on the branch, when finished. */
  changedFiles?: number
  error?: string
}

export interface StartRun {
  projectId: string
  commitmentId?: string
  goal: string
  doneWhen?: string
  tier: Tier
  caps?: Partial<RunCaps>
}

export const isActive = (r: Pick<RunRecord, 'status'>): boolean =>
  r.status === 'preparing' || r.status === 'running' || r.status === 'waiting'
