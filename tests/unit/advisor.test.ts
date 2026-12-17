import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { Advisor } from '../../src/engine/advisor'
import { fakeAgent } from '../../src/engine/agent'
import { fakeBrain, type Brain } from '../../src/engine/brain'
import { Runner } from '../../src/engine/runner'
import { Store } from '../../src/engine/store'
import { tidyActivity } from '../../src/shared/brain'

let tmp: string
let store: Store
let calls: number
const now = new Date('2026-12-17T10:00:00')

/** The test stand-in, counting how often Claude is asked. */
const counting: Brain = {
  ask<T>(task: 'chat' | 'brief', prompt: string, schema: z.ZodType<T>, creds: object) {
    calls++
    return fakeBrain.ask(task, prompt, schema, creds)
  }
}

function advisor(brain: Brain = counting): Advisor {
  const runner = new Runner({ store, workRoot: path.join(tmp, 'runs'), agent: fakeAgent, onUpdate: () => undefined, clock: () => now })
  return new Advisor({ store, brain, runner, clock: () => now })
}

beforeEach(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'cc-advisor-'))
  store = new Store(path.join(tmp, 'data'))
  await store.createProject({ name: 'Essay', lastWorkedAt: '2026-12-16T10:00' }, [{ at: '2026-12-16T09:00', text: 'feat: outline the essay (#4)' }])
  calls = 0
})

afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('next steps', () => {
  it('are made once, kept, and made again only when the project changes', async () => {
    const a = advisor()
    const first = await a.brief('essay', {})
    expect(first.steps.length).toBeGreaterThan(0)
    expect(first.plain['feat: outline the essay (#4)']).toMatch(/outline the essay/)
    await a.brief('essay', {})
    expect(calls).toBe(1)
    // Adding one of the suggestions to the plan doesn't make Claude think again.
    await store.addCommitment('essay', { title: first.steps[0]!.title }, now)
    await a.brief('essay', {})
    expect(calls).toBe(1)
    // Something new getting done does.
    await store.noteActivity('essay', 'Intro written.', now)
    await a.brief('essay', {})
    expect(calls).toBe(2)
    // And "Think again" always does.
    await a.brief('essay', {}, true)
    expect(calls).toBe(3)
  })
})

describe('the chat', () => {
  it('adds tasks to the plan, offers runs without starting them, and keeps the conversation', async () => {
    const a = advisor()
    let all = await a.chat('add Call the printer', 'essay', {})
    expect(all.at(-1)!.actions?.[0]).toMatchObject({ kind: 'addTask', projectName: 'Essay', title: 'Call the printer', status: 'done' })
    expect((await store.load()).projects[0]!.commitments.map((c) => c.title)).toContain('Call the printer')

    all = await a.chat('fix the intro', 'essay', {})
    const offer = all.at(-1)!
    expect(offer.actions?.[0]).toMatchObject({ kind: 'startRun', mode: 'propose', status: 'proposed' })
    all = await a.chatAction(offer.id, 0, false, {})
    expect(all.at(-1)!.actions?.[0]).toMatchObject({ status: 'dismissed' })
    expect((await a.messages()).length).toBe(4)
  })

  it('shows a problem as Claude\'s reply instead of failing', async () => {
    const broken: Brain = { ask: () => Promise.reject(new Error("Claude isn't signed in on this computer.")) }
    const all = await advisor(broken).chat('hello', undefined, {})
    expect(all.at(-1)).toMatchObject({ from: 'claude', error: true, text: "Claude isn't signed in on this computer." })
  })

  it('ignores actions on projects that do not exist', async () => {
    const liar: Brain = {
      ask: <T,>(_t: string, _p: string, schema: z.ZodType<T>) => Promise.resolve(schema.parse({ reply: 'Done.', actions: [{ kind: 'addTask', projectId: 'nope', title: 'x' }] }))
    }
    const all = await advisor(liar).chat('add x', undefined, {})
    expect(all.at(-1)!.actions).toBeUndefined()
  })
})

describe('plain activity', () => {
  it('drops commit-message habits', () => {
    expect(tidyActivity('feat(ui): add the leaderboard (#12)')).toBe('Add the leaderboard')
    expect(tidyActivity('Fix daily rewards\n\nlong body')).toBe('Fix daily rewards')
    expect(tidyActivity('Essay outline finished.')).toBe('Essay outline finished.')
  })
})

describe('the answer shape sent to Claude Code', () => {
  it('leaves out the "$schema" line Claude Code refuses', async () => {
    const { jsonSchema } = await import('../../src/engine/brain')
    const { z } = await import('zod')
    const s = jsonSchema(z.object({ reply: z.string() }))
    expect(s.$schema).toBeUndefined()
    expect(s.type).toBe('object')
  })
})
