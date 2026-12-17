import { describe, expect, it } from 'vitest'
import { buildBriefing, dueLabel, duration, greeting } from '../../src/shared/briefing'
import type { Project, StoreSnapshot } from '../../src/shared/model'

// Thursday 17 December 2026, 08:12 local time.
const NOW = new Date(2026, 11, 17, 8, 12)

function project(id: string, over: Partial<Project> = {}): Project {
  return {
    id,
    name: id,
    color: 'cyan',
    status: 'active',
    progress: 0,
    needsYou: [],
    sample: false,
    commitments: [],
    activity: [],
    ...over
  }
}

function snap(projects: Project[]): StoreSnapshot {
  return { dataDir: '/data', projects, problems: [] }
}

const c = (id: string, due?: string, extra: object = {}) => ({ id, title: id, due, timesPushedBack: 0, done: false, ...extra })

describe('plan', () => {
  it('puts the nearest deadline first, across projects', () => {
    const b = buildBriefing(
      snap([
        project('a', { commitments: [c('later', '2026-12-20')] }),
        project('b', { commitments: [c('tonight', '2026-12-17T23:59'), c('no-date')] })
      ]),
      { now: NOW }
    )
    expect(b.doFirst?.title).toBe('tonight')
    expect(b.thenToday.map((i) => i.title)).toEqual(['later', 'no-date'])
  })

  it('skips finished commitments and shelved projects', () => {
    const b = buildBriefing(
      snap([
        project('a', { commitments: [c('done', '2026-12-17', { done: true })] }),
        project('b', { status: 'shelved', commitments: [c('shelved', '2026-12-17')] })
      ]),
      { now: NOW }
    )
    expect(b.doFirst).toBeNull()
  })

  it('flags overdue work', () => {
    const b = buildBriefing(snap([project('a', { commitments: [c('late', '2026-12-15')] })]), { now: NOW })
    expect(b.doFirst?.overdue).toBe(true)
    expect(b.doFirst?.detail).toBe('overdue by 2 days')
  })
})

describe('labels', () => {
  it('describes due dates in plain words', () => {
    expect(dueLabel(new Date(2026, 11, 17, 23, 59), NOW)).toBe('due tonight at 11:59 PM')
    expect(dueLabel(new Date(2026, 11, 17, 14, 0), NOW)).toBe('due today at 2 PM')
    expect(dueLabel(new Date(2026, 11, 18, 9, 0), NOW)).toBe('due tomorrow')
    expect(dueLabel(new Date(2026, 11, 19, 9, 0), NOW)).toBe('due Saturday')
    expect(dueLabel(new Date(2027, 0, 3, 9, 0), NOW)).toBe('due Jan 3')
    expect(dueLabel(new Date(2026, 11, 16, 9, 0), NOW)).toBe('overdue since yesterday')
  })

  it('rounds durations', () => {
    expect(duration(15)).toBe('15 minutes')
    expect(duration(60)).toBe('about 1 hour')
    expect(duration(120)).toBe('about 2 hours')
    expect(duration(100)).toBe('about 1.5 hours')
  })

  it('greets by time of day', () => {
    expect(greeting(NOW, 'Sam')).toBe('Good morning, Sam')
    expect(greeting(new Date(2026, 11, 17, 15), 'Sam')).toBe('Good afternoon, Sam')
    expect(greeting(new Date(2026, 11, 17, 20))).toBe('Good evening')
  })
})

describe('nudges', () => {
  it('flags push-backs, cold projects and projects at 90%', () => {
    const b = buildBriefing(
      snap([
        project('mail', { commitments: [c('mailing list', '2026-12-19', { timesPushedBack: 3 })] }),
        project('bot', { lastWorkedAt: '2026-12-09T08:00' }),
        project('game', { progress: 92, nextStep: 'Publish' })
      ]),
      { now: NOW }
    )
    expect(b.nudges.map((n) => n.kind).sort()).toEqual(['almost-there', 'going-cold', 'pushed-back'])
    const cold = b.nudges.find((n) => n.kind === 'going-cold')
    expect(cold && 'days' in cold && cold.days).toBe(8)
  })

  it('does not nag about finished projects', () => {
    const b = buildBriefing(snap([project('x', { progress: 100 })]), { now: NOW })
    expect(b.nudges).toEqual([])
  })
})

describe('while you were away and attention', () => {
  const projects = [
    project('game', { activity: [{ at: '2026-12-17T05:05', text: 'Leaderboard drafted.' }, { at: '2026-12-16T10:00', text: 'Shop.' }] }),
    project('bot', { activity: [{ at: '2026-12-01T10:00', text: 'Old.' }] })
  ]

  it('shows only what happened since the app was last opened', () => {
    const b = buildBriefing(snap(projects), { now: NOW, lastSeenAt: new Date(2026, 11, 16, 22, 0) })
    expect(b.whileAway).toEqual([{ time: '05:05', projectName: 'game', text: 'Leaderboard drafted.' }])
  })

  it('splits the week between projects that moved', () => {
    const b = buildBriefing(snap(projects), { now: NOW })
    expect(b.attention.moved).toBe(1)
    expect(b.attention.total).toBe(2)
    expect(b.attention.slices[0]).toMatchObject({ projectName: 'game', percent: 100 })
  })
})
