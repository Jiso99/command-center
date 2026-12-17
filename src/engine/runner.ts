/**
 * Starts, watches and stops runs. Each run:
 * 1. gets its own branch, checked out in its own folder (a git worktree);
 * 2. has every tool call judged by the hard rules and its tier (rules.ts);
 * 3. waits for the owner when a rule says ask;
 * 4. stops at its spend cap and time cap;
 * 5. ends with all of its work committed on the branch.
 * Run records are saved as plain JSON in the project's folder in the data folder.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { formatLocal } from '../shared/model'
import { isActive, MODES, type RunRecord, type RunStep, type StartRun } from '../shared/runs'
import { slugify } from '../shared/projects'
import type { Agent } from './agent'
import { addWorktree, changedFiles, commitAll, deleteBranch, isRepo, removeWorktree } from './git'
import { describe, judge } from './rules'
import type { Store } from './store'

export interface RunnerOptions {
  store: Store
  /** Where run folders (worktrees) go, on this computer. */
  workRoot: string
  agent: Agent
  onUpdate: (run: RunRecord) => void
  clock?: () => Date
}

export interface Credentials {
  claudePath?: string
  apiKey?: string
}

const MAX_STEPS = 300

export function rulesText(root: string): string {
  return [
    'You are working for Command Center, on a task its owner handed you. The owner does not read code.',
    `Work only inside ${root}. It is a separate copy of the project on its own git branch, so change freely there.`,
    'Hard rules, enforced before every tool call: nothing outside this folder; no secrets files (.env, keys);',
    'no brokers, exchanges, payments or live trading; stay on this branch; nothing is sent outside (push, publish, deploy, email) unless the owner approves.',
    'If a tool call is denied, do not try to get around it: carry on another way, or say what you need.',
    'Commit your work to the current branch with clear messages as you go.',
    'When finished, reply with a short plain-language summary for a non-coder: what you changed, how to check it, and anything left to do.'
  ].join('\n')
}

/** What Claude is asked to do, by what the owner asked for. */
export function runPrompt(run: Pick<RunRecord, 'goal' | 'doneWhen' | 'projectName' | 'mode'>): string {
  const lines = [`Goal: ${run.goal}`, `Project: ${run.projectName}`]
  if (run.mode === 'propose') {
    lines.push(
      'The owner asked: what do you think? Look around the project, but change nothing and run nothing.',
      'Reply with a short plan for a non-coder: 3 to 6 numbered steps in plain words, then one line starting',
      '"Done when:" that says how the owner will know it is finished. No code in the reply.'
    )
  } else {
    lines.push(run.doneWhen ? `Done when: ${run.doneWhen}` : 'Done when: the goal is met and the project still works.')
    if (run.mode === 'goal') lines.push('Keep going on your own until the goal is met, then stop and hand back with your summary.')
  }
  return lines.join('\n')
}

export class Runner {
  private readonly live = new Map<string, { run: RunRecord; abort: AbortController; answer?: (allow: boolean) => void; timer?: NodeJS.Timeout }>()
  private readonly clock: () => Date

  constructor(private readonly opts: RunnerOptions) {
    this.clock = opts.clock ?? (() => new Date())
  }

  async start(request: StartRun, creds: Credentials): Promise<RunRecord> {
    const snapshot = await this.opts.store.load()
    const project = snapshot.projects.find((p) => p.id === request.projectId)
    if (!project) throw new Error('That project was not found.')
    const folder = project.folder
    if (!folder) throw new Error(`${project.name} has no folder on this computer yet, so Claude has nowhere to work.`)
    try {
      await fs.access(folder)
    } catch {
      throw new Error(`${project.name}'s folder (${folder}) is not on this computer.`)
    }
    if (!(await isRepo(folder))) throw new Error(`${project.name}'s folder is not a git project, and runs need git so every change can be undone.`)

    const now = this.clock()
    const id = `${formatLocal(now).replace(/\D/g, '').slice(0, 12)}-${Math.random().toString(36).slice(2, 6)}`
    const branch = `claude/${slugify(request.goal).slice(0, 40) || 'task'}-${id.slice(-4)}`
    const workDir = path.join(this.opts.workRoot, `${request.projectId}-${id}`)
    const run: RunRecord = {
      id,
      projectId: project.id,
      projectName: project.name,
      commitmentId: request.commitmentId,
      goal: request.goal.trim(),
      doneWhen: request.doneWhen?.trim() || undefined,
      tier: MODES[request.mode].tier,
      mode: request.mode,
      caps: { ...MODES[request.mode].caps, ...request.caps },
      status: 'preparing',
      branch,
      workDir,
      startedAt: now.toISOString(),
      costUsd: 0,
      steps: []
    }
    const abort = new AbortController()
    this.live.set(id, { run, abort })
    this.step(run, 'note', `Making a separate copy on branch ${branch}.`)
    await this.save(run)

    let base: string
    try {
      await fs.mkdir(this.opts.workRoot, { recursive: true })
      base = await addWorktree(folder, workDir, branch)
    } catch (err) {
      await this.finish(run, 'failed', { error: (err as Error).message })
      return run
    }
    void this.drive(run, folder, base, creds)
    return run
  }

  private async drive(run: RunRecord, repo: string, base: string, creds: Credentials): Promise<void> {
    const entry = this.live.get(run.id)!
    run.status = 'running'
    this.step(run, 'note', `Started. Spend cap $${run.caps.usd}, time cap ${run.caps.minutes} minutes.`)
    await this.save(run)
    let timedOut = false
    entry.timer = setTimeout(() => {
      timedOut = true
      entry.abort.abort()
      entry.answer?.(false)
    }, run.caps.minutes * 60_000)

    const prompt = runPrompt(run)

    const result = await this.opts.agent({
      cwd: run.workDir,
      prompt,
      rules: rulesText(run.workDir),
      gate: (tool, input) => this.gate(run, tool, input),
      onStep: (kind, text) => {
        this.step(run, kind, text)
        void this.save(run)
      },
      onCost: (usd) => {
        run.costUsd = usd
      },
      signal: entry.abort.signal,
      maxBudgetUsd: run.caps.usd,
      claudePath: creds.claudePath,
      apiKey: creds.apiKey
    })
    clearTimeout(entry.timer)
    run.costUsd = Math.max(run.costUsd, result.costUsd)

    let changed = 0
    try {
      await commitAll(run.workDir, `Claude: ${run.goal}`.slice(0, 72))
      changed = await changedFiles(run.workDir, base)
      // The branch keeps the work; the extra folder isn't needed any more.
      await removeWorktree(repo, run.workDir)
      // A branch with nothing on it is just clutter.
      if (changed === 0) await deleteBranch(repo, run.branch)
    } catch (err) {
      this.step(run, 'note', `Could not save the last changes: ${(err as Error).message}`)
    }
    if (timedOut) await this.finish(run, 'stopped', { error: `Stopped at the time cap (${run.caps.minutes} minutes).`, summary: result.summary, changed })
    else if (entry.abort.signal.aborted) await this.finish(run, 'stopped', { error: 'Stopped by you.', summary: result.summary, changed })
    else if (!result.ok) await this.finish(run, 'failed', { error: result.error, summary: result.summary, changed })
    else await this.finish(run, 'done', { summary: result.summary, changed })
  }

  /** Every tool call comes through here before it runs. */
  private async gate(run: RunRecord, tool: string, input: Record<string, unknown>): Promise<{ allow: true } | { allow: false; reason: string }> {
    const entry = this.live.get(run.id)
    if (!entry || entry.abort.signal.aborted) return { allow: false, reason: 'The run was stopped.' }
    const what = describe(tool, input, run.workDir)
    const verdict = judge(tool, input, { root: run.workDir, tier: run.tier })
    if (verdict.kind === 'deny') {
      this.step(run, 'blocked', `${what}. Blocked: ${verdict.reason}`)
      await this.save(run)
      return { allow: false, reason: `Command Center's hard rules block this: ${verdict.reason}` }
    }
    if (verdict.kind === 'allow') {
      this.step(run, 'tool', what)
      void this.save(run)
      return { allow: true }
    }
    // Ask the owner, and wait.
    const approvalId = Math.random().toString(36).slice(2, 10)
    const answered = new Promise<boolean>((resolve) => {
      entry.answer = resolve
      entry.abort.signal.addEventListener('abort', () => resolve(false), { once: true })
    })
    run.status = 'waiting'
    run.approval = { id: approvalId, tool, summary: what, reason: verdict.reason }
    this.step(run, 'asked', `${what}. Waiting for your OK: ${verdict.reason}`)
    await this.save(run)
    const allowed = await answered
    entry.answer = undefined
    run.approval = undefined
    if (entry.abort.signal.aborted) return { allow: false, reason: 'The run was stopped.' }
    run.status = 'running'
    this.step(run, allowed ? 'allowed' : 'denied', allowed ? `You allowed: ${what}` : `You said no: ${what}`)
    await this.save(run)
    return allowed ? { allow: true } : { allow: false, reason: 'The owner said no to this. Carry on without it.' }
  }

  answer(runId: string, approvalId: string, allow: boolean): boolean {
    const entry = this.live.get(runId)
    if (!entry?.answer || entry.run.approval?.id !== approvalId) return false
    entry.answer(allow)
    return true
  }

  stop(runId: string): boolean {
    const entry = this.live.get(runId)
    if (!entry) return false
    entry.abort.abort()
    entry.answer?.(false)
    return true
  }

  async list(projectId?: string): Promise<RunRecord[]> {
    const runs = new Map<string, RunRecord>()
    const projects = projectId ? [projectId] : (await this.opts.store.load()).projects.map((p) => p.id)
    for (const pid of projects) {
      let files: string[] = []
      try {
        files = await fs.readdir(this.opts.store.safePath('projects', pid, 'runs'))
      } catch {
        continue
      }
      for (const f of files.filter((x) => x.endsWith('.json'))) {
        try {
          const r = JSON.parse(await fs.readFile(this.opts.store.safePath('projects', pid, 'runs', f), 'utf8')) as RunRecord
          runs.set(r.id, r)
        } catch {
          // A half-written or hand-edited file: skip it.
        }
      }
    }
    // Live runs are the freshest copy. A run marked active that isn't live was cut off by a restart.
    for (const r of runs.values()) {
      const live = this.live.get(r.id)
      if (live) runs.set(r.id, live.run)
      else if (isActive(r)) runs.set(r.id, { ...r, status: 'stopped', error: r.error ?? 'Stopped when the app closed.' })
    }
    return [...runs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }

  private step(run: RunRecord, kind: RunStep['kind'], text: string): void {
    run.steps.push({ at: this.clock().toISOString(), kind, text })
    if (run.steps.length > MAX_STEPS) run.steps.splice(1, run.steps.length - MAX_STEPS)
  }

  private async finish(run: RunRecord, status: RunRecord['status'], r: { error?: string; summary?: string; changed?: number }): Promise<void> {
    run.status = status
    run.endedAt = this.clock().toISOString()
    run.error = r.error
    run.summary = r.summary || undefined
    run.changedFiles = r.changed
    run.approval = undefined
    const files = r.changed === undefined ? '' : r.changed === 0 ? ' Nothing was changed.' : ` ${r.changed} file${r.changed === 1 ? '' : 's'} changed on ${run.branch}.`
    if (status === 'done') this.step(run, 'result', `Finished.${files}`)
    else this.step(run, 'result', `${r.error ?? 'Stopped.'}${files}`)
    this.live.delete(run.id)
    await this.opts.store
      .noteActivity(run.projectId, status === 'done' ? `Claude finished: ${run.goal} (branch ${run.branch}).` : `Claude stopped: ${run.goal}. ${r.error ?? ''}`.trim(), this.clock())
      .catch(() => undefined)
    await this.save(run)
  }

  private async save(run: RunRecord): Promise<void> {
    try {
      await this.opts.store.writeJson(path.join('projects', run.projectId, 'runs', `${run.id}.json`), run)
    } catch (err) {
      console.error('[runs] could not save', run.id, err)
    }
    this.opts.onUpdate(structuredClone(run))
  }
}
