import type { Delegation } from '../parts/Runs'
import type { ChatOpen } from '../parts/Chat'
import type { NextStep } from '../../../shared/brain'
import { useEffect, useState } from 'react'
import type { PlanItem } from '../../../shared/briefing'
import type { ProjectDetail } from '../../../shared/projects'
import { api, Bar, COLORS } from '../parts/common'

export function ProjectView({
  id,
  version,
  back,
  onError,
  delegate,
  ask
}: {
  id: string
  version: number
  back: () => void
  onError: (m: string) => void
  delegate: (d: Delegation) => void
  ask: (o: ChatOpen) => void
}) {
  const [p, setP] = useState<ProjectDetail | null | undefined>(undefined)
  const [progress, setProgress] = useState(0)
  const [editingStep, setEditingStep] = useState(false)
  const [step, setStep] = useState('')

  useEffect(() => {
    void api()
      .project(id)
      .then((d) => {
        setP(d)
        if (d) {
          setProgress(d.progress)
          setStep(d.nextStep ?? '')
        }
      })
  }, [id, version])

  const run = (fn: () => Promise<unknown>) => () => void fn().catch((e: Error) => onError(e.message))

  if (p === undefined) return <div className="muted">Loading…</div>
  if (p === null)
    return (
      <div className="stack">
        <button className="back self-start" onClick={back}>
          ← PROJECTS
        </button>
        <span className="muted">This project no longer exists.</span>
      </div>
    )

  const color = COLORS[p.color]
  return (
    <>
      <button className="back self-start" onClick={back}>
        ← PROJECTS
      </button>
      <header className="proj-head">
        <div className="stack tight" style={{ minWidth: 0, flex: '1 1 400px' }}>
          <div className="chips">
            {p.almostThere && <span className="chip green">ALMOST THERE</span>}
            {p.cold && <span className="chip">GOING COLD</span>}
            {p.status !== 'active' && <span className="chip">{p.status === 'done' ? 'FINISHED' : 'SHELVED'}</span>}
            {p.github && <span className="chip accent">{p.github}</span>}
            {p.sample && <span className="chip">SAMPLE</span>}
          </div>
          <h1>{p.name}</h1>
          <span className="muted small">
            {p.lastWorked ? `Last worked ${p.lastWorked}` : 'Not started yet'}
            {p.folder ? ` · ${p.folder}` : ''}
          </span>
        </div>
        <span className="big-pct" style={{ color, fontSize: 88 }} data-testid="project-pct">
          {progress}
          <small>%</small>
        </span>
      </header>

      <section className="card stack">
        <div className="slider-row">
          <span className="label muted">OVERALL</span>
          <input
            className="slider"
            type="range"
            min={0}
            max={100}
            step={5}
            value={progress}
            aria-label="Overall progress"
            onChange={(e) => setProgress(Number(e.target.value))}
            onPointerUp={run(() => api().updateProject(p.id, { progress }))}
            onKeyUp={run(() => api().updateProject(p.id, { progress }))}
          />
        </div>
        <div className="inline">
          {p.status === 'active' ? (
            <>
              <button className="primary sm" onClick={run(() => api().updateProject(p.id, { status: 'done', progress: 100 }))}>
                It's 100% done
              </button>
              <button className="small-btn" onClick={run(() => api().updateProject(p.id, { status: 'shelved' }))}>
                Shelve for now
              </button>
            </>
          ) : (
            <button className="small-btn" onClick={run(() => api().updateProject(p.id, { status: 'active' }))}>
              Bring it back
            </button>
          )}
        </div>
      </section>

      <TellClaude projectId={p.id} projectName={p.name} ask={ask} />
      <Suggestions project={p} version={version} delegate={delegate} onError={onError} />

      <div className="row">
        <section className="card col" data-testid="col-now">
          <h2 className="label accent">NOW</h2>
          {p.nowItem ? <TaskRow item={p.nowItem} big onError={onError} /> : <span className="muted">No open tasks. Claude's suggestions are above.</span>}
          {(p.nowItem || p.nextStep) && (
            <button
              className="small-btn claude-btn self-start"
              onClick={() =>
                delegate({ projectId: p.id, projectName: p.name, commitmentId: p.nowItem?.commitmentId, goal: p.nowItem?.title ?? p.nextStep ?? '' })
              }
            >
              Let Claude handle it
            </button>
          )}
          <div className="stack tight">
            <span className="label muted">NEXT STEP</span>
            {editingStep ? (
              <form
                className="form-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  setEditingStep(false)
                  run(() => api().updateProject(p.id, { nextStep: step.trim() }))()
                }}
              >
                <input className="field grow" autoFocus aria-label="Next step" value={step} onChange={(e) => setStep(e.target.value)} />
                <button className="primary sm" type="submit">
                  Save
                </button>
              </form>
            ) : (
              <button className="link self-start" style={{ color: 'var(--soft)', textAlign: 'left' }} onClick={() => setEditingStep(true)}>
                {p.nextStep || 'Set the next step'}
              </button>
            )}
          </div>
        </section>

        <section className="card col" data-testid="col-next">
          <h2 className="label muted">NEXT · {p.next.length}</h2>
          <ul className="list">
            {p.next.map((i) => (
              <li key={i.commitmentId}>
                <TaskRow item={i} onError={onError} />
              </li>
            ))}
          </ul>
          <AddTask projectId={p.id} onError={onError} />
        </section>
      </div>

      <div className="row">
        <section className="card col" data-testid="col-needs">
          <h2 className={`label ${p.needsYou.length ? 'amber' : 'muted'}`}>NEEDS YOU · {p.needsYou.length}</h2>
          {p.needsYou.length === 0 && <span className="muted">Nothing is waiting on you here.</span>}
          {p.needsYou.map((n) => (
            <div key={n.itemId} className="stack">
              <span>{n.question}</span>
              <div>
                <button className="small-btn amber-fill" onClick={run(() => api().resolveNeed(p.id, n.itemId))}>
                  Done
                </button>
              </div>
            </div>
          ))}
        </section>
        <section className="card col" data-testid="col-done">
          <h2 className="label green">DONE</h2>
          {p.done.length === 0 && <span className="muted">Nothing logged yet.</span>}
          <ul className="list">
            {p.done.map((d, idx) => (
              <li key={idx} className="stack none">
                <span className="mono small green">{d.when.toUpperCase()}</span>
                <span>{d.text}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  )
}

function TaskRow({ item, big, onError }: { item: PlanItem; big?: boolean; onError: (m: string) => void }) {
  const [pct, setPct] = useState(item.progress ?? 0)
  useEffect(() => setPct(item.progress ?? 0), [item.progress])
  const save = () => void api().setProgress(item.projectId, item.commitmentId, pct).catch((e: Error) => onError(e.message))
  return (
    <div className="task">
      <button className="check" aria-label={`Mark "${item.title}" done`} onClick={() => void api().markDone(item.projectId, item.commitmentId).catch((e: Error) => onError(e.message))} />
      <div className="task-body">
        <div className="task-title">
          <span className="strong" style={big ? { fontSize: 22 } : undefined}>
            {item.title}
          </span>
          <span className="pct">{pct}%</span>
        </div>
        <input
          className="slider"
          type="range"
          min={0}
          max={100}
          step={5}
          value={pct}
          aria-label={`Progress on ${item.title}`}
          onChange={(e) => setPct(Number(e.target.value))}
          onPointerUp={save}
          onKeyUp={save}
        />
        {item.detail && <span className={item.overdue ? 'amber small' : 'muted small'}>{item.detail}</span>}
      </div>
    </div>
  )
}

function AddTask({ projectId, onError }: { projectId: string; onError: (m: string) => void }) {
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [mins, setMins] = useState('')
  return (
    <form
      className="stack tight"
      onSubmit={(e) => {
        e.preventDefault()
        if (!title.trim()) return
        void api()
          .addCommitment(projectId, title.trim(), due || undefined, mins ? Number(mins) : undefined)
          .then(() => {
            setTitle('')
            setDue('')
            setMins('')
          })
          .catch((err: Error) => onError(err.message))
      }}
    >
      <span className="label muted">ADD A TASK</span>
      <input className="field" placeholder="What needs doing?" aria-label="New task" value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="form-row">
        <input className="field grow" type="date" aria-label="Due date" value={due} onChange={(e) => setDue(e.target.value)} />
        <select className="field" aria-label="How long" value={mins} onChange={(e) => setMins(e.target.value)}>
          <option value="">How long?</option>
          <option value="15">15 minutes</option>
          <option value="30">30 minutes</option>
          <option value="60">1 hour</option>
          <option value="120">2 hours</option>
          <option value="240">Half a day</option>
        </select>
        <button className="primary sm" type="submit" disabled={!title.trim()}>
          Add
        </button>
      </div>
    </form>
  )
}

/** A chat box on the project: say what you want, and Claude takes it from there. */
function TellClaude({ projectId, projectName, ask }: { projectId: string; projectName: string; ask: (o: ChatOpen) => void }) {
  const [text, setText] = useState('')
  return (
    <form
      className="card tell-claude"
      onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim()) return
        ask({ projectId, projectName, say: text.trim() })
        setText('')
      }}
    >
      <input
        className="field grow"
        aria-label={`Tell Claude about ${projectName}`}
        placeholder={`Tell Claude what you want for ${projectName}, or ask what's been done…`}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button className="primary sm" type="submit" disabled={!text.trim()}>
        Send
      </button>
    </form>
  )
}

/** Claude's recommended next steps, refreshed when the project changes. */
function Suggestions({
  project,
  version,
  delegate,
  onError
}: {
  project: ProjectDetail
  version: number
  delegate: (d: Delegation) => void
  onError: (m: string) => void
}) {
  const [steps, setSteps] = useState<NextStep[]>(project.steps)
  const [state, setState] = useState<'idle' | 'thinking' | 'error'>('idle')
  const [problem, setProblem] = useState('')
  const [added, setAdded] = useState<Set<string>>(new Set())

  const load = (force: boolean) => {
    setState('thinking')
    void api()
      .brief(project.id, force)
      .then((b) => {
        setSteps(b.steps)
        setState('idle')
      })
      .catch((e: Error) => {
        setProblem(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
        setState('error')
      })
  }
  useEffect(() => {
    if (project.sample) return
    load(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, version])

  if (project.sample) return null
  return (
    <section className="card stack" data-testid="suggestions" aria-label="Claude suggests">
      <div className="split" style={{ alignItems: 'center' }}>
        <h2 className="label accent">
          CLAUDE SUGGESTS {state === 'thinking' && <span className="spinner" aria-hidden="true" style={{ marginLeft: 8 }} />}
        </h2>
        <button className="small-btn" onClick={() => load(true)} disabled={state === 'thinking'}>
          Think again
        </button>
      </div>
      {steps.length === 0 && state === 'thinking' && <span className="muted">Claude is looking at this project…</span>}
      {state === 'error' && <span className="amber small">{problem}</span>}
      <ol className="steps-list">
        {steps.map((s) => (
          <li key={s.title} className="suggestion">
            <div className="stack none" style={{ minWidth: 0, flex: 1 }}>
              <span className="strong">{s.title}</span>
              <span className="muted small">
                {s.why}
                {s.minutes ? ` · about ${s.minutes} min` : ''}
              </span>
            </div>
            <div className="inline">
              <button
                className="small-btn"
                disabled={added.has(s.title)}
                onClick={() =>
                  void api()
                    .addCommitment(project.id, s.title, undefined, s.minutes)
                    .then(() => setAdded((a) => new Set(a).add(s.title)))
                    .catch((e: Error) => onError(e.message))
                }
              >
                {added.has(s.title) ? 'Added' : 'Add to plan'}
              </button>
              <button className="small-btn claude-btn" onClick={() => delegate({ projectId: project.id, projectName: project.name, goal: s.title, mode: 'propose' })}>
                Let Claude do it
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
