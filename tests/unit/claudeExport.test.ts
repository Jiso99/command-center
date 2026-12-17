import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readClaudeExport } from '../../src/engine/claudeExport'
import { EngineService } from '../../src/engine/service'
import { fakeClaudeExport } from '../helpers/fake-export'

const NOW = new Date()
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-export-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe("Claude's data export", () => {
  it('lists Claude Projects with what they are about, newest first, without the starter project', async () => {
    const found = await readClaudeExport(fakeClaudeExport(path.join(tmp, 'a'), NOW))
    expect(found.map((p) => p.name)).toEqual(['English Discussion Post', 'nqdesk', 'Old Idea'])
    expect(found[0]!.about).toContain('About: Weekly discussion post')
    expect(found[0]!.about).toContain('third post of five')
    expect(found[0]!.files).toBe(1)
    expect(JSON.stringify(found)).not.toContain('Private chats summary')
  })

  it('reads the folder a Mac unpacks the zip into', async () => {
    const dir = path.join(tmp, 'unpacked')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'projects.json'), JSON.stringify([{ uuid: 'x', name: 'Folder Project', created_at: NOW.toISOString() }]))
    expect((await readClaudeExport(dir)).map((p) => p.name)).toEqual(['Folder Project'])
    expect((await readClaudeExport(path.join(dir, 'projects.json'))).length).toBe(1)
  })

  it('explains a wrong file plainly', async () => {
    const bad = path.join(tmp, 'notes.zip')
    fs.writeFileSync(bad, 'not a zip')
    await expect(readClaudeExport(bad)).rejects.toThrow(/isn't a zip from Claude's data export/)
  })

  it('imports picked projects, links one with the same name, and refreshes linked ones next time', async () => {
    const data = path.join(tmp, 'data')
    const svc = new EngineService({ dataDir: data, clock: () => NOW })
    await svc.handle({ type: 'createProject', name: 'NQDesk' })
    const file = fakeClaudeExport(path.join(tmp, 'b'), NOW)
    const first = await svc.fromClaudeExport(file)
    expect(first.candidates.map((c) => [c.name, c.suggested, c.existingName ?? null])).toEqual([
      ['English Discussion Post', true, null],
      ['nqdesk', true, 'NQDesk'],
      ['Old Idea', false, null]
    ])
    await svc.importProjects(undefined, first.candidates.filter((c) => c.suggested), false)
    const snap = await (svc as unknown as { store: { load(): Promise<{ projects: { name: string; claudeProject?: string; about?: string }[] }> } }).store.load()
    expect(snap.projects.map((p) => p.name).sort()).toEqual(['English Discussion Post', 'NQDesk'])
    expect(snap.projects.find((p) => p.name === 'NQDesk')!.claudeProject).toBe('p-nq')
    expect(snap.projects.find((p) => p.name === 'English Discussion Post')!.about).toContain('third post')

    const again = await svc.fromClaudeExport(file)
    expect(again.refreshed).toBe(2)
    expect(again.candidates.map((c) => c.name)).toEqual(['Old Idea'])
  })

  it('takes a project off the list without deleting it', async () => {
    const data = path.join(tmp, 'data2')
    const svc = new EngineService({ dataDir: data, clock: () => NOW })
    const id = (await svc.handle({ type: 'createProject', name: 'Downloads' })) as string
    expect(await svc.handle({ type: 'removeProject', projectId: id })).toBe(true)
    expect(await svc.handle({ type: 'removeProject', projectId: '..' })).toBe(false)
    expect(((await svc.handle({ type: 'projects' })) as unknown[]).length).toBe(0)
    expect(fs.readdirSync(path.join(data, '.archive')).some((d) => d.startsWith(`removed-${id}-`))).toBe(true)
  })
})

describe('one row per project', () => {
  it('folds a Claude Project into the GitHub or Claude Code row with the same name', async () => {
    const { withClaudeProjects } = await import('../../src/shared/candidates')
    const found = [{ key: 'cc:/x/NQDesk', name: 'NQDesk', folder: '/x/NQDesk', lastActive: '2026-12-01T00:00:00Z', sources: ['claude-code' as const], suggested: true }]
    const exported = [
      { key: 'cp:1', name: 'nqdesk', claudeProject: '1', about: 'About: bot', lastActive: '2026-12-10T00:00:00Z', sources: ['claude-project' as const], suggested: true },
      { key: 'cp:2', name: 'Essay', claudeProject: '2', lastActive: '2026-12-10T00:00:00Z', sources: ['claude-project' as const], suggested: true }
    ]
    const out = withClaudeProjects(found, exported)
    expect(out.map((c) => c.name)).toEqual(['Essay', 'NQDesk'])
    expect(out[1]).toMatchObject({ claudeProject: '1', about: 'About: bot', sources: ['claude-code', 'claude-project'], lastActive: '2026-12-10T00:00:00Z' })
    expect(found[0]!.sources).toEqual(['claude-code'])
  })
})
