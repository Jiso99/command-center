import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ZodType } from 'zod'
import { slugify } from '../shared/projects'
import {
  ActivityFile,
  BriefFile,
  CommitmentsFile,
  IdeasFile,
  ProjectColor,
  ProjectFile,
  formatLocal,
  type ActivityEntry,
  type Idea,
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
      const brief = await this.readOptional(path.join('projects', id, 'brief.json'), BriefFile)
      projects.push({ ...project, id, commitments, activity, brief })
    }
    return { dataDir: this.dataDir, projects, problems }
  }

  /** Reads a file that may be missing or unreadable; either way it is treated as absent. */
  async readOptional<T>(rel: string, schema: ZodType<T>): Promise<T | undefined> {
    try {
      const parsed = schema.safeParse(JSON.parse(await fs.readFile(this.safePath(rel), 'utf8')))
      return parsed.success ? parsed.data : undefined
    } catch {
      return undefined
    }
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
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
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

  // ----- Projects -----------------------------------------------------------

  private async readProject(projectId: string): Promise<ProjectFile> {
    const problems: StoreProblem[] = []
    const project = await this.readJson(path.join('projects', projectId, 'project.json'), ProjectFile, problems)
    if (!project) throw new Error(problems[0]?.message ?? 'Could not read project')
    return project
  }

  async updateProject(
    projectId: string,
    patch: Partial<Pick<ProjectFile, 'name' | 'progress' | 'nextStep' | 'status' | 'color'>>,
    now: Date
  ): Promise<void> {
    const project = await this.readProject(projectId)
    const before = project.progress
    const clean = ProjectFile.partial().parse(patch)
    Object.assign(project, Object.fromEntries(Object.entries(clean).filter(([k]) => k in patch)))
    project.lastWorkedAt = formatLocal(now)
    await this.writeJson(path.join('projects', projectId, 'project.json'), project)
    if (patch.status === 'done') await this.logActivity(projectId, 'Project finished. 100%.', now)
    else if (patch.progress !== undefined && patch.progress !== before) {
      await this.logActivity(projectId, `Progress ${before}% to ${patch.progress}%.`, now)
    }
  }

  /** Picks a project id that is not taken yet. */
  async freeProjectId(name: string): Promise<string> {
    const base = slugify(name)
    let id = base
    for (let i = 2; ; i++) {
      try {
        await fs.access(this.safePath('projects', id))
        id = `${base}-${i}`
      } catch {
        return id
      }
    }
  }

  async createProject(
    input: {
      name: string
      color?: ProjectColor
      github?: string
      folder?: string
      lastWorkedAt?: string
      nextStep?: string
      claudeProject?: string
      about?: string
    },
    activity: ActivityEntry[] = []
  ): Promise<string> {
    const id = await this.freeProjectId(input.name)
    const project = ProjectFile.parse({ ...input, status: 'active', progress: 0, needsYou: [], sample: false })
    await this.writeJson(path.join('projects', id, 'project.json'), project)
    await this.writeJson(path.join('projects', id, 'commitments.json'), [])
    await this.writeJson(path.join('projects', id, 'activity.json'), activity)
    return id
  }

  /** Adds activity entries that are not there yet (used for GitHub updates). Returns how many were new. */
  async mergeActivity(projectId: string, entries: ActivityEntry[]): Promise<number> {
    const rel = path.join('projects', projectId, 'activity.json')
    const problems: StoreProblem[] = []
    const list = (await this.readJson(rel, ActivityFile, problems, [])) ?? []
    const seen = new Set(list.map((a) => `${a.at}|${a.text}`))
    const fresh = entries.filter((e) => !seen.has(`${e.at}|${e.text}`))
    if (fresh.length === 0) return 0
    list.push(...fresh)
    list.sort((a, b) => a.at.localeCompare(b.at))
    await this.writeJson(rel, list.slice(-200))
    const project = await this.readProject(projectId)
    const newest = list[list.length - 1]!.at
    if (!project.lastWorkedAt || project.lastWorkedAt < newest) {
      project.lastWorkedAt = newest
      await this.writeJson(path.join('projects', projectId, 'project.json'), project)
    }
    return fresh.length
  }

  /** Links an existing project to its Claude Project and refreshes what it is about. */
  async linkClaudeProject(projectId: string, claudeProject: string, about: string, lastActive?: string): Promise<void> {
    const project = await this.readProject(projectId)
    project.claudeProject = claudeProject
    if (about) project.about = about
    if (lastActive && (!project.lastWorkedAt || project.lastWorkedAt < lastActive)) project.lastWorkedAt = lastActive
    await this.writeJson(path.join('projects', projectId, 'project.json'), project)
  }

  /** Takes a project off the list by moving it into ".archive" in the data folder. Nothing is deleted. */
  async removeProject(projectId: string): Promise<boolean> {
    if (!/^[\w-][\w.-]*$/.test(projectId)) return false
    const from = this.safePath('projects', projectId)
    try {
      await fs.access(path.join(from, 'project.json'))
    } catch {
      return false
    }
    const to = this.safePath('.archive', `removed-${projectId}-${Date.now()}`)
    await fs.mkdir(path.dirname(to), { recursive: true })
    await fs.rename(from, to)
    return true
  }

  /**
   * Moves the sample projects out of the way, into ".archive" inside the data folder.
   * Nothing is deleted.
   */
  async archiveSamples(): Promise<number> {
    const snap = await this.load()
    let moved = 0
    for (const p of snap.projects.filter((x) => x.sample)) {
      const from = this.safePath('projects', p.id)
      const to = this.safePath('.archive', `sample-${p.id}-${Date.now()}`)
      await fs.mkdir(path.dirname(to), { recursive: true })
      await fs.rename(from, to)
      moved++
    }
    return moved
  }

  // ----- Commitments ---------------------------------------------------------

  async addCommitment(
    projectId: string,
    input: { title: string; due?: string; estimateMinutes?: number; owedTo?: string },
    now: Date
  ): Promise<string> {
    await this.readProject(projectId)
    let id = slugify(input.title)
    await this.updateCommitments(projectId, (list) => {
      const taken = new Set(list.map((c) => c.id))
      for (let i = 2; taken.has(id); i++) id = `${slugify(input.title)}-${i}`
      list.push({ id, title: input.title.trim(), due: input.due || undefined, estimateMinutes: input.estimateMinutes, owedTo: input.owedTo || undefined, progress: 0, timesPushedBack: 0, done: false })
      return true
    })
    await this.touchProject(projectId, now)
    return id
  }

  async setCommitmentProgress(projectId: string, commitmentId: string, progress: number): Promise<boolean> {
    const value = Math.max(0, Math.min(100, Math.round(progress)))
    return this.updateCommitments(projectId, (list) => {
      const c = list.find((x) => x.id === commitmentId)
      if (!c || c.done) return false
      c.progress = value
      return true
    })
  }

  // ----- Ideas ---------------------------------------------------------------

  async ideas(): Promise<Idea[]> {
    const problems: StoreProblem[] = []
    return (await this.readJson('ideas.json', IdeasFile, problems, [])) ?? []
  }

  async capture(text: string, projectId: string | undefined, now: Date): Promise<Idea> {
    const trimmed = text.trim()
    if (!trimmed) throw new Error('Nothing to capture')
    if (projectId) await this.readProject(projectId)
    const list = await this.ideas()
    const idea: Idea = { id: `idea-${now.getTime().toString(36)}-${list.length}`, text: trimmed, at: formatLocal(now), projectId, status: 'parked' }
    list.push(idea)
    await this.writeJson('ideas.json', list)
    return idea
  }

  async setIdeaStatus(ideaId: string, status: Idea['status']): Promise<boolean> {
    const list = await this.ideas()
    const idea = list.find((i) => i.id === ideaId)
    if (!idea) return false
    idea.status = status
    await this.writeJson('ideas.json', list)
    return true
  }

  /** Turns an idea into a task in a project. */
  async promoteIdea(ideaId: string, projectId: string, now: Date): Promise<boolean> {
    const list = await this.ideas()
    const idea = list.find((i) => i.id === ideaId)
    if (!idea) return false
    await this.addCommitment(projectId, { title: idea.text }, now)
    idea.status = 'promoted'
    idea.projectId = projectId
    await this.writeJson('ideas.json', list)
    return true
  }

  /** Adds a line to a project's activity (shown in "while you were away"). */
  async noteActivity(projectId: string, text: string, now: Date): Promise<void> {
    await this.logActivity(projectId, text, now)
    await this.touchProject(projectId, now)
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
