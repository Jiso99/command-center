import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedSamples } from '../../src/engine/seed'
import { EngineService } from '../../src/engine/service'
import type { Briefing } from '../../src/shared/briefing'
import { prettyName, slugify, type ProjectDetail, type ProjectSummary } from '../../src/shared/projects'
import type { IdeaRow } from '../../src/shared/protocol'

const NOW = new Date(2026, 11, 17, 8, 12)
let dir: string
let service: EngineService

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-proj-'))
  service = new EngineService({ dataDir: dir, clock: () => NOW })
  await seedSamples(service.store, NOW)
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('names', () => {
  it('makes safe folder names and readable project names', () => {
    expect(slugify('My Roblox Game!')).toBe('my-roblox-game')
    expect(slugify('../../etc')).toBe('etc')
    expect(slugify('???')).toBe('project')
    expect(prettyName('command-center')).toBe('Command center')
    expect(prettyName('NQDesk')).toBe('NQDesk')
    expect(prettyName('RobloxGame')).toBe('Roblox Game')
  })
})

describe('project cards', () => {
  it('lists almost-finished projects first and flags cold ones', async () => {
    const list = (await service.handle({ type: 'projects' })) as ProjectSummary[]
    expect(list[0]).toMatchObject({ name: 'Roblox game', almostThere: true, needsYouCount: 1 })
    expect(list.find((p) => p.name === 'NQDesk')).toMatchObject({ cold: true, lastWorked: '8 days ago' })
  })

  it('splits a project into done, now, next and needs you', async () => {
    const d = (await service.handle({ type: 'project', projectId: 'school' })) as ProjectDetail
    expect(d.nowItem?.title).toBe('Finish the essay draft')
    expect(d.next.map((i) => i.title)).toEqual(['Read chapter 7'])
    expect(d.done[0]?.text).toBe('Essay outline finished.')
    expect(await service.handle({ type: 'project', projectId: 'nope' })).toBeNull()
  })

  it('adds tasks, tracks progress and finishes projects', async () => {
    const id = await service.handle({ type: 'addCommitment', projectId: 'school', title: 'Email the teacher', due: '2026-12-18', estimateMinutes: 15 })
    expect(id).toBe('email-the-teacher')
    await service.handle({ type: 'setProgress', projectId: 'school', commitmentId: 'essay-draft', progress: 85 })
    const b = (await service.handle({ type: 'briefing' })) as Briefing
    expect(b.doFirst).toMatchObject({ title: 'Finish the essay draft', progress: 85 })
    expect(b.greeting).toMatch(/one push from done/)

    await service.handle({ type: 'updateProject', projectId: 'roblox-game', patch: { status: 'done', progress: 100 } })
    const d = (await service.handle({ type: 'project', projectId: 'roblox-game' })) as ProjectDetail
    expect(d).toMatchObject({ status: 'done', progress: 100 })
    expect(d.done[0]?.text).toBe('Project finished. 100%.')
  })

  it('creates a new project with a unique folder', async () => {
    expect(await service.handle({ type: 'createProject', name: 'School' })).toBe('school-2')
  })
})

describe('Idea Lab', () => {
  it('parks ideas without touching the plan, then turns one into a task', async () => {
    const before = (await service.handle({ type: 'briefing' })) as Briefing
    await service.handle({ type: 'capture', text: '  A shop for pets  ', projectId: 'roblox-game' })
    await service.handle({ type: 'capture', text: 'Learn Rust' })
    const after = (await service.handle({ type: 'briefing' })) as Briefing
    expect(after.thenToday).toEqual(before.thenToday)

    let ideas = (await service.handle({ type: 'ideas' })) as IdeaRow[]
    expect(ideas.map((i) => i.text)).toEqual(['Learn Rust', 'A shop for pets'])
    expect(ideas[1]!.projectName).toBe('Roblox game')

    await service.handle({ type: 'promoteIdea', ideaId: ideas[1]!.id, projectId: 'roblox-game' })
    await service.handle({ type: 'setIdeaStatus', ideaId: ideas[0]!.id, status: 'archived' })
    ideas = (await service.handle({ type: 'ideas' })) as IdeaRow[]
    expect(ideas.map((i) => i.status)).toEqual(['promoted'])
    const d = (await service.handle({ type: 'project', projectId: 'roblox-game' })) as ProjectDetail
    expect(d.next.map((i) => i.title)).toContain('A shop for pets')
  })

  it('refuses an empty idea', async () => {
    await expect(service.handle({ type: 'capture', text: '   ' })).rejects.toThrow(/Nothing to capture/)
  })
})
