import type { ProjectColor } from '../../../shared/model'

export const COLORS: Record<ProjectColor, string> = {
  cyan: '#5EE6FF',
  violet: '#B9A1FF',
  amber: '#FFB65C',
  green: '#6EE7A8',
  grey: '#96A1AE'
}

export const api = () => window.commandCenter

export function Bar({ value, thin, label, done }: { value: number; thin?: boolean; label: string; done?: boolean }) {
  return (
    <div className={`bar${thin ? ' thin' : ''}${done ? ' done' : ''}`} role="img" aria-label={label}>
      <div style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

/** The small "level bars". With live levels they follow the microphone. */
export function Levels({ levels }: { levels?: number[] }) {
  return (
    <span className="levels" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} style={levels ? { transform: `scaleY(${0.2 + 0.8 * (levels[i] ?? 0)})`, animation: 'none' } : undefined} />
      ))}
    </span>
  )
}

/** Press and hold to talk; a quick click opens typed capture. */
export interface HoldHandlers {
  onPointerDown: (e: React.PointerEvent) => void
  onPointerUp: (e: React.PointerEvent) => void
  onPointerLeave: (e: React.PointerEvent) => void
  onKeyDown: (e: React.KeyboardEvent) => void
}

export function Orb({ hold, live }: { hold: HoldHandlers; live?: boolean }) {
  return (
    <button className={`orb${live ? ' live' : ''}`} aria-label="Hold to talk, or click to type" {...hold}>
      <span className="ring1" aria-hidden="true" />
      <span className="ring2" aria-hidden="true" />
      <span className="core" aria-hidden="true" />
    </button>
  )
}
