import { useEffect, useRef, useState } from 'react'
import type { ClaudeStatus } from '../../../shared/protocol'
import { DEFAULT_CAPS, isActive, TIERS, type RunRecord, type RunStep, type Tier } from '../../../shared/runs'
import { api } from './common'

export interface Delegation {
  projectId: string
  projectName?: string
  commitmentId?: string
  goal: string
}

/** "Let Claude handle it": goal, done-when, how much freedom, then start. */
export function RunSheet({ task, close, started }: { task: Delegation; close: () => void; started: (run: RunRecord) => void }) {
  const [goal, setGoal] = useState(task.goal)
  const [doneWhen, setDoneWhen] = useState('')
  const [tier, setTier] = useState<Tier>('balanced')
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

  const start = async () => {
    if (!goal.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      started(await api().startRun({ projectId: task.projectId, commitmentId: task.commitmentId, goal, doneWhen, tier }))
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
    }
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <div className="capture run-sheet" role="dialog" aria-label="Let Claude handle it" onKeyDown={(e) => e.key === 'Escape' && !busy && close()}>
        <div className="split" style={{ alignItems: 'center' }}>
          <span className="label accent">LET CLAUDE HANDLE IT{task.projectName ? ` · ${task.projectName.toUpperCase()}` : ''}</span>
          <span className="chip">
            ${DEFAULT_CAPS.usd} CAP · {DEFAULT_CAPS.minutes} MIN
          </span>
        </div>
        <label className="stack tight">
          <span className="label muted">GOAL</span>
          <textarea ref={first} className="field" rows={2} aria-label="Goal" value={goal} onChange={(e) => setGoal(e.target.value)} />
        </label>
        <label className="stack tight">
          <span className="label muted">DONE WHEN</span>
          <input
            className="field"
            aria-label="Done when"
            placeholder="How you'll know it's finished, e.g. the app opens and the tests pass"
            value={doneWhen}
            onChange={(e) => setDoneWhen(e.target.value)}
          />
        </label>
        <div className="tiers" role="radiogroup" aria-label="How much Claude can do on its own">
          {TIERS.map((t) => (
            <button key={t.id} role="radio" aria-checked={tier === t.id} className={`tier${tier === t.id ? ' on' : ''}`} onClick={() => setTier(t.id)}>
              <span className="tier-name">{t.name}</span>
              <span className="muted">{t.blurb}</span>
            </button>
          ))}
        </div>
        <p className="muted small">
          Works on its own branch in a separate copy, so your files stay as they are. Never touches money, secrets or anything outside the
          project, and never sends anything out without your OK.
          {status && !status.fake && !status.hasApiKey && " Uses this computer's Claude sign-in."}
        </p>
        {download !== null && download < 100 && <p className="muted small">Getting Claude ready on this computer, first time only… {download}%</p>}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="primary" onClick={() => void start()} disabled={busy || !goal.trim()}>
            {busy ? 'Starting…' : 'Start'}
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
export function RunPanel({ run, close }: { run: RunRecord; close: () => void }) {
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
  const active = isActive(run)
  const tone = run.status === 'done' ? 'green' : run.status === 'waiting' || run.status === 'failed' ? 'amber' : 'accent'
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="capture run-panel" role="dialog" aria-label="Claude's run" onKeyDown={(e) => e.key === 'Escape' && close()}>
        <div className="split" style={{ alignItems: 'center' }}>
          <span className="label muted">
            {run.projectName.toUpperCase()} · {TIERS.find((t) => t.id === run.tier)?.name.toUpperCase()}
          </span>
          <span className={`chip ${tone}`} data-testid="run-status">
            {active && <span className="live-dot" aria-hidden="true" />}
            {statusLabel(run)}
          </span>
        </div>
        <h2 className="run-goal">{run.goal}</h2>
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
        {!active && (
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
