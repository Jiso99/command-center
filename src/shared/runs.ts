/**
 * Runs: Claude working on one task in a project folder, on its own git branch,
 * inside the hard rules. Shared by the engine (which runs them) and the window.
 */

/**
 * How much Claude may do before it stops and asks. 'look' changes nothing at
 * all: it is how "What do you think?" works.
 */
export type Tier = 'look' | 'supervised' | 'balanced' | 'goal'

/**
 * What the owner asked for, in their words:
 * - propose: "What do you think?" Claude looks and suggests a plan; nothing changes.
 * - do: Claude does the task, asking before commands and anything leaving the computer.
 * - goal: "Keep going until…" Claude works on its own until the goal is met, then hands back.
 */
export type RunMode = 'propose' | 'do' | 'goal'

export const MODES: Record<RunMode, { name: string; blurb: string; tier: Tier; caps: RunCaps }> = {
  propose: { name: 'What do you think?', blurb: 'Claude looks at the project and suggests a plan. Nothing changes until you say go.', tier: 'look', caps: { usd: 2, minutes: 10 } },
  do: { name: 'Do it', blurb: 'Claude does it, and asks before running commands or sending anything.', tier: 'balanced', caps: { usd: 5, minutes: 30 } },
  goal: { name: 'Keep going until…', blurb: 'Claude works on its own until the goal is met, then hands it back to you.', tier: 'goal', caps: { usd: 20, minutes: 120 } }
}

/** The name shown for a run, by what was asked (older runs: by tier). */
export function modeName(r: Pick<RunRecord, 'mode' | 'tier'>): string {
  if (r.mode) return MODES[r.mode].name
  return r.tier === 'goal' ? MODES.goal.name : r.tier === 'look' ? MODES.propose.name : MODES.do.name
}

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
  /** What the owner asked for (older runs have none). */
  mode?: RunMode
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
  mode: RunMode
  caps?: Partial<RunCaps>
}

export const isActive = (r: Pick<RunRecord, 'status'>): boolean =>
  r.status === 'preparing' || r.status === 'running' || r.status === 'waiting'
