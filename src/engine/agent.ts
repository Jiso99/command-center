/**
 * The part that talks to Claude. The runner hands it a goal, a folder and a
 * gate; every tool call goes through the gate (the hard rules and the tier)
 * before it happens. `sdkAgent` uses the Claude Agent SDK; `fakeAgent` is a
 * scripted stand-in for tests that goes through the very same gate.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'

export type GateResult = { allow: true } | { allow: false; reason: string }

export interface AgentOptions {
  cwd: string
  prompt: string
  /** Extra instructions added to Claude's own. */
  rules: string
  gate: (tool: string, input: Record<string, unknown>) => Promise<GateResult>
  /** Something worth showing in the run view. */
  onStep: (kind: 'think' | 'note', text: string) => void
  onCost: (usd: number) => void
  signal: AbortSignal
  maxBudgetUsd: number
  /** The Claude Code program the SDK drives. */
  claudePath?: string
  /** When set, used instead of this computer's Claude sign-in. */
  apiKey?: string
}

export interface AgentResult {
  ok: boolean
  summary: string
  costUsd: number
  /** Set when it stopped for a reason the owner should see. */
  error?: string
}

export type Agent = (opts: AgentOptions) => Promise<AgentResult>

/** Only these reach Claude Code: no tokens, keys or account details from this computer. */
const PASS_ENV = [
  'PATH', 'Path', 'PATHEXT', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'COMSPEC', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'LANG', 'LC_ALL',
  'SHELL', 'USER', 'USERNAME', 'LOGNAME', 'TERM', 'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR', 'NUMBER_OF_PROCESSORS', 'OS',
  'PROCESSOR_ARCHITECTURE', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'
]

export function cleanEnv(apiKey?: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const k of PASS_ENV) {
    const v = process.env[k]
    if (v !== undefined) env[k] = v
  }
  if (apiKey) env.ANTHROPIC_API_KEY = apiKey
  // No auto-updates or telemetry from inside a run.
  env.DISABLE_AUTOUPDATER = '1'
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
  return env
}

const AUTH_ERRORS = new Set(['authentication_failed', 'oauth_org_not_allowed', 'account_on_hold', 'verification_required', 'billing_error'])
export const SIGN_IN_NEEDED =
  "Claude isn't signed in on this computer. Paste an API key under Claude's work, or sign in to Claude Code on this computer once."

export const sdkAgent: Agent = async (opts) => {
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const abort = new AbortController()
  opts.signal.addEventListener('abort', () => abort.abort(), { once: true })
  let cost = 0
  let summary = ''
  let error: string | undefined

  const gateHook = async (input: unknown) => {
    const i = input as { tool_name?: string; tool_input?: unknown }
    const verdict = await opts.gate(String(i.tool_name ?? ''), (i.tool_input ?? {}) as Record<string, unknown>)
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse' as const,
        permissionDecision: verdict.allow ? ('allow' as const) : ('deny' as const),
        permissionDecisionReason: verdict.allow ? 'Allowed by Command Center' : verdict.reason
      }
    }
  }

  const q = query({
    prompt: opts.prompt,
    options: {
      cwd: opts.cwd,
      abortController: abort,
      pathToClaudeCodeExecutable: opts.claudePath,
      // Don't load any settings from this computer: the rules here are the only rules.
      settingSources: [],
      permissionMode: 'default',
      maxBudgetUsd: opts.maxBudgetUsd,
      env: cleanEnv(opts.apiKey),
      systemPrompt: { type: 'preset', preset: 'claude_code', append: opts.rules },
      hooks: { PreToolUse: [{ hooks: [gateHook], timeout: 24 * 3600, onFailure: 'block' }] },
      // Anything that still asks for permission goes through the same gate.
      canUseTool: async (tool, input) => {
        const v = await opts.gate(tool, input)
        return v.allow ? { behavior: 'allow' } : { behavior: 'deny', message: v.reason }
      }
    }
  })

  try {
    for await (const m of q) {
      if (m.type === 'assistant') {
        if (m.error && AUTH_ERRORS.has(m.error)) error = SIGN_IN_NEEDED
        for (const block of m.message.content ?? []) {
          if (block.type === 'text' && block.text.trim()) {
            summary = block.text.trim()
            opts.onStep('think', firstLine(block.text))
          }
        }
      } else if (m.type === 'result') {
        cost = m.total_cost_usd ?? cost
        opts.onCost(cost)
        if (m.subtype === 'success') summary = m.result || summary
        else if (m.subtype === 'error_max_budget_usd') error = `Stopped at the spend cap ($${opts.maxBudgetUsd}).`
        else if (m.subtype === 'error_max_turns') error = 'Stopped after too many steps.'
        else error = error ?? 'Claude stopped with an error.'
      }
    }
  } catch (err) {
    if (opts.signal.aborted) return { ok: false, summary, costUsd: cost, error: 'Stopped.' }
    const message = (err as Error).message
    error = /auth|log ?in|api key|401/i.test(message) ? SIGN_IN_NEEDED : message
  }
  return { ok: !error, summary, costUsd: cost, error }
}

function firstLine(text: string): string {
  const line = text.trim().split('\n').find((l) => l.trim()) ?? ''
  return line.length > 200 ? `${line.slice(0, 197)}…` : line
}

/**
 * A scripted run for tests. It reads, edits, asks to run the tests, tries a
 * few things the hard rules must stop, and saves a file, all through the gate.
 */
export const fakeAgent: Agent = async (opts) => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const tryTool = async (tool: string, input: Record<string, unknown>, act?: () => Promise<void>) => {
    if (opts.signal.aborted) throw new Error('Stopped.')
    const v = await opts.gate(tool, input)
    if (v.allow && act) await act()
    await wait(150)
    return v.allow
  }
  try {
    opts.onStep('think', 'Looking at the project first.')
    await tryTool('Read', { file_path: path.join(opts.cwd, 'README.md') })
    if (/what do you think\?/i.test(opts.prompt)) {
      // "What do you think?": look, try one change (the rules must refuse it), then suggest a plan.
      await tryTool('Write', { file_path: path.join(opts.cwd, 'PLAN.md'), content: 'x' }, () => fs.writeFile(path.join(opts.cwd, 'PLAN.md'), 'x'))
      opts.onCost(0.08)
      return {
        ok: true,
        summary: '1. Write the ending in a new section.\n2. Read it aloud once and fix what sounds off.\nDone when: the draft has an ending.',
        costUsd: 0.08
      }
    }
    await tryTool('Read', { file_path: path.join(opts.cwd, '..', '..', 'secrets.txt') })
    opts.onStep('think', 'Writing the change.')
    const file = path.join(opts.cwd, 'CLAUDE-WAS-HERE.md')
    await tryTool('Write', { file_path: file, content: `# Done\n\n${opts.prompt.split('\n')[0]}\n` }, () =>
      fs.writeFile(file, `# Done\n\n${opts.prompt.split('\n')[0]}\n`, 'utf8')
    )
    await tryTool('Bash', { command: 'python bot.py --live' })
    await tryTool('Bash', { command: 'npm test' })
    await tryTool('Bash', { command: 'git push origin HEAD' })
    opts.onCost(0.42)
    return { ok: true, summary: 'Added CLAUDE-WAS-HERE.md with the goal. The tests were not run.', costUsd: 0.42 }
  } catch (err) {
    return { ok: false, summary: '', costUsd: 0.1, error: (err as Error).message }
  }
}
