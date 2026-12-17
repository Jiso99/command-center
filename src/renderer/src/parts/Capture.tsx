import { useEffect, useRef, useState } from 'react'
import type { ProjectSummary } from '../../../shared/projects'
import type { Voice } from '../voice/useVoice'
import { api, Levels } from './common'

export function Capture({ close, saved, initialText, voice }: { close: () => void; saved: (message: string) => void; initialText: string; voice: Voice }) {
  const [text, setText] = useState(initialText)
  const talking = useRef(false)

  const talkStart = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    talking.current = true
    void voice.start()
  }
  const talkEnd = async () => {
    if (!talking.current) return
    talking.current = false
    const heard = await voice.stop()
    if (heard) setText((t) => (t.trim() ? `${t.trim()} ${heard}` : heard))
    else setError(voice.takeError() ?? "Didn't catch anything. Hold the mic button while you talk.")
    box.current?.focus()
  }
  const [projectId, setProjectId] = useState('')
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = box.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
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
        <div className="split" style={{ alignItems: 'center' }}>
          <span className="label accent">{initialText ? 'CAPTURE · FROM YOUR VOICE' : 'CAPTURE'}</span>
          <button className={`talk${voice.status === 'listening' ? ' on' : ''}`} onPointerDown={talkStart} onPointerUp={() => void talkEnd()} aria-label="Hold to add by voice">
            <Levels levels={voice.status === 'listening' ? voice.levels : undefined} />
            {voice.status === 'listening' ? 'LISTENING' : voice.status === 'thinking' ? 'WRITING IT DOWN' : 'HOLD TO TALK'}
          </button>
        </div>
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
        <span className="muted small">Enter to save · Esc to close · Edit anything the voice got wrong</span>
      </div>
    </div>
  )
}
