import { useEffect, useState } from 'react'
import type { ProjectSummary } from '../../../shared/projects'
import type { IdeaRow } from '../../../shared/protocol'
import { api } from '../parts/common'

export function IdeasView({ version, capture, onError }: { version: number; capture: () => void; onError: (m: string) => void }) {
  const [ideas, setIdeas] = useState<IdeaRow[] | null>(null)
  const [projects, setProjects] = useState<ProjectSummary[]>([])

  useEffect(() => {
    void api().ideas().then(setIdeas)
    void api().projects().then((p) => setProjects(p.filter((x) => x.status === 'active')))
  }, [version])

  if (!ideas) return <div className="muted">Loading ideas…</div>
  const parked = ideas.filter((i) => i.status === 'parked')
  const promoted = ideas.filter((i) => i.status === 'promoted')

  return (
    <>
      <header className="proj-head">
        <div className="stack tight">
          <span className="label violet">IDEA LAB · {parked.length} PARKED</span>
          <h1>Ideas wait here</h1>
          <span className="muted">New ideas never push today's plan around. Turn one into a task when it earns it.</span>
        </div>
        <button className="primary sm" onClick={capture}>
          Capture an idea
        </button>
      </header>
      {parked.length === 0 && (
        <div className="card muted">
          Nothing parked. Press <span className="mono accent">SPACE</span> anywhere to capture a thought.
        </div>
      )}
      <ul className="stack" data-testid="ideas">
        {parked.map((i) => (
          <IdeaCard key={i.id} idea={i} projects={projects} onError={onError} />
        ))}
      </ul>
      {promoted.length > 0 && (
        <>
          <span className="label muted">TURNED INTO TASKS</span>
          <ul className="stack">
            {promoted.map((i) => (
              <li key={i.id} className="card small">
                <span className="muted">{i.projectName ?? 'A project'} · </span>
                {i.text}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

function IdeaCard({ idea, projects, onError }: { idea: IdeaRow; projects: ProjectSummary[]; onError: (m: string) => void }) {
  const [target, setTarget] = useState(idea.projectId ?? projects[0]?.id ?? '')
  return (
    <li className="card stack" data-testid="idea">
      <span style={{ fontSize: 17 }}>{idea.text}</span>
      <span className="muted small">
        {idea.at.replace('T', ' at ')}
        {idea.projectName ? ` · for ${idea.projectName}` : ''}
      </span>
      <div className="form-row">
        <select className="field" aria-label="Project for this idea" value={target} onChange={(e) => setTarget(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button className="small-btn" disabled={!target} onClick={() => void api().promoteIdea(idea.id, target).catch((e: Error) => onError(e.message))}>
          Make it a task
        </button>
        <button className="small-btn" onClick={() => void api().setIdeaStatus(idea.id, 'archived').catch((e: Error) => onError(e.message))}>
          Let it go
        </button>
      </div>
    </li>
  )
}
