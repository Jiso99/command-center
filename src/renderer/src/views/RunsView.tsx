import { useEffect, useState } from 'react'
import type { ClaudeStatus } from '../../../shared/protocol'
import { isActive, modeName, type RunRecord } from '../../../shared/runs'
import { api } from '../parts/common'
import { statusLabel } from '../parts/Runs'

export function RunsView({ runs, open }: { runs: RunRecord[]; open: (runId: string) => void }) {
  const active = runs.filter(isActive)
  const past = runs.filter((r) => !isActive(r))
  return (
    <>
      <header className="hello">
        <div className="stack tight">
          <h1>Claude's work</h1>
          <span className="soft" style={{ fontSize: 16 }}>
            {active.length ? `Claude is working on ${active.length} thing${active.length === 1 ? '' : 's'} now.` : 'Claude is not working on anything right now.'}
          </span>
          <span className="muted small" style={{ maxWidth: 720 }}>
            Each item is Claude working on one thing in a project, in a separate copy, so nothing of yours changes until you look. Start one from
            "Let Claude do it" on a project, or just tell Claude what you want with Ask Claude.
          </span>
        </div>
      </header>
      <section className="card col">
        <span className="label muted">WORKING NOW · {active.length}</span>
        {active.length === 0 && <span className="muted">Nothing right now.</span>}
        {active.map((r) => (
          <RunRow key={r.id} r={r} open={open} />
        ))}
      </section>
      <section className="card col">
        <span className="label muted">EARLIER · {past.length}</span>
        {past.length === 0 && <span className="muted">No runs yet.</span>}
        {past.map((r) => (
          <RunRow key={r.id} r={r} open={open} />
        ))}
      </section>
      <SignIn />
    </>
  )
}

function RunRow({ r, open }: { r: RunRecord; open: (runId: string) => void }) {
  const tone = r.status === 'done' ? 'green' : r.status === 'waiting' || r.status === 'failed' ? 'amber' : isActive(r) ? 'accent' : ''
  return (
    <button className="run-row" data-testid="run-row" onClick={() => open(r.id)}>
      <span className="stack tight" style={{ minWidth: 0, textAlign: 'left' }}>
        <span className="row-title">{r.goal.split('\n')[0]}</span>
        <span className="muted small">
          {modeName(r)} · {r.projectName} · {new Date(r.startedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · $
          {r.costUsd.toFixed(2)}
        </span>
      </span>
      <span className={`chip ${tone}`}>{statusLabel(r)}</span>
    </button>
  )
}

/** How runs sign in to Claude: this computer's Claude sign-in, or an API key. */
export function SignIn() {
  const [status, setStatus] = useState<ClaudeStatus | null>(null)
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => void api().claudeStatus().then(setStatus), [])
  if (!status || status.fake) return null
  const save = async () => {
    try {
      setStatus(await api().setApiKey(key))
      setKey('')
      setError(null)
    } catch (e) {
      setError(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }
  return (
    <section className="card col">
      <span className="label muted">CLAUDE SIGN-IN</span>
      {status.hasApiKey ? (
        <div className="split" style={{ alignItems: 'center' }}>
          <span>Runs use your saved API key. It stays locked in this computer's keychain.</span>
          <button className="small-btn" onClick={() => void api().clearApiKey().then(setStatus)}>
            Remove key
          </button>
        </div>
      ) : (
        <>
          <span className="muted">
            Runs use this computer's Claude Code sign-in. If that isn't set up, paste an API key from the Claude Console instead.
          </span>
          <div className="form-row">
            <input className="field grow" type="password" aria-label="Claude API key" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="small-btn" onClick={() => void save()} disabled={!key.trim()}>
              Save key
            </button>
          </div>
          {error && <span className="error">{error}</span>}
        </>
      )}
      {!status.installed && <span className="muted small">Claude Code downloads itself the first time a run starts (about 100 MB).</span>}
    </section>
  )
}
