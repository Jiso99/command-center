import type { Attention, Briefing, Nudge, PlanItem, NeedsYouRow, AwayRow } from '../../../shared/briefing'
import { useEffect, useState } from 'react'
import type { NextStep } from '../../../shared/brain'
import { api, Bar, COLORS, Orb, type HoldHandlers } from '../parts/common'

export interface BriefingActions {
  done: (projectId: string, commitmentId: string) => void
  pushBack: (i: PlanItem) => void
  resolve: (r: NeedsYouRow) => void
  open: (projectId: string) => void
  hold: HoldHandlers
  setup: () => void
  delegate: (i: PlanItem) => void
}

export function BriefingView({ b, act }: { b: Briefing; act: BriefingActions }) {
  return (
    <>
      <header className="hello">
        <div className="hello-left">
          <Orb hold={act.hold} />
          <div className="stack tight" style={{ minWidth: 0 }}>
            <h1>{b.greeting}</h1>
            <span className="soft" style={{ fontSize: 16 }}>
              {b.summary}
            </span>
          </div>
        </div>
        <div className="hello-right mono">
          <span className="muted">
            {b.stamp}
            {b.isSample ? ' · SAMPLE DATA' : ''}
          </span>
          {b.whileAway.length > 0 && <span className="accent">{b.whileAway.length} DONE SINCE YOU LOOKED</span>}
        </div>
      </header>

      {b.isSample && (
        <div className="banner info" data-testid="sample-banner">
          <span>
            <span className="strong">This is sample data.</span> <span className="soft">Let the app find your real projects.</span>
          </span>
          <button className="primary sm" onClick={act.setup}>
            Find my projects
          </button>
        </div>
      )}

      {b.problems.length > 0 && (
        <div className="banner warn" role="alert" data-testid="problems">
          {b.problems.length === 1 ? '1 file could not be read' : `${b.problems.length} files could not be read`}:{' '}
          {b.problems.map((p) => `${p.file} (${p.message})`).join('; ')}
        </div>
      )}

      <div className="row">
        <Hero item={b.doFirst} act={act} />
        <AttentionRing attention={b.attention} />
      </div>

      <div className="row">
        <ThenToday items={b.thenToday} act={act} />
        <NeedsYou rows={b.needsYou} act={act} />
        <WhileAway rows={b.whileAway} />
      </div>

      {b.nudges.length > 0 && (
        <div className="row">
          {b.nudges.map((n) => (
            <NudgeCard key={nudgeKey(n)} nudge={n} act={act} />
          ))}
        </div>
      )}
    </>
  )
}

function Hero({ item, act }: { item: PlanItem | null; act: BriefingActions }) {
  if (!item) return <ClearBoard act={act} />
  const pct = item.progress ?? 0
  const close = pct >= 75
  return (
    <section className={`card first${item.overdue ? ' overdue' : ''}`} data-testid="do-first">
      <div className="hero-top">
        <div className="stack" style={{ flex: '1 1 320px', minWidth: 0 }}>
          <span className={`label ${item.overdue ? 'amber' : 'accent'}`}>{item.overdue ? 'OVERDUE' : close ? 'ONE PUSH FROM DONE' : 'DO THIS FIRST'}</span>
          <span className="hero">{item.title}</span>
          <span className={item.overdue ? 'amber' : 'muted'}>
            <button className="link" style={{ color: 'inherit', fontSize: 'inherit' }} onClick={() => act.open(item.projectId)}>
              {item.projectName}
            </button>{' '}
            · {item.detail}
          </span>
        </div>
        <span className="big-pct" aria-label={`${pct} percent done`}>
          {pct}
          <small>%</small>
        </span>
      </div>
      <div className="stack tight">
        <div className="label muted split">
          <span className="accent">{pct}% DONE</span>
          <span>{close ? 'THIS IS WHERE THINGS USUALLY STALL' : pct > 0 ? 'KEEP IT MOVING' : 'START WITH TEN MINUTES'}</span>
        </div>
        <Bar value={pct} label={`${item.title} ${pct} percent done`} />
      </div>
      <div className="actions">
        <button className="primary" onClick={() => act.done(item.projectId, item.commitmentId)}>
          Take it to 100%
        </button>
        <button className="ghost claude-btn" onClick={() => act.delegate(item)}>
          Let Claude handle it
        </button>
        <button className="ghost" onClick={() => act.pushBack(item)}>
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
  const neglected = attention.neglected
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
              <circle key={s.projectName} cx="150" cy="150" r={R} fill="none" stroke={COLORS[s.color]} strokeWidth="12" strokeDasharray={`${len} ${CIRC}`} strokeDashoffset={-offset} />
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
      {neglected.length > 0 && attention.moved > 0 && (
        <span className="soft small center">
          {neglected.length === 1
            ? `${neglected[0]} got none of you this week.`
            : neglected.length === 2
              ? `${neglected[0]} and ${neglected[1]} got none of you this week.`
              : `${neglected.length} projects got none of you this week.`}
        </span>
      )}
    </section>
  )
}

function ThenToday({ items, act }: { items: PlanItem[]; act: BriefingActions }) {
  return (
    <section className="card col" data-testid="then-today">
      <h2 className="label muted">THEN TODAY</h2>
      {items.length === 0 && <span className="muted">Nothing else is lined up.</span>}
      <ul className="list">
        {items.map((i) => {
          const pct = i.progress ?? 0
          return (
            <li key={`${i.projectId}/${i.commitmentId}`} className="task">
              <button className="check" aria-label={`Mark "${i.title}" done`} onClick={() => act.done(i.projectId, i.commitmentId)} />
              <div className="task-body">
                <div className="task-title">
                  <button onClick={() => act.open(i.projectId)}>{i.title}</button>
                  <span className="pct">{pct}%</span>
                </div>
                <Bar thin value={pct} label={`${pct} percent done`} />
                <span className={i.overdue ? 'amber small' : 'muted small'}>
                  {i.projectName} · {i.detail}
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function NeedsYou({ rows, act }: { rows: NeedsYouRow[]; act: BriefingActions }) {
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
          <div className="inline">
            <button className="small-btn amber-fill" onClick={() => act.resolve(r)}>
              Done
            </button>
            <button className="small-btn" onClick={() => act.open(r.projectId)}>
              Open project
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

function NudgeCard({ nudge, act }: { nudge: Nudge; act: BriefingActions }) {
  if (nudge.kind === 'pushed-back') {
    return (
      <section className="nudge amber-edge" data-testid="nudge">
        <span>
          <span className="strong">You've pushed "{nudge.title}" back {nudge.times} times.</span> <span className="muted">It's {nudge.due}.</span>
        </span>
        <button className="small-btn" onClick={() => act.done(nudge.projectId, nudge.commitmentId)}>
          It's done
        </button>
      </section>
    )
  }
  if (nudge.kind === 'going-cold') {
    return (
      <section className="nudge dashed" data-testid="nudge">
        <span>
          <span className="strong">{nudge.projectName} is going cold.</span> <span className="muted">No work in {nudge.days} days.</span>
        </span>
        <button className="small-btn" onClick={() => act.open(nudge.projectId)}>
          Open it
        </button>
      </section>
    )
  }
  return (
    <section className="nudge green-edge" data-testid="nudge">
      <span>
        <span className="strong">{nudge.projectName} is at {nudge.progress}%.</span>{' '}
        <span className="muted">{nudge.nextStep ? `Next: ${nudge.nextStep}.` : 'Finish it before starting something new.'}</span>
      </span>
      <button className="small-btn" onClick={() => act.open(nudge.projectId)}>
        Finish it
      </button>
    </section>
  )
}

/**
 * Nothing is due: instead of an empty card, Claude's top suggestion for the
 * project closest to done (made when that project changed, cached for a day).
 */
function ClearBoard({ act }: { act: BriefingActions }) {
  const [pick, setPick] = useState<{ id: string; name: string; progress: number; step?: NextStep } | null>(null)
  const [added, setAdded] = useState(false)
  useEffect(() => {
    let live = true
    void (async () => {
      const list = (await api().projects()).filter((p) => p.status === 'active' && !p.sample)
      const closest = list.sort((a, b) => b.progress - a.progress || (b.lastWorked ?? '').localeCompare(a.lastWorked ?? ''))[0]
      if (!closest || !live) return
      setPick({ id: closest.id, name: closest.name, progress: closest.progress })
      const brief = await api().brief(closest.id).catch(() => null)
      if (live && brief?.steps[0]) setPick({ id: closest.id, name: closest.name, progress: closest.progress, step: brief.steps[0] })
    })()
    return () => {
      live = false
    }
  }, [])
  const step = pick?.step
  return (
    <section className="card first" data-testid="do-first">
      <div className="stack">
        <span className="label accent">{step ? 'NOTHING DUE · CLAUDE SUGGESTS' : 'NOTHING DUE'}</span>
        <span className="hero">{step ? step.title : 'A clear board.'}</span>
        {pick ? (
          <span className="muted">
            <button className="link" style={{ color: 'inherit', fontSize: 'inherit' }} onClick={() => act.open(pick.id)}>
              {pick.name}
            </button>{' '}
            is {pick.progress}% done{step ? `. ${step.why}` : ', the closest to finished. Open it and take it to 100%.'}
          </span>
        ) : (
          <span className="muted">Open the project closest to done and take it to 100%.</span>
        )}
        {step && pick && (
          <div className="inline">
            <button
              className="primary sm"
              disabled={added}
              onClick={() => void api().addCommitment(pick.id, step.title, undefined, step.minutes).then(() => setAdded(true))}
            >
              {added ? 'Added to today' : 'Add to today'}
            </button>
            <button className="small-btn" onClick={() => act.open(pick.id)}>
              Open {pick.name}
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
