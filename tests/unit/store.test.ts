import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ensureDataFolder, seedSamples } from '../../src/engine/seed'
import { EngineService } from '../../src/engine/service'
import { Store } from '../../src/engine/store'
import type { Briefing } from '../../src/shared/briefing'

const NOW = new Date(2026, 11, 17, 8, 12)
let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cc-store-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('store', () => {
  it('seeds sample projects once, as readable files', async () => {
    const store = new Store(dir)
    expect(await seedSamples(store, NOW)).toBe(true)
    expect(await seedSamples(store, NOW)).toBe(false)
    const snap = await store.load()
    expect(snap.problems).toEqual([])
    expect(snap.projects.map((p) => p.id)).toContain('school')
    expect(readFileSync(path.join(dir, 'README.txt'), 'utf8')).toContain('sample')
  })

  it('refuses to touch anything outside the data folder', () => {
    const store = new Store(dir)
    expect(() => store.safePath('..', 'elsewhere.json')).toThrow(/outside the data folder/)
    expect(() => store.safePath('projects', '..', '..', 'x')).toThrow(/outside the data folder/)
    expect(() => store.safePath(path.resolve(os.tmpdir(), 'x.json'))).toThrow(/outside the data folder/)
    expect(store.safePath('projects', 'a', 'project.json')).toContain(dir)
  })

  it('rejects a project id that tries to escape the folder', async () => {
    const service = new EngineService({ dataDir: dir, clock: () => NOW })
    await expect(service.handle({ type: 'markDone', projectId: '../../etc', commitmentId: 'x' })).rejects.toThrow(
      /outside the data folder/
    )
  })

  it('reports broken files without losing the rest', async () => {
    const store = new Store(dir)
    await seedSamples(store, NOW)
    writeFileSync(path.join(dir, 'projects', 'school', 'project.json'), '{ nope')
    writeFileSync(path.join(dir, 'projects', 'nqdesk', 'commitments.json'), JSON.stringify([{ id: 'x' }]))
    const snap = await store.load()
    expect(snap.problems.map((p) => p.file)).toEqual([
      path.join('projects', 'nqdesk', 'commitments.json'),
      path.join('projects', 'school', 'project.json')
    ])
    expect(snap.projects.map((p) => p.id)).not.toContain('school')
    expect(snap.projects.length).toBe(4)
  })

  it('marks done, pushes back and resolves, writing to disk', async () => {
    const service = new EngineService({ dataDir: dir, clock: () => NOW })
    await seedSamples(service.store, NOW)

    expect(await service.handle({ type: 'pushBack', projectId: 'school', commitmentId: 'essay-draft' })).toBe(true)
    let saved = JSON.parse(readFileSync(path.join(dir, 'projects', 'school', 'commitments.json'), 'utf8'))
    expect(saved[0]).toMatchObject({ timesPushedBack: 1, due: '2026-12-18T23:59' })

    expect(await service.handle({ type: 'markDone', projectId: 'school', commitmentId: 'essay-draft' })).toBe(true)
    expect(await service.handle({ type: 'markDone', projectId: 'school', commitmentId: 'essay-draft' })).toBe(false)
    saved = JSON.parse(readFileSync(path.join(dir, 'projects', 'school', 'commitments.json'), 'utf8'))
    expect(saved[0]).toMatchObject({ done: true, doneAt: '2026-12-17T08:12' })

    expect(await service.handle({ type: 'resolveNeed', projectId: 'roblox-game', itemId: 'publish-leaderboard' })).toBe(true)
    const b = (await service.handle({ type: 'briefing' })) as Briefing
    expect(b.needsYou.map((n) => n.itemId)).toEqual(['try-first-build'])
    expect(b.doFirst?.title).toBe('Review the backtest results')
  })
})
