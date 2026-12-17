import path from 'node:path'
import { buildBriefing } from '../shared/briefing'
import { formatLocal } from '../shared/model'
import { listProjects, projectDetail } from '../shared/projects'
import type { DiscoverResult, EngineRequest, IdeaRow, SetupState } from '../shared/protocol'
import { sameName } from '../shared/candidates'
import { readClaudeExport } from './claudeExport'
import { claudeCodeProjects, githubRepos, githubUser, mergeCandidates, recentCommits } from './discover'
import type { RunRecord } from '../shared/runs'
import { fakeAgent, sdkAgent } from './agent'
import { Runner } from './runner'
import { Advisor } from './advisor'
import { fakeBrain, sdkBrain } from './brain'
import { seedSamples } from './seed'
import { Store } from './store'

const DAY = 24 * 3600_000

/** The engine's work, kept free of Electron so it can be tested directly. */
export class EngineService {
  readonly store: Store
  private readonly lastSeenAt?: Date
  private readonly name?: string
  private readonly homeDir?: string
  private readonly clock: () => Date
  readonly runner: Runner
  readonly advisor: Advisor

  constructor(opts: {
    dataDir: string
    lastSeenAt?: Date
    name?: string
    homeDir?: string
    clock?: () => Date
    workRoot?: string
    agent?: 'fake'
    onRun?: (run: RunRecord) => void
  }) {
    this.store = new Store(opts.dataDir)
    this.lastSeenAt = opts.lastSeenAt
    this.name = opts.name
    this.homeDir = opts.homeDir
    this.clock = opts.clock ?? (() => new Date())
    this.runner = new Runner({
      store: this.store,
      workRoot: opts.workRoot ?? path.join(opts.dataDir, '..', 'Command Center runs'),
      agent: opts.agent === 'fake' ? fakeAgent : sdkAgent,
      onUpdate: (run) => opts.onRun?.(run),
      clock: this.clock
    })
    this.advisor = new Advisor({ store: this.store, brain: opts.agent === 'fake' ? fakeBrain : sdkBrain, runner: this.runner, clock: this.clock })
  }

  async handle(request: EngineRequest): Promise<unknown> {
    const now = this.clock()
    const s = this.store
    switch (request.type) {
      case 'briefing':
        return buildBriefing(await s.load(), { now, lastSeenAt: this.lastSeenAt, name: this.name })
      case 'markDone':
        return s.markDone(request.projectId, request.commitmentId, now)
      case 'pushBack':
        return s.pushBack(request.projectId, request.commitmentId)
      case 'resolveNeed':
        return s.resolveNeed(request.projectId, request.itemId, now)
      case 'projects':
        return listProjects((await s.load()).projects, now)
      case 'project': {
        const p = (await s.load()).projects.find((x) => x.id === request.projectId)
        return p ? projectDetail(p, now) : null
      }
      case 'updateProject':
        return s.updateProject(request.projectId, request.patch, now)
      case 'createProject':
        return s.createProject({ name: request.name.trim() || 'New project', color: request.color, lastWorkedAt: formatLocal(now) })
      case 'addCommitment':
        return s.addCommitment(request.projectId, request, now)
      case 'setProgress':
        return s.setCommitmentProgress(request.projectId, request.commitmentId, request.progress)
      case 'capture':
        return s.capture(request.text, request.projectId, now)
      case 'ideas':
        return this.ideas()
      case 'setIdeaStatus':
        return s.setIdeaStatus(request.ideaId, request.status)
      case 'runs':
        return this.runner.list(request.projectId)
      case 'startRun':
        return this.runner.start(request.run, { claudePath: request.claudePath, apiKey: request.apiKey })
      case 'answerRun':
        return this.runner.answer(request.runId, request.approvalId, request.allow)
      case 'stopRun':
        return this.runner.stop(request.runId)
      case 'brief':
        return this.advisor.brief(request.projectId, request, request.force)
      case 'chat':
        return this.advisor.messages()
      case 'sendChat':
        return this.advisor.chat(request.text, request.projectId, request)
      case 'chatAction':
        return this.advisor.chatAction(request.messageId, request.index, request.start, request)
      case 'promoteIdea':
        return s.promoteIdea(request.ideaId, request.projectId, now)
      case 'setupState':
        return this.setupState()
      case 'discover':
        return this.discover(request.token)
      case 'claudeExport':
        return this.fromClaudeExport(request.path)
      case 'removeProject':
        return this.store.removeProject(request.projectId)
      case 'import':
        return this.importProjects(request.token, request.picks, request.archiveSamples)
      case 'seedSample':
        return seedSamples(s, now)
      case 'archiveSamples':
        return s.archiveSamples()
      case 'syncGithub':
        return request.token ? this.syncGithub(request.token) : 0
      case 'githubUser':
        return githubUser(request.token)
    }
  }

  private async ideas(): Promise<IdeaRow[]> {
    const [ideas, snap] = await Promise.all([this.store.ideas(), this.store.load()])
    const names = new Map(snap.projects.map((p) => [p.id, p.name]))
    return ideas
      .filter((i) => i.status !== 'archived')
      .map((i) => ({ ...i, projectName: i.projectId ? names.get(i.projectId) : undefined }))
      .reverse()
  }

  private async setupState(): Promise<SetupState> {
    const snap = await this.store.load()
    return { isSample: snap.projects.length > 0 && snap.projects.every((p) => p.sample), projectCount: snap.projects.length }
  }

  async discover(token?: string): Promise<DiscoverResult> {
    const snap = await this.store.load()
    const known = new Set(snap.projects.filter((p) => p.github).map((p) => p.github!.toLowerCase()))
    const knownFolders = new Set(snap.projects.filter((p) => p.folder).map((p) => p.folder!))
    const result: DiscoverResult = { candidates: [] }
    let repos: Awaited<ReturnType<typeof githubRepos>> = []
    if (token) {
      try {
        result.githubLogin = (await githubUser(token)).login
        repos = await githubRepos(token)
      } catch (err) {
        result.githubError = (err as Error).message
      }
    }
    const local = this.homeDir ? (await claudeCodeProjects(this.homeDir)).filter((l) => !knownFolders.has(l.folder)) : []
    result.candidates = mergeCandidates(repos, local, this.clock(), known)
    return result
  }

  /** Lists the Claude Projects in Claude's data export, and refreshes ones already in the app. */
  async fromClaudeExport(source: string): Promise<DiscoverResult> {
    const found = await readClaudeExport(source)
    const snap = await this.store.load()
    const byLink = new Map(snap.projects.filter((p) => p.claudeProject).map((p) => [p.claudeProject!, p]))
    const byName = new Map(snap.projects.filter((p) => !p.sample).map((p) => [sameName(p.name), p]))
    const cutoff = this.clock().getTime() - 90 * DAY
    const result: DiscoverResult = { candidates: [], refreshed: 0 }
    for (const c of found) {
      const linked = byLink.get(c.uuid)
      if (linked) {
        await this.store.linkClaudeProject(linked.id, c.uuid, c.about, formatLocal(new Date(c.lastActive)))
        result.refreshed!++
        continue
      }
      const match = byName.get(sameName(c.name))
      result.candidates.push({
        key: `cp:${c.uuid}`,
        name: c.name,
        claudeProject: c.uuid,
        about: c.about || undefined,
        description: c.about.split('\n')[0]?.replace(/^About: /, '') || undefined,
        lastActive: c.lastActive,
        sources: ['claude-project'],
        suggested: new Date(c.lastActive).getTime() >= cutoff,
        existingId: match?.id,
        existingName: match?.name
      })
    }
    return result
  }

  async importProjects(token: string | undefined, picks: DiscoverResult['candidates'], archiveSamples: boolean): Promise<number> {
    if (archiveSamples) await this.store.archiveSamples()
    let made = 0
    for (const c of picks) {
      if (c.claudeProject && c.existingId) {
        await this.store.linkClaudeProject(c.existingId, c.claudeProject, c.about ?? '', formatLocal(new Date(c.lastActive)))
        made++
        continue
      }
      let activity: Awaited<ReturnType<typeof recentCommits>> = []
      if (token && c.github) {
        try {
          activity = await recentCommits(token, c.github, new Date(this.clock().getTime() - 30 * DAY))
        } catch {
          // Keep going; activity can be filled in on the next sync.
        }
      }
      await this.store.createProject(
        {
          name: c.name,
          github: c.github,
          folder: c.folder,
          lastWorkedAt: formatLocal(new Date(c.lastActive)),
          nextStep: c.claudeProject ? undefined : c.description,
          claudeProject: c.claudeProject,
          about: c.about
        },
        activity
      )
      made++
    }
    return made
  }

  /** Pulls new commits for every project linked to GitHub into its activity. */
  async syncGithub(token: string): Promise<number> {
    const snap = await this.store.load()
    let added = 0
    for (const p of snap.projects.filter((x) => x.github && x.status === 'active')) {
      const since = new Date(this.clock().getTime() - 14 * DAY)
      try {
        added += await this.store.mergeActivity(p.id, await recentCommits(token, p.github!, since))
      } catch {
        // One repository failing should not stop the others.
      }
    }
    return added
  }
}

