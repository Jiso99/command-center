import { useEffect, useRef, useState } from 'react'
import type { ClaudeStatus } from '../../../shared/protocol'
import { isActive, MODES, modeName, type RunMode, type RunRecord, type RunStep } from '../../../shared/runs'
import { api } from './common'

export interface Delegation {
  projectId: string
  projectName?: string
  commitmentId?: string
  goal: string
  mode?: RunMode
}

/** "Let Claude handle it": what to do, and how: ask first, do it, or keep going to a goal. */
export function RunSheet({ task, close, started }: { task: Delegation; close: () => void; started: (run: RunRecord) => void }) {
  const [goal, setGoal] = useState(task.goal)
  const [doneWhen, setDoneWhen] = useState('')
  const [mode, setMode] = useState<RunMode>(task.mode ?? 'propose')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [download, setDownload] = useState<number | null>(null)
  const [status, setStatus] = useState<ClaudeStatus | null>(null)
  const first = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    first.current?.focus()
    void api().claudeStatus().then(setStatus)
    return api().onClaudeProgress(setDownload)
  }, [])

  const ready = goal.trim() && (mode !== 'goal' || doneWhen.trim())
  const start = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      started(await api().startRun({ projectId: task.projectId, commitmentId: task.commitmentId, goal, doneWhen, mode }))
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
    }
  }
  const caps = MODES[mode].caps

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <div className="capture run-sheet" role="dialog" aria-label="Let Claude handle it" onKeyDown={(e) => e.key === 'Escape' && !busy && close()}>
        <div className="split" style={{ alignItems: 'center' }}>
          <span className="label accent">LET CLAUDE HANDLE IT{task.projectName ? ` · ${task.projectName.toUpperCase()}` : ''}</span>
          <span className="chip">
            UP TO ${caps.usd} · {caps.minutes} MIN
          </span>
        </div>
        <label className="stack tight">
          <span className="label muted">WHAT SHOULD HAPPEN</span>
          <textarea ref={first} className="field" rows={2} aria-label="Goal" value={goal} onChange={(e) => setGoal(e.target.value)} />
        </label>
        <div className="tiers" role="radiogroup" aria-label="How Claude should go about it">
          {(['propose', 'goal', 'do'] as RunMode[]).map((m) => (
            <button key={m} role="radio" aria-checked={mode === m} className={`tier${mode === m ? ' on' : ''}`} onClick={() => setMode(m)}>
              <span className="tier-name">{MODES[m].name}</span>
              <span className="muted">{MODES[m].blurb}</span>
            </button>
          ))}
        </div>
        {mode === 'goal' && (
          <label className="stack tight">
            <span className="label muted">KEEP GOING UNTIL</span>
            <input
              className="field"
              aria-label="Done when"
              placeholder="e.g. the leaderboard works and the game still opens"
              value={doneWhen}
              onChange={(e) => setDoneWhen(e.target.value)}
            />
          </label>
        )}
        <p className="muted small">
          Claude works in a separate copy on its own branch, so your files stay as they are. It never touches money, passwords or anything
          outside the project, and never sends anything out without your OK.
          {status && !status.fake && !status.hasApiKey && " Uses this computer's Claude sign-in."}
        </p>
        {download !== null && download < 100 && <p className="muted small">Getting Claude ready on this computer, first time only… {download}%</p>}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="primary" onClick={() => void start()} disabled={busy || !ready}>
            {busy ? 'Starting…' : mode === 'propose' ? 'Ask Claude' : 'Start'}
          </button>
          <button className="ghost" onClick={close} disabled={busy}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

const STEP_MARK: Record<RunStep['kind'], string> = {
  note: '·',
  think: '›',
  tool: '✓',
  asked: '?',
  allowed: '✓',
  denied: '✕',
  blocked: '⛔',
  result: '■'
}

export function statusLabel(r: RunRecord): string {
  switch (r.status) {
    case 'preparing':
      return 'GETTING READY'
    case 'running':
      return 'WORKING'
    case 'waiting':
      return 'NEEDS YOUR OK'
    case 'done':
      return 'DONE'
    case 'failed':
      return 'HIT A PROBLEM'
    case 'stopped':
      return 'STOPPED'
  }
}

/** A run as it happens: each step, any question for you, and the result. */
export function RunPanel({ run, close, started }: { run: RunRecord; close: () => void; started?: (run: RunRecord) => void }) {
  const [error, setError] = useState<string | null>(null)
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' })
  }, [run.steps.length])
  const answer = (allow: boolean) => {
    if (!run.approval) return
    void api()
      .answerRun(run.id, run.approval.id, allow)
      .catch((e) => setError(cleanError(e)))
  }
  /** After "What do you think?": do the plan, or keep going until its done-when line is true. */
  const followUp = (mode: RunMode) => {
    const plan = run.summary ?? ''
    const doneWhen = /^\s*Done when:\s*(.+)$/im.exec(plan)?.[1]?.trim() ?? 'the plan above is finished and the project still works'
    void api()
      .startRun({ projectId: run.projectId, commitmentId: run.commitmentId, goal: `${run.goal}\n\nThe plan the owner agreed to:\n${plan}`, doneWhen, mode })
      .then((next) => started?.(next))
      .catch((e) => setError(cleanError(e)))
  }
  const active = isActive(run)
  const tone = run.status === 'done' ? 'green' : run.status === 'waiting' || run.status === 'failed' ? 'amber' : 'accent'
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="capture run-panel" role="dialog" aria-label="Claude's run" onKeyDown={(e) => e.key === 'Escape' && close()}>
        <div className="split" style={{ alignItems: 'center' }}>
          <span className="label muted">
            {run.projectName.toUpperCase()} · {modeName(run).toUpperCase()}
          </span>
          <span className={`chip ${tone}`} data-testid="run-status">
            {active && <span className="live-dot" aria-hidden="true" />}
            {statusLabel(run)}
          </span>
        </div>
        <h2 className="run-goal">{run.goal.split('\n')[0]}</h2>
        {run.doneWhen && <span className="muted small">Done when: {run.doneWhen}</span>}
        <ol className="run-steps" ref={list} aria-label="What Claude is doing">
          {run.steps.map((s, i) => (
            <li key={i} className={`step ${s.kind}`}>
              <span className="mark" aria-hidden="true">
                {STEP_MARK[s.kind]}
              </span>
              <span>{s.text}</span>
            </li>
          ))}
          {active && run.status !== 'waiting' && (
            <li className="step pending">
              <span className="mark" aria-hidden="true">
                <span className="spinner" />
              </span>
              <span className="muted">Working…</span>
            </li>
          )}
        </ol>
        {run.approval && (
          <div className="approval" role="group" aria-label="Claude is asking">
            <span className="label amber">CLAUDE IS ASKING</span>
            <strong>{run.approval.summary}</strong>
            <span className="muted small">{run.approval.reason}</span>
            <div className="actions">
              <button className="primary sm" onClick={() => answer(true)}>
                Allow once
              </button>
              <button className="small-btn" onClick={() => answer(false)}>
                Say no
              </button>
            </div>
          </div>
        )}
        {!active && run.mode === 'propose' && run.status === 'done' && (
          <div className="run-result" role="group" aria-label="Claude's plan">
            <span className="label accent">CLAUDE'S PLAN</span>
            {run.summary && <p className="plan">{run.summary}</p>}
            <span className="muted small">Nothing was changed. Say go and Claude does it.</span>
            <div className="actions">
              <button className="primary sm" onClick={() => followUp('do')}>
                Go ahead
              </button>
              <button className="small-btn" onClick={() => followUp('goal')}>
                Keep going until it's done
              </button>
            </div>
          </div>
        )}
        {!active && !(run.mode === 'propose' && run.status === 'done') && (
          <div className="run-result">
            {run.summary && <p>{run.summary}</p>}
            {run.error && <p className="error">{run.error}</p>}
            {run.changedFiles === 0 ? (
              <span className="muted small">Nothing was changed.</span>
            ) : (
              <span className="muted small">
                Saved on branch <span className="mono">{run.branch}</span>
                {run.changedFiles !== undefined && ` · ${run.changedFiles} file${run.changedFiles === 1 ? '' : 's'} changed`}
              </span>
            )}
          </div>
        )}
        {error && <p className="error">{error}</p>}
        <div className="split" style={{ alignItems: 'center' }}>
          <span className="mono muted">
            ${run.costUsd.toFixed(2)} of ${run.caps.usd} · {elapsed(run)}
          </span>
          <div className="inline">
            {active && (
              <button className="small-btn" onClick={() => void api().stopRun(run.id)}>
                Stop
              </button>
            )}
            <button className="small-btn" onClick={close}>
              {active ? 'Keep it running in the background' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function elapsed(r: RunRecord): string {
  const end = r.endedAt ? new Date(r.endedAt).getTime() : Date.now()
  const m = Math.max(0, Math.round((end - new Date(r.startedAt).getTime()) / 60_000))
  return m < 1 ? 'under a minute' : `${m} min`
}

function cleanError(e: unknown): string {
  return String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
