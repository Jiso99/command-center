import { useEffect, useRef, useState } from 'react'
import type { ProjectSummary } from '../../../shared/projects'
import { api } from './common'

export function Capture({ close, saved }: { close: () => void; saved: (message: string) => void }) {
  const [text, setText] = useState('')
  const [projectId, setProjectId] = useState('')
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    box.current?.focus()
    void api().projects().then((p) => setProjects(p.filter((x) => x.status === 'active')))
  }, [])

  const save = async () => {
    if (!text.trim()) return
    try {
      await api().capture(text, projectId || undefined)
      const where = projects.find((p) => p.id === projectId)?.name
      saved(where ? `Parked for ${where}. Today's plan is unchanged.` : "Parked in Idea Lab. Today's plan is unchanged.")
      close()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="capture" role="dialog" aria-label="Capture a thought" onKeyDown={(e) => e.key === 'Escape' && close()}>
        <span className="label accent">CAPTURE</span>
        <textarea
          ref={box}
          className="field"
          rows={3}
          placeholder="What's on your mind? It gets parked, not added to today."
          aria-label="Your idea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void save()
            }
          }}
        />
        <div className="form-row">
          <select className="field grow" aria-label="Where it belongs" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Idea Lab (no project yet)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button className="primary sm" onClick={() => void save()} disabled={!text.trim()}>
            Park it
          </button>
        </div>
        {error && <span className="error">{error}</span>}
        <span className="muted small">Enter to save · Esc to close · Voice comes in a later build</span>
      </div>
    </div>
  )
}
