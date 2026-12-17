import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeAgent, cleanEnv } from '../../src/engine/agent'
import { Runner } from '../../src/engine/runner'
import { Store } from '../../src/engine/store'
import type { RunRecord } from '../../src/shared/runs'

let tmp: string
let repo: string
let store: Store
let updates: RunRecord[]

const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim()

async function waitFor(fn: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out; last: ${JSON.stringify(updates.at(-1)?.steps.map((x) => x.text))} ${updates.at(-1)?.status}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}

beforeEach(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'cc-runner-'))
  repo = path.join(tmp, 'essay')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(path.join(repo, 'README.md'), '# Essay\n')
  gitIn(repo, 'add', '-A')
  gitIn(repo, 'commit', '-q', '-m', 'first')
  store = new Store(path.join(tmp, 'data'))
  await store.createProject({ name: 'Essay', folder: repo, lastWorkedAt: '2026-12-16T10:00' })
  updates = []
})

afterEach(() => rmSync(tmp, { recursive: true, force: true }))

function runner(): Runner {
  return new Runner({ store, workRoot: path.join(tmp, 'runs'), agent: fakeAgent, onUpdate: (r) => updates.push(r) })
}

describe('a run', () => {
  it('works on its own branch, stops at the hard rules, waits for OKs, and commits its work', { timeout: 20_000 }, async () => {
    const r = runner()
    const run = await r.start({ projectId: 'essay', goal: 'Mark the essay done', mode: 'do' }, {})
    expect(run.branch).toMatch(/^claude\/mark-the-essay-done-/)

    // Balanced asks before running the tests.
    await waitFor(() => updates.at(-1)?.approval?.summary === 'Run: npm test')
    const asked = updates.at(-1)!
    expect(asked.status).toBe('waiting')
    expect(asked.steps.some((s) => s.kind === 'blocked' && s.text.includes('outside'))).toBe(true)
    expect(asked.steps.some((s) => s.kind === 'blocked' && s.text.includes('live trading'))).toBe(true)
    expect(r.answer(run.id, 'wrong-id', true)).toBe(false)
    expect(r.answer(run.id, asked.approval!.id, true)).toBe(true)

    // Pushing is sending outside: it asks even though the tests were allowed.
    await waitFor(() => updates.at(-1)?.approval?.summary === 'Run: git push origin HEAD')
    r.answer(run.id, updates.at(-1)!.approval!.id, false)

    await waitFor(() => updates.at(-1)?.status === 'done')
    const done = updates.at(-1)!
    expect(done.changedFiles).toBe(1)
    expect(done.costUsd).toBeCloseTo(0.42)
    expect(done.steps.map((s) => s.kind)).toContain('denied')

    // The work is on the branch; the owner's own checkout is untouched.
    expect(existsSync(path.join(repo, 'CLAUDE-WAS-HERE.md'))).toBe(false)
    expect(gitIn(repo, 'branch', '--show-current')).toBe('main')
    expect(gitIn(repo, 'show', `${done.branch}:CLAUDE-WAS-HERE.md`)).toContain('Mark the essay done')
    // The extra folder is cleaned up once the work is committed.
    expect(existsSync(done.workDir)).toBe(false)

    // Saved in the data folder, and noted in the project's activity.
    const saved = (await r.list('essay'))[0]!
    expect(saved.status).toBe('done')
    const activity = JSON.parse(readFileSync(store.safePath('projects', 'essay', 'activity.json'), 'utf8')) as { text: string }[]
    expect(activity.at(-1)!.text).toContain('Claude finished: Mark the essay done')
  })

  it('can be stopped while it waits', { timeout: 20_000 }, async () => {
    const r = runner()
    const run = await r.start({ projectId: 'essay', goal: 'Anything', mode: 'do' }, {})
    await waitFor(() => updates.at(-1)?.status === 'waiting')
    expect(r.stop(run.id)).toBe(true)
    await waitFor(() => updates.at(-1)?.status === 'stopped')
    expect(updates.at(-1)!.error).toBe('Stopped by you.')
    // What it wrote before stopping is kept on its branch.
    expect(updates.at(-1)!.changedFiles).toBe(1)
    expect(gitIn(repo, 'branch', '--list', 'claude/*')).toContain(updates.at(-1)!.branch)
  })

  it('"What do you think?" changes nothing, suggests a plan, and leaves no branch behind', { timeout: 20_000 }, async () => {
    const r = runner()
    await r.start({ projectId: 'essay', goal: 'Finish the essay', mode: 'propose' }, {})
    await waitFor(() => updates.at(-1)?.status === 'done')
    const done = updates.at(-1)!
    expect(done.tier).toBe('look')
    expect(done.summary).toMatch(/Done when:/)
    expect(done.steps.some((s) => s.kind === 'blocked' && /only looks/.test(s.text))).toBe(true)
    expect(done.changedFiles).toBe(0)
    expect(gitIn(repo, 'branch', '--list', 'claude/*')).toBe('')
  })

  it('refuses a project without a git folder', async () => {
    const file = store.safePath('projects', 'essay', 'project.json')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), folder: tmp }, null, 2))
    await expect(runner().start({ projectId: 'essay', goal: 'x', mode: 'goal' }, {})).rejects.toThrow(/git/)
    expect(readdirSync(tmp)).not.toContain('runs')
  })
})

describe('what Claude Code gets from this computer', () => {
  it('passes no tokens or keys except the Claude key it was given', () => {
    process.env.GITHUB_TOKEN = 'ghp_secret'
    process.env.TRADOVATE_PASSWORD = 'hunter2'
    const env = cleanEnv('sk-ant-test')
    expect(env.GITHUB_TOKEN).toBeUndefined()
    expect(env.TRADOVATE_PASSWORD).toBeUndefined()
    expect(env.ANTHROPIC_API_KEY).toBe('sk-ant-test')
    expect(env.PATH ?? env.Path).toBeDefined()
    delete process.env.GITHUB_TOKEN
    delete process.env.TRADOVATE_PASSWORD
  })
})
