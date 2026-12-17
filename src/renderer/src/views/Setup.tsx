import { useEffect, useState } from 'react'
import type { Candidate, DiscoverResult, GithubStatus, SetupState } from '../../../shared/protocol'
import { withClaudeProjects } from '../../../shared/candidates'
import { api } from '../parts/common'

function ago(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 60) return `${days} days ago`
  return `${Math.round(days / 30)} months ago`
}

export function SetupView({ done, firstRun }: { done: () => void; firstRun: boolean }) {
  const [gh, setGh] = useState<GithubStatus | null>(null)
  const [state, setState] = useState<SetupState | null>(null)
  const [token, setToken] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scan, setScan] = useState<DiscoverResult | null>(null)
  const [scanning, setScanning] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [archive, setArchive] = useState(true)
  const [importing, setImporting] = useState(false)
  const [exported, setExported] = useState<Candidate[]>([])
  const [exportNote, setExportNote] = useState<string | null>(null)
  const [reading, setReading] = useState(false)

  const pickExport = async () => {
    setReading(true)
    setError(null)
    try {
      const r = await api().importClaudeExport()
      if (r.canceled) return
      setExported(r.candidates)
      setPicked((prev) => new Set([...prev, ...r.candidates.filter((c) => c.suggested).map((c) => c.key)]))
      const parts = [`${r.candidates.length} Claude ${r.candidates.length === 1 ? 'Project' : 'Projects'} found.`]
      if (r.refreshed) parts.push(`${r.refreshed} you already have ${r.refreshed === 1 ? 'was' : 'were'} brought up to date.`)
      setExportNote(parts.join(' '))
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setReading(false)
    }
  }

  const all: Candidate[] = withClaudeProjects(scan?.candidates ?? [], exported)
  const count = all.filter((c) => picked.has(c.key)).length

  const runScan = async () => {
    setScanning(true)
    try {
      const r = await api().discover()
      setScan(r)
      setPicked(new Set(r.candidates.filter((c) => c.suggested).map((c) => c.key)))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => {
    void api().githubStatus().then(setGh)
    void api().setupState().then(setState)
    void runScan()
  }, [])

  const connect = async () => {
    setConnecting(true)
    setError(null)
    try {
      setGh(await api().connectGithub(token))
      setToken('')
      await runScan()
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setConnecting(false)
    }
  }

  const doImport = async () => {
    setImporting(true)
    try {
      const picks: Candidate[] = all.filter((c) => picked.has(c.key))
      await api().importProjects(picks, Boolean(state?.isSample) && archive)
      done()
    } catch (e) {
      setError((e as Error).message)
      setImporting(false)
    }
  }

  const toggle = (key: string) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  return (
    <>
      <header className="stack tight">
        <span className="label accent">SETUP</span>
        <h1 style={{ fontSize: 30 }}>{firstRun ? "Let's find your work." : 'Find more projects'}</h1>
        <span className="soft" style={{ fontSize: 16 }}>
          The app looks at your GitHub, the Claude Code sessions on this computer, and your Claude Projects. You only tick what matters.
        </span>
      </header>

      <div className="row">
        <section className="card col" data-testid="github-card">
          <h2 className="label muted">GITHUB</h2>
          {gh?.connected ? (
            <div className="stack tight">
              <span>
                <span className="green">Connected</span>
                {gh.login ? (
                  <>
                    {' '}
                    as <span className="strong">{gh.login}</span>
                  </>
                ) : null}
                .
              </span>
              <div>
                <button className="link" onClick={() => void api().disconnectGithub().then(() => setGh({ connected: false }))}>
                  Disconnect
                </button>
              </div>
            </div>
          ) : (
            <div className="stack">
              <ol className="steps soft small">
                <li>
                  <span>
                    <button className="link small" onClick={() => void api().openGithubTokenPage()}>
                      Open GitHub's token page
                    </button>{' '}
                    (everything is filled in, and the token can only read).
                  </span>
                </li>
                <li>Under Repository access, choose All repositories.</li>
                <li>Click Generate token, copy it, and paste it here.</li>
              </ol>
              <form
                className="form-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  void connect()
                }}
              >
                <input className="field grow" type="password" placeholder="Paste the token" aria-label="GitHub token" value={token} onChange={(e) => setToken(e.target.value)} />
                <button className="primary sm" type="submit" disabled={!token.trim() || connecting}>
                  {connecting ? 'Checking…' : 'Connect'}
                </button>
              </form>
              <span className="muted small">The token is locked in this computer's keychain. It is never written to your data folder.</span>
            </div>
          )}
        </section>
        <section className="card col">
          <h2 className="label muted">CLAUDE CODE ON THIS COMPUTER</h2>
          <span className="soft">
            {scan
              ? `${scan.candidates.filter((c) => c.sources.includes('claude-code')).length} project folders found in your Claude Code history.`
              : 'Looking…'}
          </span>
          <span className="muted small">Read only. Nothing in those folders is changed.</span>
        </section>
      </div>

      <section className="card stack" data-testid="claude-projects-card">
        <h2 className="label muted">YOUR CLAUDE PROJECTS</h2>
        <span className="soft">
          Claude doesn't let other apps read your Projects directly, so this uses Claude's own data export. It takes a couple of minutes, once.
        </span>
        <ol className="steps soft small">
          <li>
            <span>
              <button className="link small" onClick={() => void api().openClaudeExportPage()}>
                Open Claude's privacy settings
              </button>{' '}
              and click Export data.
            </span>
          </li>
          <li>Claude emails you a download link within a few minutes. Download the file (the link works for 24 hours).</li>
          <li>
            <span>
              <button className="small-btn" onClick={() => void pickExport()} disabled={reading}>
                {reading ? 'Reading…' : 'Pick the downloaded file'}
              </button>
            </span>
          </li>
        </ol>
        {exportNote && (
          <span className="green small" role="status">
            {exportNote}
          </span>
        )}
        <span className="muted small">Only your Projects' names, descriptions and what Claude remembers about them are read. Your chats are left alone.</span>
      </section>

      {error && (
        <div className="banner warn" role="alert">
          {error}
        </div>
      )}
      {scan?.githubError && <div className="banner warn">{scan.githubError}</div>}

      <section className="card stack" data-testid="candidates">
        <div className="split" style={{ alignItems: 'center' }}>
          <h2 className="label muted">FOUND · {all.length}</h2>
          <button className="link small" onClick={() => void runScan()} disabled={scanning}>
            {scanning ? 'Scanning…' : 'Scan again'}
          </button>
        </div>
        {scan && all.length === 0 && (
          <span className="muted">Nothing found yet. Connect GitHub above, or add projects by hand from the Projects page.</span>
        )}
        <div className="setup-list">
          {all.map((c) => (
            <label key={c.key} className="cand">
              <input type="checkbox" checked={picked.has(c.key)} onChange={() => toggle(c.key)} />
              <span className="stack none" style={{ flex: 1, minWidth: 0 }}>
                <span className="strong">{c.name}</span>
                <span className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {c.existingName ? `Adds to your ${c.existingName} project · ` : ''}
                  {[c.github, c.folder, c.description].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="chips">
                {c.sources.map((s) => (
                  <span key={s} className={`chip ${s === 'github' ? 'accent' : s === 'claude-project' ? 'violet' : ''}`}>
                    {s === 'github' ? 'GITHUB' : s === 'claude-project' ? 'CLAUDE PROJECT' : 'CLAUDE CODE'}
                  </span>
                ))}
              </span>
              <span className="muted small" style={{ width: 110, textAlign: 'right' }}>
                {ago(c.lastActive)}
              </span>
            </label>
          ))}
        </div>
        {state?.isSample && (
          <label className="inline small soft">
            <input type="checkbox" checked={archive} onChange={(e) => setArchive(e.target.checked)} /> Put the sample projects away (they are kept in the data folder, not deleted)
          </label>
        )}
        <div className="inline">
          <button className="primary" disabled={count === 0 || importing} onClick={() => void doImport()}>
            {importing ? 'Adding…' : `Add ${count} ${count === 1 ? 'project' : 'projects'}`}
          </button>
          {firstRun && state?.projectCount === 0 && (
            <button className="ghost" onClick={() => void api().seedSample().then(done)}>
              Show me sample data first
            </button>
          )}
          {!firstRun && (
            <button className="ghost" onClick={done}>
              Cancel
            </button>
          )}
        </div>
      </section>
    </>
  )
}
