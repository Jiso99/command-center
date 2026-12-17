/**
 * The hard rules and the autonomy tiers, as code. Every tool call Claude makes
 * during a run is judged here before it happens (see runner.ts), in every tier:
 *
 * - No real-money actions, and no reading of secrets files.
 * - No destructive changes outside the project folder, and no leaving the run's branch.
 * - Nothing is sent outside without approval.
 * - The folder boundary: files outside the run's folder are off limits.
 *
 * Spend and time caps are enforced by the runner.
 */
import path from 'node:path'
import type { Tier } from '../shared/runs'

export type Verdict = { kind: 'allow' } | { kind: 'ask'; reason: string } | { kind: 'deny'; reason: string }

export interface RuleContext {
  /** The run's folder. Nothing outside it may be read or changed. */
  root: string
  tier: Tier
  /** Windows paths compare without case. Defaults to this computer's system. */
  platform?: NodeJS.Platform
}

const allow: Verdict = { kind: 'allow' }
const LOOK_ONLY = 'This run only looks and suggests a plan; it changes and runs nothing.'
const ask = (reason: string): Verdict => ({ kind: 'ask', reason })
const deny = (reason: string): Verdict => ({ kind: 'deny', reason })

/** Tools that only look at files. */
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead'])
/** Tools that change files. */
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
/** Tools that run commands. */
const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'BashOutput', 'KillShell', 'KillBash'])
/** Tools that read from the internet. */
const WEB_TOOLS = new Set(['WebFetch', 'WebSearch'])
/** Claude's own bookkeeping, which touches nothing outside the conversation. */
const INTERNAL_TOOLS = new Set([
  'TodoWrite', 'TodoRead', 'Task', 'Agent', 'ExitPlanMode', 'EnterPlanMode', 'ToolSearch', 'TaskCreate', 'TaskUpdate',
  'TaskGet', 'TaskList', 'TaskOutput', 'TaskStop', 'StructuredOutput'
])

/** Brokers, exchanges and payment services: no run may touch them. */
const MONEY =
  /\b(stripe|paypal|venmo|plaid|tradovate|ninjatrader|rithmic|ibkr|interactive ?brokers|alpaca|tradestation|tastytrade|tastyworks|schwab|td ?ameritrade|robinhood|webull|etrade|coinbase|binance|kraken|bybit|metamask|wallet\.(json|dat))\b|--live\b|\blive[-_ ]?trad/i

/** Files that usually hold passwords, keys or account details. */
const SECRET_FILE = /(^|[\\/])(\.env(\.[\w.-]*)?|\.npmrc|\.netrc|\.pypirc|id_rsa|id_ed25519|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|[^\\/]*\.(pem|key|p12|pfx|keystore))$/i

/** Commands that send something out of this computer. */
const SENDS: [RegExp, string][] = [
  [/\bgit\s+(push|send-email|request-pull)\b/, 'push code to the internet'],
  [/\bgh\s+(pr|issue|release|repo|gist|api|workflow|secret)\b/, 'post to GitHub'],
  [/\b(npm|yarn|pnpm|bun)\s+publish\b|\btwine\s+upload\b|\bcargo\s+publish\b|\bgem\s+push\b/, 'publish a package'],
  [/\bdocker\s+push\b|\b(vercel|netlify|firebase|fly|flyctl|heroku|wrangler)\b.*\b(deploy|publish|release)\b|\bvercel\b\s*(--prod)?\s*$/, 'deploy to the internet'],
  [/\bcurl\b[^|;&]*\s(-d|--data[\w-]*|-F|--form|-T|--upload-file|-X\s*(POST|PUT|PATCH|DELETE))\b/i, 'send data to a website'],
  [/\b(wget)\b[^|;&]*--(post|method|body)/i, 'send data to a website'],
  [/\b(Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b[^|;&]*-(Method\s+(Post|Put|Patch|Delete)|Body|InFile)\b/i, 'send data to a website'],
  [/\b(ssh|scp|sftp|ftp|rsync)\b/, 'connect to another computer'],
  [/\b(sendmail|mailx?|mutt)\b/, 'send email']
]

/** Command words that delete or overwrite. */
const DESTRUCTIVE = /\b(rm|rmdir|rd|del|erase|unlink|shred|mv|move|cp|copy|xcopy|robocopy|rsync|dd|mkfs|format|truncate|chmod|chown|chgrp|ln|tee|Remove-Item|Move-Item|Copy-Item|Set-Content|Clear-Content|Out-File|New-Item)\b|>{1,2}/i

/** git commands that would leave or rewrite the run's branch, or touch other branches. */
const BRANCH_ESCAPE =
  /\bgit\s+(checkout|switch|worktree|stash|filter-branch|filter-repo|update-ref|symbolic-ref|reflog\s+(delete|expire))\b|\bgit\s+branch\s+(-[dDmMcCf]|--delete|--move|--force)|\bgit\s+reset\s+--hard\s+\S|\bgit\s+rebase\b|\bgit\s+config\s+--global\b|\bgit\s+remote\s+(add|set-url|rename|remove)\b/

/** Places it is always fine to send output to. */
const HARMLESS = /^(\/dev\/(null|stdout|stderr)|nul|\$null)$/i

/** Commands that escape the rules altogether. */
const ESCALATE = /\b(sudo|doas|runas|su\s+-|Start-Process\b[^|;&]*-Verb\s+RunAs)\b/i

export function judge(tool: string, input: Record<string, unknown>, ctx: RuleContext): Verdict {
  if (tool.startsWith('mcp__')) return deny('Runs do not use outside connections yet.')

  if (READ_TOOLS.has(tool) || EDIT_TOOLS.has(tool)) {
    const target = filePath(input)
    if (target !== undefined) {
      if (!inside(ctx.root, target, ctx.platform)) return deny("That is outside this project's folder.")
      if (SECRET_FILE.test(target)) return deny(`${path.basename(target)} may hold passwords or keys, so runs never open it.`)
    }
    if (READ_TOOLS.has(tool)) return allow
    if (ctx.tier === 'look') return deny(LOOK_ONLY)
    return ctx.tier === 'supervised' ? ask('Supervised runs ask before every change.') : allow
  }

  if (SHELL_TOOLS.has(tool)) {
    if (tool !== 'Bash' && tool !== 'PowerShell') return allow // reading or stopping its own command
    const command = String(input.command ?? '')
    const hard = commandRules(command, ctx)
    if (hard) return hard
    if (ctx.tier === 'look') return deny(LOOK_ONLY)
    return ctx.tier === 'goal' ? allow : ask(`${tierName(ctx.tier)} runs ask before running commands.`)
  }

  if (WEB_TOOLS.has(tool)) {
    const text = JSON.stringify(input)
    if (MONEY.test(text)) return deny('Runs never touch brokers, exchanges or payments.')
    if (ctx.tier === 'look') return deny(LOOK_ONLY)
    return ctx.tier === 'goal' ? allow : ask(`${tierName(ctx.tier)} runs ask before using the internet.`)
  }

  if (INTERNAL_TOOLS.has(tool)) return allow
  return ask(`${tool} is not something runs normally do.`)
}

function commandRules(command: string, ctx: RuleContext): Verdict | undefined {
  if (MONEY.test(command)) return deny('Runs never touch brokers, exchanges, payments or live trading.')
  if (ESCALATE.test(command)) return deny('Runs never ask for administrator rights.')
  if (BRANCH_ESCAPE.test(command)) return deny("Runs stay on their own branch and don't change other branches.")
  for (const word of pathWords(command)) {
    if (SECRET_FILE.test(word)) return deny(`${path.basename(word)} may hold passwords or keys, so runs never open it.`)
  }
  if (DESTRUCTIVE.test(command)) {
    for (const word of pathWords(command)) {
      if (looksLikePath(word) && !HARMLESS.test(word) && !inside(ctx.root, word, ctx.platform)) {
        return deny(`That would change ${word}, which is outside this project's folder.`)
      }
    }
  }
  for (const [pattern, what] of SENDS) {
    if (pattern.test(command)) return ask(`This would ${what}. Nothing leaves this computer without your OK.`)
  }
  return undefined
}

function tierName(t: Tier): string {
  return t === 'look' ? 'Look-only' : t === 'supervised' ? 'Supervised' : t === 'balanced' ? 'Balanced' : 'Run-to-goal'
}

function filePath(input: Record<string, unknown>): string | undefined {
  for (const key of ['file_path', 'notebook_path', 'path']) {
    const v = input[key]
    if (typeof v === 'string' && v.trim()) return v
  }
  return undefined
}

/** Words in a command that could be file paths (quotes removed). */
function pathWords(command: string): string[] {
  const words = command.match(/"[^"]*"|'[^']*'|[^\s;&|<>()]+/g) ?? []
  return words.map((w) => w.replace(/^["']|["']$/g, '')).filter((w) => w && !w.startsWith('-'))
}

function looksLikePath(word: string): boolean {
  return /^(\/|~|\.\.|[A-Za-z]:[\\/]|\\\\|\$HOME|%USERPROFILE%|\$env:)/.test(word) || /(^|[\\/])\.\.([\\/]|$)/.test(word)
}

/** True when `target` (absolute, or relative to root) is root or inside it. */
export function inside(root: string, target: string, platform: NodeJS.Platform = process.platform): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix
  if (/^(~|\$HOME|%USERPROFILE%|\$env:)/i.test(target)) return false
  // A Windows path on another system (or a network share) is never inside.
  if (platform !== 'win32' && /^([A-Za-z]:[\\/]|\\\\)/.test(target)) return false
  const full = p.resolve(root, target)
  const rel = p.relative(p.resolve(root), full)
  const same = platform === 'win32' || platform === 'darwin' ? rel.toLowerCase() : rel
  return !same.startsWith('..') && !p.isAbsolute(same)
}

/** A one-line, plain description of a tool call for the run view. */
export function describe(tool: string, input: Record<string, unknown>, root: string): string {
  const rel = (f: unknown) => {
    const s = String(f ?? '')
    const r = path.relative(root, path.resolve(root, s))
    return r && !r.startsWith('..') ? r : s
  }
  switch (tool) {
    case 'Read':
      return `Read ${rel(input.file_path)}`
    case 'Write':
      return `Write ${rel(input.file_path)}`
    case 'Edit':
    case 'MultiEdit':
      return `Edit ${rel(input.file_path)}`
    case 'NotebookEdit':
      return `Edit ${rel(input.notebook_path)}`
    case 'Glob':
      return `Look for ${String(input.pattern ?? 'files')}`
    case 'Grep':
      return `Search for "${String(input.pattern ?? '')}"`
    case 'Bash':
    case 'PowerShell':
      return `Run: ${String(input.command ?? '').slice(0, 160)}`
    case 'WebFetch':
      return `Open ${String(input.url ?? 'a web page')}`
    case 'WebSearch':
      return `Search the web for "${String(input.query ?? '')}"`
    case 'TodoWrite':
      return 'Update its to-do list'
    case 'Task':
    case 'Agent':
      return `Hand part of the work to a helper: ${String(input.description ?? '')}`
    default:
      return tool
  }
}
