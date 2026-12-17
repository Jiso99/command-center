import { useEffect, useState } from 'react'
import type { ProjectSummary } from '../../../shared/projects'
import { api, Bar, COLORS } from '../parts/common'

export function ProjectsView({ version, open, setup }: { version: number; open: (id: string) => void; setup: () => void }) {
  const [list, setList] = useState<ProjectSummary[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')

  useEffect(() => {
    void api().projects().then(setList)
  }, [version])

  const create = async () => {
    if (!name.trim()) return
    const id = await api().createProject(name.trim())
    setName('')
    setAdding(false)
    open(id)
  }

  if (!list) return <div className="muted">Loading projects…</div>
  const active = list.filter((p) => p.status === 'active')
  const rest = list.filter((p) => p.status !== 'active')

  return (
    <>
      <header className="proj-head">
        <div className="stack tight">
          <span className="label muted">PROJECTS · {active.length} ACTIVE</span>
          <h1>Everything you're moving</h1>
        </div>
        <div className="inline">
          <button className="small-btn" onClick={setup}>
            Find more projects
          </button>
          <button className="primary sm" onClick={() => setAdding(true)}>
            New project
          </button>
        </div>
      </header>

      {adding && (
        <form
          className="card form-row"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <input className="field grow" autoFocus placeholder="Project name" aria-label="Project name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="primary sm" type="submit">
            Create
          </button>
          <button className="small-btn" type="button" onClick={() => setAdding(false)}>
            Cancel
          </button>
        </form>
      )}

      {list.length === 0 && (
        <div className="card stack">
          <span className="strong">No projects yet.</span>
          <span className="muted">Let the app find them on GitHub and in your Claude Code history.</span>
          <div>
            <button className="primary sm" onClick={setup}>
              Find my projects
            </button>
          </div>
        </div>
      )}

      <div className="grid" data-testid="project-grid">
        {active.map((p) => (
          <ProjectCard key={p.id} p={p} open={open} />
        ))}
      </div>
      {rest.length > 0 && (
        <>
          <span className="label muted">SHELVED AND FINISHED</span>
          <div className="grid">
            {rest.map((p) => (
              <ProjectCard key={p.id} p={p} open={open} />
            ))}
          </div>
        </>
      )}
    </>
  )
}

function ProjectCard({ p, open }: { p: ProjectSummary; open: (id: string) => void }) {
  const cls = ['card', 'proj-card', p.almostThere ? 'almost' : '', p.cold ? 'cold' : '', p.status !== 'active' ? 'shelved' : ''].join(' ')
  return (
    <button className={cls} onClick={() => open(p.id)} data-testid="project-card" aria-label={`Open ${p.name}`}>
      <div className="split" style={{ alignItems: 'flex-start', width: '100%' }}>
        <div className="stack none" style={{ minWidth: 0 }}>
          <span className="name">{p.name}</span>
          <span className="muted small">{p.lastWorked ? `Last worked ${p.lastWorked}` : 'Not started'}</span>
        </div>
        <span className="pct-big" style={{ color: COLORS[p.color] }}>
          {p.progress}
          <span style={{ fontSize: 18 }}>%</span>
        </span>
      </div>
      <div style={{ width: '100%' }}>
        <Bar thin value={p.progress} done={p.progress >= 100} label={`${p.name} ${p.progress} percent done`} />
      </div>
      <div className="stack none" style={{ width: '100%' }}>
        <span className="label muted">NOW</span>
        <span className="soft">{p.now ?? 'Nothing set. Open it and pick the next step.'}</span>
      </div>
      <div className="chips">
        {p.status === 'done' && <span className="chip green">FINISHED</span>}
        {p.status === 'shelved' && <span className="chip">SHELVED</span>}
        {p.almostThere && <span className="chip green">ALMOST THERE</span>}
        {p.needsYouCount > 0 && <span className="chip amber">NEEDS YOU · {p.needsYouCount}</span>}
        {p.openCount > 0 && <span className="chip">{p.openCount} OPEN</span>}
        {p.cold && <span className="chip">GOING COLD</span>}
        {p.github && <span className="chip accent">GITHUB</span>}
        {p.sample && <span className="chip">SAMPLE</span>}
      </div>
    </button>
  )
}
