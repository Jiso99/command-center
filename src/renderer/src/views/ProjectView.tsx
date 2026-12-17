import type { Delegation } from '../parts/Runs'
import { useEffect, useState } from 'react'
import type { PlanItem } from '../../../shared/briefing'
import type { ProjectDetail } from '../../../shared/projects'
import { api, Bar, COLORS } from '../parts/common'

export function ProjectView({
  id,
  version,
  back,
  onError,
  delegate
}: {
  id: string
  version: number
  back: () => void
  onError: (m: string) => void
  delegate: (d: Delegation) => void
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

      <div className="row">
        <section className="card col" data-testid="col-now">
          <h2 className="label accent">NOW</h2>
          {p.nowItem ? <TaskRow item={p.nowItem} big onError={onError} /> : <span className="muted">No open tasks.</span>}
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
