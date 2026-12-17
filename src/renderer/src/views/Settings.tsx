import { useEffect, useState } from 'react'
import type { GithubStatus, UpdateStatus } from '../../../shared/protocol'
import type { ProjectSummary } from '../../../shared/projects'
import { api } from '../parts/common'
import { SignIn } from './RunsView'

const clean = (e: unknown) => String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Settings: the project list (add, find, remove), connections, and app version. */
export function SettingsView({ version, setup, open, onError }: { version: number; setup: () => void; open: (id: string) => void; onError: (m: string) => void }) {
  const [list, setList] = useState<ProjectSummary[] | null>(null)
  const [name, setName] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [gh, setGh] = useState<GithubStatus | null>(null)
  const [update, setUpdate] = useState<UpdateStatus | null>(null)

  useEffect(() => {
    void api().projects().then(setList)
  }, [version])
  useEffect(() => {
    void api().githubStatus().then(setGh)
    void api().updateStatus().then(setUpdate)
    return api().onUpdate(setUpdate)
  }, [])

  const add = async () => {
    if (!name.trim()) return
    try {
      const id = await api().createProject(name.trim())
      setName('')
      open(id)
    } catch (e) {
      onError(clean(e))
    }
  }

  const remove = async (id: string) => {
    try {
      await api().removeProject(id)
      setConfirming(null)
      setList(await api().projects())
    } catch (e) {
      onError(clean(e))
    }
  }

  const check = async () => {
    try {
      setUpdate(await api().checkForUpdate())
    } catch (e) {
      onError(clean(e))
    }
  }

  return (
    <>
      <header className="stack tight">
        <span className="label accent">SETTINGS</span>
        <h1 style={{ fontSize: 30 }}>Your projects and connections</h1>
      </header>

      <section className="card stack" aria-label="Your projects">
        <div className="split" style={{ alignItems: 'center' }}>
          <h2 className="label muted">PROJECTS · {list?.length ?? 0}</h2>
          <button className="small-btn" onClick={setup}>
            Find or import projects
          </button>
        </div>
        <span className="muted small">Find or import looks at GitHub, Claude Code on this computer, and your Claude Projects.</span>
        <div className="setup-list">
          {list?.map((p) => (
            <div key={p.id} className="cand" data-testid="settings-project">
              <span className="stack none" style={{ flex: 1, minWidth: 0 }}>
                <span className="strong">{p.name}</span>
                <span className="muted small">
                  {[p.github && `GitHub ${p.github}`, p.fromClaude && 'Claude Project', !p.github && p.folder && 'Folder on this computer', p.sample && 'sample', p.status !== 'active' && p.status].filter(Boolean).join(' · ') ||
                    'Added by hand'}
                </span>
              </span>
              {confirming === p.id ? (
                <span className="inline">
                  <span className="soft small">Take it off the list? It's kept in the data folder.</span>
                  <button className="small-btn amber-fill" onClick={() => void remove(p.id)}>
                    Remove
                  </button>
                  <button className="small-btn" onClick={() => setConfirming(null)}>
                    Keep
                  </button>
                </span>
              ) : (
                <button className="link small" aria-label={`Remove ${p.name}`} onClick={() => setConfirming(p.id)}>
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
        <form
          className="form-row"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <input className="field grow" placeholder="Add a project by name" aria-label="New project name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="primary sm" type="submit" disabled={!name.trim()}>
            Add
          </button>
        </form>
      </section>

      <div className="row">
        <section className="card col" aria-label="GitHub">
          <h2 className="label muted">GITHUB</h2>
          {gh?.connected ? (
            <div className="split" style={{ alignItems: 'center' }}>
              <span>
                <span className="green">Connected</span>
                {gh.login ? ` as ${gh.login}` : ''}. New commits come in every 30 minutes.
              </span>
              <button className="small-btn" onClick={() => void api().disconnectGithub().then(() => setGh({ connected: false }))}>
                Disconnect
              </button>
            </div>
          ) : (
            <div className="split" style={{ alignItems: 'center' }}>
              <span className="muted">Not connected.</span>
              <button className="small-btn" onClick={setup}>
                Connect
              </button>
            </div>
          )}
        </section>
        <SignIn />
      </div>

      <section className="card stack" aria-label="This app">
        <h2 className="label muted">THIS APP</h2>
        <div className="split" style={{ alignItems: 'center' }}>
          <span data-testid="app-version">
            Version {update?.current ?? '…'}. {updateText(update)}
          </span>
          <span className="inline">
            <button className="small-btn" onClick={() => void check()} disabled={update?.state === 'checking' || update?.state === 'downloading'}>
              Check for updates
            </button>
            <button className="small-btn" onClick={() => void api().openDataFolder()}>
              Open data folder
            </button>
          </span>
        </div>
      </section>
    </>
  )
}

function updateText(u: UpdateStatus | null): string {
  switch (u?.state) {
    case 'checking':
      return 'Checking for a newer version…'
    case 'up-to-date':
      return "You're on the newest version."
    case 'downloading':
      return `Downloading version ${u.latest ?? ''}… ${u.percent ?? 0}%`
    case 'ready':
      return `Version ${u.latest} is ready. Use Restart to update at the top.`
    case 'no-token':
      return 'Connect GitHub to get updates.'
    case 'error':
      return u.message ?? 'Could not check for updates.'
    default:
      return 'Updates are checked on their own every few hours.'
  }
}
