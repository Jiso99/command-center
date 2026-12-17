import { tidyActivity } from './brain'
import type { Commitment, Project, ProjectColor, StoreSnapshot } from './model'
import { parseLocal } from './model'

/** Everything the morning briefing screen shows, already worked out. */
export interface Briefing {
  greeting: string
  /** One plain sentence under the greeting, e.g. "Two things need your call." */
  summary: string
  /** e.g. "THU 17 DEC · 08:12" */
  stamp: string
  isSample: boolean
  doFirst: PlanItem | null
  thenToday: PlanItem[]
  needsYou: NeedsYouRow[]
  whileAway: AwayRow[]
  attention: Attention
  nudges: Nudge[]
  problems: { file: string; message: string }[]
  dataDir: string
}

export interface PlanItem {
  projectId: string
  commitmentId: string
  title: string
  projectName: string
  /** e.g. "about 2 hours · due tonight at 11:59 PM" */
  detail: string
  progress: number | null
  overdue: boolean
}

export interface NeedsYouRow {
  projectId: string
  itemId: string
  projectName: string
  question: string
}

export interface AwayRow {
  time: string
  projectName: string
  text: string
}

export interface Attention {
  /** Active projects that got no attention this week. */
  neglected: string[]
  moved: number
  total: number
  slices: { projectName: string; color: ProjectColor; percent: number }[]
}

export type Nudge =
  | { kind: 'pushed-back'; projectId: string; commitmentId: string; title: string; times: number; due: string }
  | { kind: 'going-cold'; projectId: string; projectName: string; days: number }
  | { kind: 'almost-there'; projectId: string; projectName: string; progress: number; nextStep?: string }

const DAY = 24 * 60 * 60 * 1000
const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** Days after which an untouched project is flagged as going cold. */
export const COLD_AFTER_DAYS = 7
/** Pushing a commitment back this many times earns a nudge. */
export const PUSHED_BACK_NUDGE_AT = 3
/** Projects at or above this progress are "almost there" and stay visible. */
export const ALMOST_THERE_AT = 90

export interface BriefingOptions {
  now: Date
  /** When the app was last opened on this computer; drives "While you were away". */
  lastSeenAt?: Date
  name?: string
}

export function buildBriefing(snapshot: StoreSnapshot, opts: BriefingOptions): Briefing {
  const { now } = opts
  const active = snapshot.projects.filter((p) => p.status === 'active')

  const plan = buildPlan(active, now)
  const [doFirst = null, ...rest] = plan

  const needsYou = active.flatMap((p) =>
    p.needsYou.map((n) => ({ projectId: p.id, itemId: n.id, projectName: p.name, question: n.question }))
  )
  const away = whileAway(snapshot.projects, now, opts.lastSeenAt)
  return {
    greeting: headline(now, opts.name, doFirst),
    summary: summary(away.length, needsYou.length, doFirst),
    stamp: stamp(now),
    isSample: snapshot.projects.some((p) => p.sample),
    doFirst,
    thenToday: rest.slice(0, 4),
    needsYou,
    whileAway: away,
    attention: attention(active, now),
    nudges: nudges(active, now),
    problems: snapshot.problems,
    dataDir: snapshot.dataDir
  }
}

/** Open commitments across all active projects, deadlines first. */
export function buildPlan(projects: Project[], now: Date): PlanItem[] {
  const rows = projects.flatMap((p) => p.commitments.filter((c) => !c.done).map((c) => ({ p, c })))
  rows.sort((a, b) => {
    const da = a.c.due ? parseLocal(a.c.due).getTime() : Infinity
    const db = b.c.due ? parseLocal(b.c.due).getTime() : Infinity
    if (da !== db) return da - db
    // Same deadline: the one closer to finished goes first.
    return (b.c.progress ?? 0) - (a.c.progress ?? 0)
  })
  return rows.map(({ p, c }) => planItem(p, c, now))
}

function planItem(p: Project, c: Commitment, now: Date): PlanItem {
  const parts: string[] = []
  if (c.estimateMinutes) parts.push(duration(c.estimateMinutes))
  if (c.owedTo) parts.push(`owed to ${c.owedTo}`)
  let overdue = false
  if (c.due) {
    const due = parseLocal(c.due)
    overdue = due.getTime() < now.getTime()
    parts.push(dueLabel(due, now))
  }
  return {
    projectId: p.id,
    commitmentId: c.id,
    title: c.title,
    projectName: p.name,
    detail: parts.join(' · '),
    progress: c.progress ?? null,
    overdue
  }
}

export function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`
  const hours = Math.round((minutes / 60) * 2) / 2
  return hours === 1 ? 'about 1 hour' : `about ${hours} hours`
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function clock(d: Date): string {
  let h = d.getHours()
  const m = d.getMinutes()
  const ampm = h < 12 ? 'AM' : 'PM'
  h = h % 12 || 12
  return m === 0 ? `${h} ${ampm}` : `${h}:${String(m).padStart(2, '0')} ${ampm}`
}

/** Human due label relative to now: "due tonight at 11:59 PM", "due Friday", "overdue by 2 days". */
export function dueLabel(due: Date, now: Date): string {
  const dayDiff = Math.round((startOfDay(due) - startOfDay(now)) / DAY)
  if (due.getTime() < now.getTime()) {
    if (dayDiff === 0) return `overdue since ${clock(due)}`
    const days = -dayDiff
    return days === 1 ? 'overdue since yesterday' : `overdue by ${days} days`
  }
  if (dayDiff === 0) return due.getHours() >= 17 ? `due tonight at ${clock(due)}` : `due today at ${clock(due)}`
  if (dayDiff === 1) return 'due tomorrow'
  if (dayDiff < 7) return `due ${WEEKDAY_NAMES[due.getDay()]}`
  return `due ${MONTHS[due.getMonth()]!.charAt(0)}${MONTHS[due.getMonth()]!.slice(1).toLowerCase()} ${due.getDate()}`
}

/** The greeting plus one honest line about where things stand. */
export function headline(now: Date, name: string | undefined, first: PlanItem | null): string {
  const hello = greeting(now, name)
  if (!first) return `${hello}. Nothing is due.`
  if (first.overdue) return `${hello}. One thing is overdue.`
  if ((first.progress ?? 0) >= 75) return `${hello}. You're one push from done.`
  return `${hello}.`
}

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']
const count = (n: number) => NUMBER_WORDS[n] ?? String(n)

export function summary(awayCount: number, needsYouCount: number, first: PlanItem | null): string {
  const parts: string[] = []
  if (awayCount > 0) parts.push(`${count(awayCount)} ${awayCount === 1 ? 'thing' : 'things'} finished while you were away.`)
  if (needsYouCount > 0) parts.push(`${count(needsYouCount)} ${needsYouCount === 1 ? 'thing needs' : 'things need'} your call.`)
  if (first) {
    const due = first.detail.split(' · ').find((d) => d.startsWith('due') || d.startsWith('overdue'))
    const at = first.progress !== null ? ` is at ${first.progress}%` : ''
    if (at && due) parts.push(`${first.title}${at} and ${due}.`)
    else if (at) parts.push(`${first.title}${at}.`)
    else if (due) parts.push(`${first.title} is ${due}.`)
  }
  return parts.join(' ') || 'A clear board. Pick the project closest to done.'
}

export function greeting(now: Date, name?: string): string {
  const h = now.getHours()
  const part = h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  return name ? `${part}, ${name}` : part
}

export function stamp(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${WEEKDAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]} · ${p(now.getHours())}:${p(now.getMinutes())}`
}

/** What got done, in plain words: Claude's rewrite when there is one, else a tidied commit message. */
export function plainActivity(p: Pick<Project, 'brief'>, text: string): string {
  return p.brief?.plain[text] ?? tidyActivity(text)
}

function whileAway(projects: Project[], now: Date, lastSeenAt?: Date): AwayRow[] {
  const since = lastSeenAt ? lastSeenAt.getTime() : now.getTime() - DAY
  const rows = projects.flatMap((p) =>
    p.activity
      .map((a) => ({ at: parseLocal(a.at), p, a }))
      .filter((r) => r.at.getTime() > since && r.at.getTime() <= now.getTime())
  )
  rows.sort((a, b) => a.at.getTime() - b.at.getTime())
  const p2 = (n: number) => String(n).padStart(2, '0')
  return rows.slice(-6).map((r) => ({
    time: `${p2(r.at.getHours())}:${p2(r.at.getMinutes())}`,
    projectName: r.p.name,
    text: plainActivity(r.p, r.a.text)
  }))
}

/** Share of the last 7 days' activity per project. */
export function attention(projects: Project[], now: Date): Attention {
  const since = now.getTime() - 7 * DAY
  const counts = projects.map((p) => ({
    p,
    n: p.activity.filter((a) => {
      const t = parseLocal(a.at).getTime()
      return t > since && t <= now.getTime()
    }).length
  }))
  const total = counts.reduce((s, c) => s + c.n, 0)
  const slices = counts
    .map(({ p, n }) => ({ projectName: p.name, color: p.color, percent: total ? Math.round((n / total) * 100) : 0 }))
    .sort((a, b) => b.percent - a.percent)
  return {
    neglected: counts.filter((c) => c.n === 0).map((c) => c.p.name),
    moved: counts.filter((c) => c.n > 0).length,
    total: projects.length,
    slices
  }
}

function nudges(projects: Project[], now: Date): Nudge[] {
  const out: Nudge[] = []
  for (const p of projects) {
    if (p.progress >= ALMOST_THERE_AT && p.progress < 100) {
      out.push({ kind: 'almost-there', projectId: p.id, projectName: p.name, progress: p.progress, nextStep: p.nextStep })
    }
  }
  for (const p of projects) {
    for (const c of p.commitments) {
      if (!c.done && c.timesPushedBack >= PUSHED_BACK_NUDGE_AT) {
        out.push({
          kind: 'pushed-back',
          projectId: p.id,
          commitmentId: c.id,
          title: c.title,
          times: c.timesPushedBack,
          due: c.due ? dueLabel(parseLocal(c.due), now) : 'no due date'
        })
      }
    }
  }
  for (const p of projects) {
    if (!p.lastWorkedAt) continue
    const days = Math.floor((now.getTime() - parseLocal(p.lastWorkedAt).getTime()) / DAY)
    if (days >= COLD_AFTER_DAYS) out.push({ kind: 'going-cold', projectId: p.id, projectName: p.name, days })
  }
  return out
}
