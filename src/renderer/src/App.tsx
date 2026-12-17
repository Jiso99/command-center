import { useCallback, useEffect, useRef, useState } from 'react'
import type { Briefing } from '../../shared/briefing'
import type { UpdateStatus } from '../../shared/protocol'
import type { RunRecord } from '../../shared/runs'
import { isActive } from '../../shared/runs'
import { Capture } from './parts/Capture'
import { ChatPanel, type ChatOpen } from './parts/Chat'
import { RunPanel, RunSheet, type Delegation } from './parts/Runs'
import { api, Levels, Orb, type HoldHandlers } from './parts/common'
import { useVoice, type Voice } from './voice/useVoice'
import { BriefingView } from './views/Briefing'
import { IdeasView } from './views/Ideas'
import { ProjectsView } from './views/Projects'
import { ProjectView } from './views/ProjectView'
import { RunsView } from './views/RunsView'
import { SettingsView } from './views/Settings'
import { SetupView } from './views/Setup'

type View =
  | { name: 'briefing' }
  | { name: 'projects' }
  | { name: 'project'; id: string }
  | { name: 'ideas' }
  | { name: 'runs' }
  | { name: 'setup'; firstRun: boolean }
  | { name: 'settings' }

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
  const [captureText, setCaptureText] = useState('')
  const [toast, setToast] = useState<string | null>(null)
  const voice = useVoice()
  const [runs, setRuns] = useState<RunRecord[]>([])
  const [delegating, setDelegating] = useState<Delegation | null>(null)
  const [watching, setWatching] = useState<string | null>(null)
  const [chat, setChat] = useState<ChatOpen | null>(null)
  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  const [listening, setListening] = useState(false)
  const holdTimer = useRef<number | null>(null)
  const holding = useRef(false)
  const starting = useRef<Promise<void> | null>(null)

  const openCapture = useCallback((text = '') => {
    setCaptureText(text)
    setCapturing(true)
  }, [])

  /** Press: a short tap types, holding for a moment talks. */
  const pressStart = useCallback(() => {
    if (holding.current) return
    holding.current = true
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null
      setListening(true)
      starting.current = voice.start()
    }, 250)
  }, [voice])

  const pressEnd = useCallback(async () => {
    if (!holding.current) return
    holding.current = false
    if (holdTimer.current !== null) {
      clearTimeout(holdTimer.current)
      holdTimer.current = null
      openCapture('')
      return
    }
    await starting.current
    const text = await voice.stop()
    setListening(false)
    if (text) openCapture(text)
    else setToast(voice.takeError() ?? "Didn't catch anything. Hold a little longer while you talk.")
  }, [voice, openCapture])

  const hold: HoldHandlers = {
    onPointerDown: (e) => {
      if (e.button !== 0) return
      ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
      pressStart()
    },
    onPointerUp: () => void pressEnd(),
    onPointerLeave: () => undefined,
    onKeyDown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        openCapture('')
      }
    }
  }

  const refresh = useCallback(async () => {
    try {
      setBriefing(await api().getBriefing())
      setVersion((v) => v + 1)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [])

  useEffect(() => {
    // Without a graphics chip, moving glows cost a whole processor core: keep them still.
    void api()
      .smoothMotion()
      .then((smooth) => document.documentElement.classList.toggle('calm', !smooth))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    void api()
      .setupState()
      .then((s) => setView(s.projectCount === 0 ? { name: 'setup', firstRun: true } : { name: 'briefing' }))
    void refresh()
    const off = api().onChanged(() => void refresh())
    void api()
      .runs()
      .then(setRuns)
      .catch(() => undefined)
    const offCapture = api().onCaptureRequest(() => openCapture(''))
    void api()
      .updateStatus()
      .then(setUpdate)
      .catch(() => undefined)
    const offUpdate = api().onUpdate(setUpdate)
    const offRun = api().onRun((run) => {
      setRuns((list) => [run, ...list.filter((r) => r.id !== run.id)].sort((a, b) => b.startedAt.localeCompare(a.startedAt)))
      if (!isActive(run)) void refresh()
    })
    // Keep the clock and due labels current.
    const timer = setInterval(() => void refresh(), 60_000)
    return () => {
      off()
      offRun()
      offCapture()
      offUpdate()
      clearInterval(timer)
    }
  }, [refresh])

  // Space anywhere (when not typing): tap to type, hold to talk.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || typing() || capturing || delegating || watching || chat) return
      e.preventDefault()
      if (!e.repeat) pressStart()
    }
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !holding.current) return
      e.preventDefault()
      void pressEnd()
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [capturing, delegating, watching, chat, pressStart, pressEnd])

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

  const tab = (name: 'briefing' | 'projects' | 'ideas' | 'runs', label: string, count?: number) => {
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
              {tab('runs', "Claude's work", runs.filter(isActive).length)}
            </div>
            <div className="inline">
              <button className={`talk${voice.status === 'listening' ? ' on' : ''}`} aria-label="Hold to talk, or click to type" {...hold}>
                <Levels levels={voice.status === 'listening' ? voice.levels : undefined} />
                {talkLabel(voice)}
              </button>
              <button className="small-btn claude-btn" onClick={() => setChat({ projectId: view.name === 'project' ? view.id : undefined })}>
                Ask Claude
              </button>
              <button
                className={`small-btn${view.name === 'settings' ? ' on' : ''}`}
                aria-current={view.name === 'settings' ? 'page' : undefined}
                onClick={() => go({ name: 'settings' })}
              >
                Settings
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

          {update?.state === 'ready' && (
            <div className="banner info" role="region" aria-label="Update ready">
              <span>
                <span className="label accent">UPDATE READY</span> Version {update.latest} is downloaded and checked. Your projects and settings stay as
                they are.
              </span>
              <button className="primary sm" onClick={() => guard(() => api().installUpdate())}>
                Restart to update
              </button>
            </div>
          )}

          {runs
            .filter((r) => r.status === 'waiting' && r.id !== watching)
            .map((r) => (
              <div key={r.id} className="banner ask" role="alert">
                <span>
                  <span className="label amber">CLAUDE IS ASKING</span> {r.approval?.summary ?? r.goal}
                </span>
                <button className="small-btn amber-fill" onClick={() => setWatching(r.id)}>
                  Review
                </button>
              </div>
            ))}

          {view.name === 'briefing' && (
            <BriefingView
              b={briefing}
              act={{
                done: (p, c) => guard(() => api().markDone(p, c)),
                pushBack: (i) => guard(() => api().pushBack(i.projectId, i.commitmentId)),
                resolve: (r) => guard(() => api().resolveNeed(r.projectId, r.itemId)),
                open: (id) => go({ name: 'project', id }),
                hold,
                setup: () => go({ name: 'setup', firstRun: false }),
                delegate: (i) => setDelegating({ projectId: i.projectId, projectName: i.projectName, commitmentId: i.commitmentId, goal: i.title })
              }}
            />
          )}
          {view.name === 'projects' && <ProjectsView version={version} open={(id) => go({ name: 'project', id })} setup={() => go({ name: 'setup', firstRun: false })} />}
          {view.name === 'project' && <ProjectView id={view.id} version={version} back={() => go({ name: 'projects' })} onError={setError} delegate={setDelegating} ask={setChat} />}
          {view.name === 'runs' && <RunsView runs={runs} open={setWatching} />}
          {view.name === 'ideas' && <IdeasView version={version} capture={() => openCapture('')} onError={setError} />}
          {view.name === 'settings' && (
            <SettingsView version={version} setup={() => go({ name: 'setup', firstRun: false })} open={(id) => go({ name: 'project', id })} onError={setError} />
          )}
          {view.name === 'setup' && <SetupView firstRun={view.firstRun} done={finishSetup} />}
        </main>
      )}
      {listening && <Listening voice={voice} />}
      {delegating && (
        <RunSheet
          task={delegating}
          close={() => setDelegating(null)}
          started={(run) => {
            setDelegating(null)
            setRuns((list) => (list.some((r) => r.id === run.id) ? list : [run, ...list]))
            setWatching(run.id)
          }}
        />
      )}
      {watching && runs.find((r) => r.id === watching) && (
        <RunPanel
          run={runs.find((r) => r.id === watching)!}
          close={() => setWatching(null)}
          started={(run) => {
            setRuns((list) => (list.some((r) => r.id === run.id) ? list : [run, ...list]))
            setWatching(run.id)
          }}
        />
      )}
      {chat && (
        <ChatPanel
          open={chat}
          close={() => setChat(null)}
          showRun={(id) => {
            setChat(null)
            void api()
              .runs()
              .then((list) => {
                setRuns(list)
                setWatching(id)
              })
          }}
        />
      )}
      {capturing && <Capture initialText={captureText} voice={voice} close={() => setCapturing(false)} saved={setToast} />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}

function talkLabel(v: Voice): string {
  if (v.status === 'listening') return 'LISTENING'
  if (v.status === 'thinking') return 'WRITING IT DOWN'
  if (!v.modelReady && v.error) return 'VOICE UNAVAILABLE · CLICK TO TYPE'
  if (!v.modelReady && v.modelPercent !== null) return `VOICE GETTING READY ${v.modelPercent}%`
  return 'HOLD SPACE TO TALK'
}

function Listening({ voice }: { voice: Voice }) {
  const heading =
    voice.status === 'thinking'
      ? voice.modelReady
        ? 'Writing it down…'
        : `Getting voice ready, first time only… ${voice.modelPercent ?? 0}%`
      : voice.status === 'error'
        ? 'Voice hit a problem'
        : 'Listening…'
  return (
    <div className="overlay listen" role="dialog" aria-label="Listening">
      <div className="listen-box">
        <Orb hold={{ onPointerDown: () => undefined, onPointerUp: () => undefined, onPointerLeave: () => undefined, onKeyDown: () => undefined }} live />
        <span className="hero" style={{ fontSize: 28 }}>
          {heading}
        </span>
        {voice.status === 'listening' && (
          <span className="talk-levels">
            <Levels levels={voice.levels} />
          </span>
        )}
        <span className="muted">
          {voice.status === 'error' ? voice.error : 'Let go when you are done. It stays on this computer.'}
        </span>
      </div>
    </div>
  )
}
