import { useCallback, useEffect, useState } from 'react'
import type { Briefing } from '../../shared/briefing'
import { Capture } from './parts/Capture'
import { api, Levels } from './parts/common'
import { BriefingView } from './views/Briefing'
import { IdeasView } from './views/Ideas'
import { ProjectsView } from './views/Projects'
import { ProjectView } from './views/ProjectView'
import { SetupView } from './views/Setup'

type View = { name: 'briefing' } | { name: 'projects' } | { name: 'project'; id: string } | { name: 'ideas' } | { name: 'setup'; firstRun: boolean }

/** True when the person is typing somewhere, so Space should type a space. */
function typing(): boolean {
  const el = document.activeElement
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable
}

export function App() {
  const [view, setView] = useState<View | null>(null)
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setBriefing(await api().getBriefing())
      setVersion((v) => v + 1)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [])

  useEffect(() => {
    void api()
      .setupState()
      .then((s) => setView(s.projectCount === 0 ? { name: 'setup', firstRun: true } : { name: 'briefing' }))
    void refresh()
    const off = api().onChanged(() => void refresh())
    // Keep the clock and due labels current.
    const timer = setInterval(() => void refresh(), 60_000)
    return () => {
      off()
      clearInterval(timer)
    }
  }, [refresh])

  // Space anywhere (when not typing) opens capture.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !typing() && !capturing) {
        const target = e.target as HTMLElement | null
        if (target?.tagName === 'BUTTON') return
        e.preventDefault()
        setCapturing(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [capturing])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  const guard = (fn: () => Promise<unknown>) => {
    void fn().catch((err: Error) => setError(err.message))
  }

  const go = (v: View) => {
    setError(null)
    setView(v)
    window.scrollTo(0, 0)
  }

  const finishSetup = () => {
    void refresh()
    go({ name: 'briefing' })
  }

  const tab = (name: 'briefing' | 'projects' | 'ideas', label: string, count?: number) => {
    const on = view?.name === name || (name === 'projects' && view?.name === 'project')
    return (
      <button className={`tab${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} onClick={() => go({ name } as View)}>
        {label}
        {count ? <span className="count">{count}</span> : null}
      </button>
    )
  }

  return (
    <div className="world">
      <div className="dots" aria-hidden="true" />
      <div className="blob" aria-hidden="true" />
      <div className="blob2" aria-hidden="true" />
      {!view || !briefing ? (
        <div className="loading">{error ? `Could not load: ${error}` : 'Loading your briefing…'}</div>
      ) : (
        <main className="page">
          <nav className="topbar" aria-label="Main">
            <div className="tabs">
              {tab('briefing', 'Briefing')}
              {tab('projects', 'Projects', briefing.needsYou.length)}
              {tab('ideas', 'Idea Lab')}
            </div>
            <div className="inline">
              <button className="talk" onClick={() => setCapturing(true)} aria-label="Capture a thought (Space)">
                <Levels />
                SPACE TO CAPTURE
              </button>
              <button className="small-btn" onClick={() => void api().openDataFolder()} title="Open the data folder">
                Data folder
              </button>
            </div>
          </nav>

          {error && (
            <div className="banner warn" role="alert">
              <span>Something went wrong: {error}</span>
              <button className="small-btn" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          )}

          {view.name === 'briefing' && (
            <BriefingView
              b={briefing}
              act={{
                done: (p, c) => guard(() => api().markDone(p, c)),
                pushBack: (i) => guard(() => api().pushBack(i.projectId, i.commitmentId)),
                resolve: (r) => guard(() => api().resolveNeed(r.projectId, r.itemId)),
                open: (id) => go({ name: 'project', id }),
                capture: () => setCapturing(true),
                setup: () => go({ name: 'setup', firstRun: false })
              }}
            />
          )}
          {view.name === 'projects' && <ProjectsView version={version} open={(id) => go({ name: 'project', id })} setup={() => go({ name: 'setup', firstRun: false })} />}
          {view.name === 'project' && <ProjectView id={view.id} version={version} back={() => go({ name: 'projects' })} onError={setError} />}
          {view.name === 'ideas' && <IdeasView version={version} capture={() => setCapturing(true)} onError={setError} />}
          {view.name === 'setup' && <SetupView firstRun={view.firstRun} done={finishSetup} />}
        </main>
      )}
      {capturing && <Capture close={() => setCapturing(false)} saved={setToast} />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
