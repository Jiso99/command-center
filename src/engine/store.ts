import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ZodType } from 'zod'
import {
  ActivityFile,
  CommitmentsFile,
  ProjectFile,
  formatLocal,
  type Commitment,
  type Project,
  type StoreProblem,
  type StoreSnapshot
} from '../shared/model'

/**
 * Reads and writes the data folder. Every write goes through `safePath`,
 * which refuses any path outside the data folder: a hard rule enforced in code.
 */
export class Store {
  readonly dataDir: string

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir)
  }

  get projectsDir(): string {
    return path.join(this.dataDir, 'projects')
  }

  /** Resolves a path inside the data folder, or throws if it would escape it. */
  safePath(...segments: string[]): string {
    const target = path.resolve(this.dataDir, ...segments)
    const rel = path.relative(this.dataDir, target)
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Refused: ${target} is outside the data folder`)
    }
    return target
  }

  async exists(): Promise<boolean> {
    try {
      await fs.access(this.projectsDir)
      return true
    } catch {
      return false
    }
  }

  async load(): Promise<StoreSnapshot> {
    const problems: StoreProblem[] = []
    const projects: Project[] = []
    let ids: string[] = []
    try {
      const entries = await fs.readdir(this.projectsDir, { withFileTypes: true })
      ids = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort()
    } catch {
      // No projects folder yet: an empty store.
    }

    for (const id of ids) {
      const project = await this.readJson(path.join('projects', id, 'project.json'), ProjectFile, problems)
      if (!project) continue
      const commitments =
        (await this.readJson(path.join('projects', id, 'commitments.json'), CommitmentsFile, problems, [])) ?? []
      const activity = (await this.readJson(path.join('projects', id, 'activity.json'), ActivityFile, problems, [])) ?? []
      projects.push({ ...project, id, commitments, activity })
    }
    return { dataDir: this.dataDir, projects, problems }
  }

  private async readJson<T>(
    rel: string,
    schema: ZodType<T>,
    problems: StoreProblem[],
    fallbackIfMissing?: T
  ): Promise<T | undefined> {
    const file = this.safePath(rel)
    let raw: string
    try {
      raw = await fs.readFile(file, 'utf8')
    } catch {
      if (fallbackIfMissing !== undefined) return fallbackIfMissing
      problems.push({ file: rel, message: 'File is missing' })
      return undefined
    }
    let json: unknown
    try {
      json = JSON.parse(raw)
    } catch (err) {
      problems.push({ file: rel, message: `Not valid JSON: ${(err as Error).message}` })
      return undefined
    }
    const parsed = schema.safeParse(json)
    if (!parsed.success) {
      const first = parsed.error.issues[0]
      const where = first?.path.length ? ` at ${first.path.join('.')}` : ''
      problems.push({ file: rel, message: `${first?.message ?? 'Invalid'}${where}` })
      return undefined
    }
    return parsed.data
  }

  /** Writes JSON safely: to a temporary file first, then swapped in, so a crash never leaves half a file. */
  async writeJson(rel: string, value: unknown): Promise<void> {
    const file = this.safePath(rel)
    await fs.mkdir(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    await fs.writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
    try {
      await fs.rename(tmp, file)
    } catch {
      // Windows can refuse a rename while another program has the file open.
      await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
      await fs.rm(tmp, { force: true })
    }
  }

  private async updateCommitments(projectId: string, fn: (list: Commitment[]) => boolean): Promise<boolean> {
    const rel = path.join('projects', projectId, 'commitments.json')
    const problems: StoreProblem[] = []
    const list = await this.readJson(rel, CommitmentsFile, problems, [])
    if (!list) throw new Error(problems[0]?.message ?? 'Could not read commitments')
    if (!fn(list)) return false
    await this.writeJson(rel, list)
    return true
  }

  async markDone(projectId: string, commitmentId: string, now: Date): Promise<boolean> {
    let title = ''
    const changed = await this.updateCommitments(projectId, (list) => {
      const c = list.find((x) => x.id === commitmentId)
      if (!c || c.done) return false
      c.done = true
      c.doneAt = formatLocal(now)
      title = c.title
      return true
    })
    if (changed) {
      await this.logActivity(projectId, `Finished: ${title}.`, now)
      await this.touchProject(projectId, now)
    }
    return changed
  }

  /** Moves a commitment to tomorrow (same time) and counts the push-back. */
  async pushBack(projectId: string, commitmentId: string): Promise<boolean> {
    return this.updateCommitments(projectId, (list) => {
      const c = list.find((x) => x.id === commitmentId)
      if (!c || c.done) return false
      c.timesPushedBack += 1
      if (c.due) {
        const hasTime = c.due.includes('T')
        const [y, m, d] = c.due.slice(0, 10).split('-').map(Number)
        const next = new Date(y!, m! - 1, d! + 1)
        const p = (n: number) => String(n).padStart(2, '0')
        c.due = `${next.getFullYear()}-${p(next.getMonth() + 1)}-${p(next.getDate())}${hasTime ? c.due.slice(10) : ''}`
      }
      return true
    })
  }

  async resolveNeed(projectId: string, itemId: string, now: Date): Promise<boolean> {
    const rel = path.join('projects', projectId, 'project.json')
    const problems: StoreProblem[] = []
    const project = await this.readJson(rel, ProjectFile, problems)
    if (!project) throw new Error(problems[0]?.message ?? 'Could not read project')
    const item = project.needsYou.find((n) => n.id === itemId)
    if (!item) return false
    project.needsYou = project.needsYou.filter((n) => n.id !== itemId)
    project.lastWorkedAt = formatLocal(now)
    await this.writeJson(rel, project)
    await this.logActivity(projectId, `Handled: ${item.question}`, now)
    return true
  }

  private async logActivity(projectId: string, text: string, now: Date): Promise<void> {
    const rel = path.join('projects', projectId, 'activity.json')
    const problems: StoreProblem[] = []
    const list = (await this.readJson(rel, ActivityFile, problems, [])) ?? []
    list.push({ at: formatLocal(now), text })
    await this.writeJson(rel, list)
  }

  private async touchProject(projectId: string, now: Date): Promise<void> {
    const rel = path.join('projects', projectId, 'project.json')
    const problems: StoreProblem[] = []
    const project = await this.readJson(rel, ProjectFile, problems)
    if (!project) return
    project.lastWorkedAt = formatLocal(now)
    await this.writeJson(rel, project)
  }
}
