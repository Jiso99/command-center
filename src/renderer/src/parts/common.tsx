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

/** The small "level bars" that move while the app listens. */
export function Levels() {
  return (
    <span className="levels" aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
      <span />
    </span>
  )
}

export function Orb({ onClick }: { onClick: () => void }) {
  return (
    <button className="orb" aria-label="Capture a thought (Space)" onClick={onClick}>
      <span className="ring1" aria-hidden="true" />
      <span className="ring2" aria-hidden="true" />
      <span className="core" aria-hidden="true" />
    </button>
  )
}
