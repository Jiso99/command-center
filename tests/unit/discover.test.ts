import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { claudeCodeProjects, mergeCandidates } from '../../src/engine/discover'
import { EngineService } from '../../src/engine/service'
import { seedSamples } from '../../src/engine/seed'
import type { DiscoverResult } from '../../src/shared/protocol'
import { FAKE_TOKEN, fakeClaudeHistory, startFakeGithub } from '../helpers/fake-github'

const NOW = new Date()
let gh: Awaited<ReturnType<typeof startFakeGithub>>
let tmp: string

beforeAll(async () => {
  gh = await startFakeGithub(NOW)
  process.env.COMMAND_CENTER_GITHUB_API = gh.url
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-discover-'))
})
afterAll(async () => {
  await gh.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('Claude Code history', () => {
  it('finds project folders from session logs, read only', async () => {
    const home = path.join(tmp, 'home1')
    fakeClaudeHistory(fs, path, home, ['/Users/sam/code/NQDesk', 'C:\\Users\\sam\\games\\tycoon'])
    const found = await claudeCodeProjects(home)
    expect(found.map((f) => f.folder).sort()).toEqual(['/Users/sam/code/NQDesk', 'C:\\Users\\sam\\games\\tycoon'].sort())
  })

  it('returns nothing when Claude Code was never used', async () => {
    expect(await claudeCodeProjects(path.join(tmp, 'nobody'))).toEqual([])
  })
})

describe('merging what was found', () => {
  it('joins a repo and a local folder with the same name, and ticks recent ones', () => {
    const repos = [
      { full_name: 'sam/NQDesk', name: 'NQDesk', description: null, pushed_at: '2026-12-10T00:00:00Z', archived: false, fork: false },
      { full_name: 'sam/old', name: 'old', description: null, pushed_at: '2025-01-01T00:00:00Z', archived: false, fork: false }
    ]
    const local = [
      { folder: '/Users/sam/code/nqdesk', lastActive: '2026-12-16T00:00:00Z' },
      { folder: 'C:\\games\\tycoon', lastActive: '2026-12-01T00:00:00Z' }
    ]
    const out = mergeCandidates(repos, local, new Date('2026-12-17T00:00:00Z'))
    expect(out.map((c) => c.name)).toEqual(['NQDesk', 'Tycoon', 'Old'])
    expect(out[0]).toMatchObject({ sources: ['github', 'claude-code'], folder: '/Users/sam/code/nqdesk', suggested: true })
    expect(out[2]!.suggested).toBe(false)
  })
})

describe('setup from GitHub', () => {
  it('finds repositories, imports them with recent commits, and puts samples away', async () => {
    const dir = path.join(tmp, 'data')
    const home = path.join(tmp, 'home2')
    fakeClaudeHistory(fs, path, home, ['/Users/sam/code/roblox-obby', '/Users/sam/school/essays'])
    const service = new EngineService({ dataDir: dir, homeDir: home })
    await seedSamples(service.store, NOW)

    const found = (await service.handle({ type: 'discover', token: FAKE_TOKEN })) as DiscoverResult
    expect(found.githubLogin).toBe('sam')
    expect(found.candidates.map((c) => c.name)).toEqual(expect.arrayContaining(['NQDesk', 'Roblox obby', 'Essays', 'Old site']))
    expect(found.candidates.find((c) => c.name === 'Old site')!.suggested).toBe(false)
    expect(found.candidates.some((c) => c.github === 'sam/archived')).toBe(false)

    const picks = found.candidates.filter((c) => c.suggested)
    expect(await service.handle({ type: 'import', token: FAKE_TOKEN, picks, archiveSamples: true })).toBe(picks.length)

    const snap = await service.store.load()
    expect(snap.projects.some((p) => p.sample)).toBe(false)
    const nq = snap.projects.find((p) => p.github === 'sam/nq-desk')!
    expect(nq.name).toBe('NQDesk')
    expect(nq.activity.map((a) => a.text)).toEqual(['Add backtest report.', 'Tune the entry filter.'])
    expect(fs.readdirSync(path.join(dir, '.archive')).length).toBe(5)

    // Scanning again does not offer what was already added.
    const again = (await service.handle({ type: 'discover', token: FAKE_TOKEN })) as DiscoverResult
    expect(again.candidates.map((c) => c.name)).toEqual(['Old site'])
  })

  it('explains a bad token in plain words', async () => {
    const service = new EngineService({ dataDir: path.join(tmp, 'data3') })
    const found = (await service.handle({ type: 'discover', token: 'wrong' })) as DiscoverResult
    expect(found.githubError).toMatch(/did not accept that token/)
  })
})

describe('folders that are not projects', () => {
  it('skips the home folder, Windows profiles, drive roots and everyday folders', async () => {
    const { looksLikeProject } = await import('../../src/engine/discover')
    for (const f of ['/Users/sam', '/Users/sam/', 'C:\\Users\\sam', 'C:\\', '/Users/sam/Downloads', 'C:\\Users\\sam\\Desktop', '/home/sam/Documents', '/'])
      expect(looksLikeProject(f, '/Users/sam'), f).toBe(false)
    for (const f of ['/Users/sam/code/NQDesk', 'C:\\Users\\sam\\games\\tycoon', '/Users/sam/Downloads/roblox-obby', 'D:\\work\\essays'])
      expect(looksLikeProject(f, '/Users/sam'), f).toBe(true)
  })
})
