import { useCallback, useEffect, useState } from 'react'
import type { Attention, Briefing, Nudge, PlanItem, NeedsYouRow, AwayRow } from '../../shared/briefing'
import type { ProjectColor } from '../../shared/model'

const COLORS: Record<ProjectColor, string> = {
  cyan: '#5EE6FF',
  violet: '#B9A1FF',
  amber: '#FFB65C',
  green: '#6EE7A8',
  grey: '#96A1AE'
}

const api = () => window.commandCenter

export function App() {
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setBriefing(await api().getBriefing())
      setError(null)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const off = api().onChanged(() => void refresh())
    // Keep the clock and due labels current.
    const timer = setInterval(() => void refresh(), 60_000)
    return () => {
      off()
      clearInterval(timer)
    }
  }, [refresh])

  const act = (fn: () => Promise<unknown>) => async () => {
    try {
      await fn()
      await refresh()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  if (!briefing) {
    return <div className="loading">{error ? `Could not load: ${error}` : 'Loading your briefing…'}</div>
  }

  const b = briefing
  return (
    <main className="page">
      <header className="top">
        <div className="title">
          <h1>{b.greeting}</h1>
          <span className="mono muted">
            {b.stamp}
            {b.isSample ? ' · SAMPLE DATA' : ''}
          </span>
        </div>
        <button className="pill" onClick={() => void api().openDataFolder()}>
          <span className="dot" aria-hidden="true" />
          Open data folder
        </button>
      </header>

      {error && (
        <div className="banner warn" role="alert">
          Something went wrong: {error}
        </div>
      )}
      {b.problems.length > 0 && (
        <div className="banner warn" role="alert" data-testid="problems">
          {b.problems.length === 1 ? '1 file could not be read' : `${b.problems.length} files could not be read`}:{' '}
          {b.problems.map((p) => `${p.file} (${p.message})`).join('; ')}
        </div>
      )}

      <div className="row">
        <DoFirst
          item={b.doFirst}
          onDone={(i) => act(() => api().markDone(i.projectId, i.commitmentId))()}
          onPushBack={(i) => act(() => api().pushBack(i.projectId, i.commitmentId))()}
        />
        <AttentionRing attention={b.attention} />
      </div>

      <div className="row">
        <ThenToday items={b.thenToday} onDone={(i) => act(() => api().markDone(i.projectId, i.commitmentId))()} />
        <NeedsYou rows={b.needsYou} onResolve={(r) => act(() => api().resolveNeed(r.projectId, r.itemId))()} />
        <WhileAway rows={b.whileAway} />
      </div>

      {b.nudges.length > 0 && (
        <div className="row">
          {b.nudges.map((n) => (
            <NudgeCard
              key={nudgeKey(n)}
              nudge={n}
              onDone={(projectId, commitmentId) => act(() => api().markDone(projectId, commitmentId))()}
            />
          ))}
        </div>
      )}
    </main>
  )
}

function DoFirst(props: { item: PlanItem | null; onDone: (i: PlanItem) => void; onPushBack: (i: PlanItem) => void }) {
  const { item } = props
  if (!item) {
    return (
      <section className="card first" data-testid="do-first">
        <span className="label accent">DO THIS FIRST</span>
        <span className="hero">Nothing is due.</span>
        <span className="muted">Pick the project closest to done and finish it.</span>
      </section>
    )
  }
  return (
    <section className={`card first${item.overdue ? ' overdue' : ''}`} data-testid="do-first">
      <div className="stack">
        <span className="label accent">DO THIS FIRST</span>
        <span className="hero">{item.title}</span>
        <span className={item.overdue ? 'amber' : 'muted'}>
          {item.projectName} · {item.detail}
        </span>
      </div>
      {item.progress !== null && (
        <div className="stack tight">
          <div className="label muted split">
            <span>{item.progress}% DONE</span>
            <span>{item.progress >= 50 ? 'LAST STRETCH' : 'KEEP GOING'}</span>
          </div>
          <div className="bar" role="img" aria-label={`${item.title} ${item.progress} percent done`}>
            <div style={{ width: `${item.progress}%` }} />
          </div>
        </div>
      )}
      <div className="actions">
        <button className="primary" onClick={() => props.onDone(item)}>
          Mark done
        </button>
        <button className="ghost" onClick={() => props.onPushBack(item)}>
          Push to tomorrow
        </button>
      </div>
    </section>
  )
}

const R = 108
const CIRC = 2 * Math.PI * R

function AttentionRing({ attention }: { attention: Attention }) {
  const slices = attention.slices.filter((s) => s.percent > 0)
  let offset = 0
  const gap = slices.length > 1 ? 4 : 0
  const label = attention.slices.map((s) => `${s.projectName} ${s.percent} percent`).join(', ')
  return (
    <section className="card ring-card" data-testid="attention">
      <span className="label muted self-start">ATTENTION THIS WEEK</span>
      <div className="ring">
        <svg className="orbit2" aria-hidden="true" viewBox="0 0 300 300">
          <circle cx="150" cy="150" r="144" fill="none" stroke="rgba(94,230,255,.28)" strokeWidth="1" strokeDasharray="2 10" />
        </svg>
        <svg className="orbit" aria-hidden="true" viewBox="0 0 300 300">
          <circle cx="150" cy="150" r="130" fill="none" stroke="#5EE6FF" strokeWidth="2" strokeDasharray="80 737" strokeLinecap="round" />
        </svg>
        <svg role="img" aria-label={`Attention this week: ${label}`} viewBox="0 0 300 300" className="ring-main">
          <circle cx="150" cy="150" r={R} fill="none" stroke="#1A212C" strokeWidth="12" />
          {slices.map((s) => {
            const len = Math.max((s.percent / 100) * CIRC - gap, 1)
            const el = (
              <circle
                key={s.projectName}
                cx="150"
                cy="150"
                r={R}
                fill="none"
                stroke={COLORS[s.color]}
                strokeWidth="12"
                strokeDasharray={`${len} ${CIRC}`}
                strokeDashoffset={-offset}
              />
            )
            offset += (s.percent / 100) * CIRC
            return el
          })}
        </svg>
        <div className="ring-center">
          <span className="big">
            {attention.moved} of {attention.total}
          </span>
          <span className="muted small">projects moved</span>
        </div>
      </div>
      <div className="legend mono">
        {attention.slices.map((s) => (
          <span key={s.projectName} style={{ color: s.percent > 0 ? COLORS[s.color] : COLORS.grey }}>
            {s.projectName.toUpperCase()} {s.percent}%
          </span>
        ))}
      </div>
    </section>
  )
}

function ThenToday({ items, onDone }: { items: PlanItem[]; onDone: (i: PlanItem) => void }) {
  return (
    <section className="card col" data-testid="then-today">
      <h2 className="label muted">THEN TODAY</h2>
      {items.length === 0 && <span className="muted">Nothing else is lined up.</span>}
      <ul className="list">
        {items.map((i) => (
          <li key={`${i.projectId}/${i.commitmentId}`} className="plan-row">
            <button className="check" aria-label={`Mark "${i.title}" done`} onClick={() => onDone(i)} />
            <div className="stack none">
              <span className="strong">{i.title}</span>
              <span className={i.overdue ? 'amber small' : 'muted small'}>
                {i.projectName} · {i.detail}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function NeedsYou({ rows, onResolve }: { rows: NeedsYouRow[]; onResolve: (r: NeedsYouRow) => void }) {
  return (
    <section className="card col" data-testid="needs-you">
      <h2 className={`label ${rows.length ? 'amber' : 'muted'}`}>NEEDS YOU · {rows.length}</h2>
      {rows.length === 0 && <span className="muted">Nothing is waiting on you.</span>}
      {rows.map((r, idx) => (
        <div key={`${r.projectId}/${r.itemId}`} className="stack">
          {idx > 0 && <div className="divider" />}
          <span>
            <span className="strong">{r.projectName}.</span> {r.question}
          </span>
          <div>
            <button className="small-btn" onClick={() => onResolve(r)}>
              Mark handled
            </button>
          </div>
        </div>
      ))}
    </section>
  )
}

function WhileAway({ rows }: { rows: AwayRow[] }) {
  return (
    <section className="card col" data-testid="while-away">
      <h2 className="label muted">WHILE YOU WERE AWAY</h2>
      {rows.length === 0 && <span className="muted">Nothing new since you last looked.</span>}
      <ul className="list">
        {rows.map((r, idx) => (
          <li key={idx} className="stack none">
            <span className="mono small green">{r.time} DONE</span>
            <span>
              <span className="strong">{r.projectName}.</span> {r.text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function nudgeKey(n: Nudge): string {
  return n.kind === 'pushed-back' ? `${n.kind}/${n.projectId}/${n.commitmentId}` : `${n.kind}/${n.projectId}`
}

function NudgeCard({ nudge, onDone }: { nudge: Nudge; onDone: (projectId: string, commitmentId: string) => void }) {
  if (nudge.kind === 'pushed-back') {
    return (
      <section className="nudge amber-edge" data-testid="nudge">
        <span>
          <span className="strong">You've pushed "{nudge.title}" back {nudge.times} times.</span>{' '}
          <span className="muted">It's {nudge.due}.</span>
        </span>
        <button className="small-btn" onClick={() => onDone(nudge.projectId, nudge.commitmentId)}>
          Mark done
        </button>
      </section>
    )
  }
  if (nudge.kind === 'going-cold') {
    return (
      <section className="nudge dashed" data-testid="nudge">
        <span>
          <span className="strong">{nudge.projectName} is going cold.</span>{' '}
          <span className="muted">No work in {nudge.days} days.</span>
        </span>
      </section>
    )
  }
  return (
    <section className="nudge green-edge" data-testid="nudge">
      <span>
        <span className="strong">
          {nudge.projectName} is at {nudge.progress}%.
        </span>{' '}
        <span className="muted">{nudge.nextStep ? `Next: ${nudge.nextStep}.` : 'Finish it before starting something new.'}</span>
      </span>
    </section>
  )
}
