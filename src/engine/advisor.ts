/**
 * Claude as an advisor outside of runs:
 * - brief(): recommended next steps for a project, plus plain-language
 *   versions of what got done (kept in projects/<id>/brief.json);
 * - chat(): the owner says what they want or asks what happened; Claude
 *   answers, adds tasks, and can offer to start a run (which the owner OKs).
 * Claude never acts outside the app's own data here: adding a task is the
 * only change it makes without a button press.
 */
import { createHash } from 'node:crypto'
import path from 'node:path'
import { z } from 'zod'
import type { ChatAction, ChatMessage, ProjectBrief } from '../shared/brain'
import { tidyActivity } from '../shared/brain'
import { buildPlan } from '../shared/briefing'
import type { Project } from '../shared/model'
import { isActive, type RunRecord } from '../shared/runs'
import type { Brain, Credentials } from './brain'
import type { Runner } from './runner'
import type { Store } from './store'

const CHAT_FILE = 'chat.json'
const KEEP_MESSAGES = 200
/** Messages Claude sees from earlier in the conversation. */
const CONTEXT_MESSAGES = 16
/** A brief is redone after this long even if nothing changed. */
const BRIEF_MAX_AGE_MS = 24 * 3600_000

const ChatFile = z.array(
  z.object({
    id: z.string(),
    at: z.string(),
    from: z.enum(['you', 'claude']),
    text: z.string(),
    projectId: z.string().optional(),
    actions: z.array(z.any()).optional(),
    error: z.boolean().optional()
  })
)

const BriefAnswer = z.object({
  steps: z.array(z.object({ title: z.string().min(1), why: z.string(), minutes: z.number().int().positive().optional() })).max(5),
  plain: z.array(z.object({ original: z.string(), plain: z.string().min(1) }))
})

const ChatAnswer = z.object({
  reply: z.string().min(1),
  actions: z
    .array(
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('addTask'), projectId: z.string(), title: z.string().min(1) }),
        z.object({
          kind: z.literal('startRun'),
          projectId: z.string(),
          goal: z.string().min(1),
          mode: z.enum(['propose', 'do', 'goal']),
          doneWhen: z.string().optional()
        })
      ])
    )
    .max(4)
})

export class Advisor {
  constructor(
    private readonly opts: { store: Store; brain: Brain; runner: Runner; clock: () => Date }
  ) {}

  /** What a project looks like now, as a fingerprint: a change means the brief is out of date. */
  basis(p: Project): string {
    // Adding one of Claude's own suggestions to the plan should not make it think again, so open tasks are left out.
    const recent = p.activity.slice(-8).map((a) => a.text)
    const finished = p.commitments.filter((c) => c.done).length
    return createHash('sha1').update(JSON.stringify([p.name, p.progress, p.nextStep, p.about, recent, finished, p.needsYou.map((n) => n.question)])).digest('hex').slice(0, 12)
  }

  isFresh(p: Project): boolean {
    if (!p.brief) return false
    return p.brief.basis === this.basis(p) && this.opts.clock().getTime() - new Date(p.brief.at).getTime() < BRIEF_MAX_AGE_MS
  }

  async brief(projectId: string, creds: Credentials, force = false): Promise<ProjectBrief> {
    const p = (await this.opts.store.load()).projects.find((x) => x.id === projectId)
    if (!p) throw new Error('That project was not found.')
    if (!force && p.brief && this.isFresh(p)) return p.brief
    const recent = p.activity.slice(-10)
    const open = buildPlan([p], this.opts.clock())
    const prompt = [
      `Project: ${p.name} (${p.progress}% done overall${p.github ? `, GitHub ${p.github}` : ''}).`,
      p.nextStep ? `Its description or next step: ${p.nextStep}` : '',
      p.about ? `From its Claude Project (the owner's chats with Claude about it):\n${p.about}` : '',
      open.length ? `Open tasks:\n${open.map((i) => `- ${i.title}${i.progress ? ` (${i.progress}%)` : ''}`).join('\n')}` : 'No open tasks.',
      p.needsYou.length ? `Waiting on the owner:\n${p.needsYou.map((n) => `- ${n.question}`).join('\n')}` : '',
      recent.length ? `Recently done, oldest first:\n${recent.map((a) => `- DONE: ${a.text}`).join('\n')}` : 'Nothing recorded as done yet.',
      '',
      'Give 2 or 3 recommended next steps that move this project toward 100%. Each: a short title starting with a verb,',
      'one sentence on why it matters now, and rough minutes. Prefer finishing over starting new things.',
      'Also rewrite every "DONE" line above in plain words for a non-coder, at most 12 words each; return the original text exactly.'
    ]
      .filter(Boolean)
      .join('\n')
    const answer = await this.opts.brain.ask('brief', prompt, BriefAnswer, creds)
    const plain: Record<string, string> = { ...(p.brief?.plain ?? {}) }
    for (const r of answer.plain) if (recent.some((a) => a.text === r.original)) plain[r.original] = r.plain
    const brief: ProjectBrief = { at: this.opts.clock().toISOString(), basis: this.basis(p), steps: answer.steps, plain }
    await this.opts.store.writeJson(path.join('projects', p.id, 'brief.json'), brief)
    return brief
  }

  async messages(): Promise<ChatMessage[]> {
    return ((await this.opts.store.readOptional(CHAT_FILE, ChatFile)) ?? []) as ChatMessage[]
  }

  async chat(text: string, projectId: string | undefined, creds: Credentials): Promise<ChatMessage[]> {
    const said = text.trim()
    if (!said) return this.messages()
    const now = this.opts.clock()
    const history = await this.messages()
    const mine: ChatMessage = { id: this.id(now), at: now.toISOString(), from: 'you', text: said, projectId }
    await this.save([...history, mine])

    const snapshot = await this.opts.store.load()
    const runs = await this.opts.runner.list()
    let reply: ChatMessage
    try {
      const answer = await this.opts.brain.ask('chat', this.chatPrompt(said, projectId, snapshot.projects, runs, history), ChatAnswer, creds)
      const actions: ChatAction[] = []
      for (const a of answer.actions) {
        const project = snapshot.projects.find((p) => p.id === a.projectId)
        if (!project) continue
        if (a.kind === 'addTask') {
          try {
            await this.opts.store.addCommitment(project.id, { title: a.title }, now)
            actions.push({ kind: 'addTask', projectId: project.id, projectName: project.name, title: a.title, status: 'done' })
          } catch {
            actions.push({ kind: 'addTask', projectId: project.id, projectName: project.name, title: a.title, status: 'failed' })
          }
        } else {
          actions.push({ kind: 'startRun', projectId: project.id, projectName: project.name, goal: a.goal, mode: a.mode, doneWhen: a.doneWhen, status: 'proposed' })
        }
      }
      reply = { id: this.id(this.opts.clock()), at: this.opts.clock().toISOString(), from: 'claude', text: answer.reply, projectId, actions: actions.length ? actions : undefined }
    } catch (err) {
      reply = { id: this.id(this.opts.clock()), at: this.opts.clock().toISOString(), from: 'claude', text: (err as Error).message, projectId, error: true }
    }
    const all = [...history, mine, reply]
    await this.save(all)
    return all
  }

  /** The owner's answer to a run Claude offered in the chat. */
  async chatAction(messageId: string, index: number, start: boolean, creds: Credentials): Promise<ChatMessage[]> {
    const all = await this.messages()
    const action = all.find((m) => m.id === messageId)?.actions?.[index]
    if (!action || action.kind !== 'startRun' || action.status !== 'proposed') return all
    if (start) {
      const run = await this.opts.runner.start({ projectId: action.projectId, goal: action.goal, doneWhen: action.doneWhen, mode: action.mode }, creds)
      action.status = 'started'
      action.runId = run.id
    } else {
      action.status = 'dismissed'
    }
    await this.save(all)
    return all
  }

  private chatPrompt(said: string, projectId: string | undefined, projects: Project[], runs: RunRecord[], history: ChatMessage[]): string {
    const now = this.opts.clock()
    const lines: string[] = [`Now: ${now.toString().slice(0, 21)}.`, 'PROJECTS (id | name | progress | open tasks | waiting on owner | recently done):']
    for (const p of projects.filter((x) => x.status === 'active')) {
      const open = buildPlan([p], now).slice(0, 5).map((i) => i.title)
      const done = p.activity.slice(-3).map((a) => p.brief?.plain[a.text] ?? tidyActivity(a.text))
      lines.push(`- ${p.id} | ${p.name} | ${p.progress}% | ${open.join('; ') || 'none'} | ${p.needsYou.map((n) => n.question).join('; ') || 'none'} | ${done.join('; ') || 'none'}`)
    }
    const recentRuns = runs.slice(0, 5)
    if (recentRuns.length) {
      lines.push('CLAUDE RUNS (newest first):')
      for (const r of recentRuns) lines.push(`- ${r.projectName}: ${r.goal.split('\n')[0]} | ${isActive(r) ? r.status : r.status}${r.summary ? ` | ${r.summary.split('\n')[0]}` : ''}`)
    }
    if (projectId) lines.push(`OPEN PROJECT: ${projectId} (the owner is looking at this one)`)
    const earlier = history.slice(-CONTEXT_MESSAGES)
    if (earlier.length) {
      lines.push('EARLIER IN THIS CONVERSATION:')
      for (const m of earlier) lines.push(`${m.from === 'you' ? 'Owner' : 'You'}: ${m.text}`)
    }
    lines.push(
      `OWNER SAYS: ${said}`,
      '',
      'Reply in 1 to 4 short sentences. If they ask what happened, answer from the projects and runs above.',
      'Actions you can take: addTask (a clear to-do in a project; use when they ask for something to be on the list) and',
      'startRun (offer to have Claude work on it; they must press a button to start). For startRun pick mode "propose"',
      'when the request is open-ended or they ask what you think, "do" for a small clear change, "goal" when they want you',
      'to keep going until something is finished (then set doneWhen). Only use project ids from the list. Never invent progress.'
    )
    return lines.join('\n')
  }

  private async save(all: ChatMessage[]): Promise<void> {
    await this.opts.store.writeJson(CHAT_FILE, all.slice(-KEEP_MESSAGES))
  }

  private id(now: Date): string {
    return `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  }
}
