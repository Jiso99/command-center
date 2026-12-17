import { ALMOST_THERE_AT, COLD_AFTER_DAYS, buildPlan, plainActivity, type NeedsYouRow, type PlanItem } from './briefing'
import type { Project, ProjectColor } from './model'
import { parseLocal } from './model'

const DAY = 24 * 60 * 60 * 1000

export interface ProjectSummary {
  id: string
  name: string
  color: ProjectColor
  status: Project['status']
  progress: number
  /** What is being worked on now: the most urgent open task, else the next step. */
  now: string | null
  openCount: number
  needsYouCount: number
  lastWorked: string | null
  cold: boolean
  almostThere: boolean
  github?: string
  /** The folder on this computer where the work lives, when known. */
  folder?: string
  /** True when it came from a claude.ai Project. */
  fromClaude: boolean
  sample: boolean
}

export interface DoneRow {
  when: string
  text: string
}

export interface ProjectDetail extends ProjectSummary {
  nextStep?: string
  /** The single most urgent open task. */
  nowItem: PlanItem | null
  /** Every other open task, deadlines first. */
  next: PlanItem[]
  needsYou: NeedsYouRow[]
  done: DoneRow[]
  /** Claude's recommended next steps, if it has looked at this project. */
  steps: { title: string; why: string; minutes?: number }[]
  /** True when the project changed since Claude last looked. */
  stepsStale: boolean
}

export function lastWorkedLabel(value: string | undefined, now: Date): string | null {
  if (!value) return null
  const days = Math.floor((startOfDay(now) - startOfDay(parseLocal(value))) / DAY)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  const months = Math.round(days / 30)
  return months === 1 ? 'a month ago' : `${months} months ago`
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export function summarize(p: Project, now: Date): ProjectSummary {
  const plan = buildPlan([p], now)
  const days = p.lastWorkedAt ? Math.floor((now.getTime() - parseLocal(p.lastWorkedAt).getTime()) / DAY) : null
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    status: p.status,
    progress: p.progress,
    now: plan[0]?.title ?? p.nextStep ?? null,
    openCount: plan.length,
    needsYouCount: p.needsYou.length,
    lastWorked: lastWorkedLabel(p.lastWorkedAt, now),
    cold: p.status === 'active' && days !== null && days >= COLD_AFTER_DAYS,
    almostThere: p.status === 'active' && p.progress >= ALMOST_THERE_AT && p.progress < 100,
    github: p.github,
    folder: p.folder,
    fromClaude: Boolean(p.claudeProject),
    sample: p.sample
  }
}

/** Active projects first: almost-finished ones on top, then most recently worked on. */
export function listProjects(projects: Project[], now: Date): ProjectSummary[] {
  const rank = (s: ProjectSummary) => (s.status !== 'active' ? 2 : s.almostThere ? 0 : 1)
  const worked = (p: Project) => (p.lastWorkedAt ? parseLocal(p.lastWorkedAt).getTime() : 0)
  const byId = new Map(projects.map((p) => [p.id, p]))
  return projects
    .map((p) => summarize(p, now))
    .sort((a, b) => rank(a) - rank(b) || worked(byId.get(b.id)!) - worked(byId.get(a.id)!))
}

export function projectDetail(p: Project, now: Date): ProjectDetail {
  const plan = buildPlan([p], now)
  const p2 = (n: number) => String(n).padStart(2, '0')
  const fmt = (value: string) => {
    const d = parseLocal(value)
    const label = lastWorkedLabel(value, now) ?? ''
    return `${label} ${p2(d.getHours())}:${p2(d.getMinutes())}`.trim()
  }
  const done: { at: number; row: DoneRow }[] = p.activity.map((a) => ({
    at: parseLocal(a.at).getTime(),
    row: { when: fmt(a.at), text: plainActivity(p, a.text) }
  }))
  // Finished tasks that have no matching activity entry (for example, edited by hand).
  for (const c of p.commitments) {
    if (c.done && !p.activity.some((a) => a.text.includes(c.title))) {
      done.push({ at: c.doneAt ? parseLocal(c.doneAt).getTime() : 0, row: { when: c.doneAt ? fmt(c.doneAt) : 'earlier', text: `Finished: ${c.title}.` } })
    }
  }
  done.sort((a, b) => b.at - a.at)
  return {
    ...summarize(p, now),
    nextStep: p.nextStep,
    nowItem: plan[0] ?? null,
    next: plan.slice(1),
    needsYou: p.needsYou.map((n) => ({ projectId: p.id, itemId: n.id, projectName: p.name, question: n.question })),
    done: done.slice(0, 12).map((d) => d.row),
    steps: p.brief?.steps ?? [],
    stepsStale: !p.brief
  }
}

/** Turns a name into a folder-safe id: "My Roblox Game!" -> "my-roblox-game". */
export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return s || 'project'
}

/** Turns a repository name into a readable project name: "nq-desk_bot" -> "Nq desk bot". */
export function prettyName(repo: string): string {
  const words = repo.replace(/[-_.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  if (/[A-Z]/.test(repo)) return words
  return words.charAt(0).toUpperCase() + words.slice(1)
}
