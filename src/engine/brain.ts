/**
 * Asking Claude for an answer in a fixed shape (no tools, no files): the chat,
 * recommended next steps, and plain-language summaries. Uses the same Claude
 * Code program and sign-in as runs. `fakeBrain` is a stand-in for tests.
 */
import os from 'node:os'
import { z } from 'zod'
import { cleanEnv, SIGN_IN_NEEDED } from './agent'

export interface Credentials {
  claudePath?: string
  apiKey?: string
}

export type BrainTask = 'chat' | 'brief'

export interface Brain {
  ask<T>(task: BrainTask, prompt: string, schema: z.ZodType<T>, creds: Credentials): Promise<T>
}

const SYSTEM = [
  'You are Claude inside Command Center, a desktop app that helps its owner finish what they start (they call themselves a "90%er").',
  'The owner does not code. Write short, plain sentences: no jargon, no code, no commit-speak, no markdown headings.',
  'Be warm but direct, and never pad. Answer only in the requested JSON shape.'
].join('\n')

/** The answer's shape for Claude Code, without the "$schema" line it refuses. */
export function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>
  return rest
}

export const sdkBrain: Brain = {
  async ask(_task, prompt, schema, creds) {
    const { query } = await import('@anthropic-ai/claude-agent-sdk')
    const q = query({
      prompt,
      options: {
        cwd: os.tmpdir(),
        tools: [],
        settingSources: [],
        maxTurns: 3,
        maxBudgetUsd: 1,
        pathToClaudeCodeExecutable: creds.claudePath,
        env: cleanEnv(creds.apiKey),
        systemPrompt: SYSTEM,
        outputFormat: { type: 'json_schema', schema: jsonSchema(schema) }
      }
    })
    let out: unknown
    let error: string | undefined
    try {
      for await (const m of q) {
        if (m.type === 'assistant' && m.error && /auth|billing|verification|account/.test(m.error)) error = SIGN_IN_NEEDED
        if (m.type === 'result') {
          if (m.subtype === 'success') out = m.structured_output
          else error = error ?? "Claude couldn't answer just now. Try again in a moment."
        }
      }
    } catch (err) {
      const message = (err as Error).message
      throw new Error(/auth|log ?in|api key|401/i.test(message) ? SIGN_IN_NEEDED : message)
    }
    if (error) throw new Error(error)
    const parsed = schema.safeParse(out)
    if (!parsed.success) throw new Error("Claude's answer came back in the wrong shape. Try again.")
    return parsed.data
  }
}

/** A stand-in for tests: answers from the prompt with fixed rules, no network. */
export const fakeBrain: Brain = {
  async ask(task, prompt, schema) {
    await new Promise((r) => setTimeout(r, 120))
    let answer: unknown
    if (task === 'brief') {
      const texts = [...prompt.matchAll(/^- DONE: (.+)$/gm)].map((m) => m[1]!)
      answer = {
        steps: [
          { title: 'Write down what "finished" means for this project', why: 'A clear finish line makes the last 10% easy to see.', minutes: 10 },
          { title: 'Do the smallest next piece today', why: 'It has been waiting; one short session gets it moving.', minutes: 25 }
        ],
        plain: texts.map((t) => ({ original: t, plain: `In plain words: ${t.replace(/\s*\(#\d+\)$/, '').replace(/\.$/, '').toLowerCase()}` }))
      }
    } else {
      const said = /^OWNER SAYS: (.+)$/m.exec(prompt)?.[1] ?? ''
      const project = /^OPEN PROJECT: (\S+)/m.exec(prompt)?.[1] ?? /^- (\S+) \|/m.exec(prompt)?.[1] ?? ''
      if (/^add /i.test(said)) {
        const title = said.replace(/^add /i, '').replace(/ to .*$/i, '')
        answer = { reply: `Added "${title}" to the plan.`, actions: [{ kind: 'addTask', projectId: project, title }] }
      } else if (/^(fix|build|make|finish) /i.test(said)) {
        answer = { reply: 'I can take that on. Want me to look first and suggest a plan?', actions: [{ kind: 'startRun', projectId: project, goal: said, mode: 'propose' }] }
      } else {
        answer = { reply: `Here's where things stand: ${/^STATUS: (.+)$/m.exec(prompt)?.[1] ?? 'nothing new.'}`, actions: [] }
      }
    }
    return schema.parse(answer)
  }
}
