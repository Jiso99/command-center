/**
 * First-run discovery: finds the owner's real projects so nothing has to be typed in.
 * Sources: GitHub repositories (with a token the owner pastes once) and the
 * Claude Code session history on this computer.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { formatLocal, type ActivityEntry } from '../shared/model'
import { prettyName } from '../shared/projects'
import type { Candidate } from '../shared/protocol'

export type { Candidate }


export interface GithubUser {
  login: string
  name: string | null
}

interface GithubRepo {
  full_name: string
  name: string
  description: string | null
  pushed_at: string | null
  archived: boolean
  fork: boolean
}

interface GithubCommit {
  commit: { message: string; author: { date: string } | null }
}

/** Tests point this at a stand-in server. */
const githubApi = () => process.env.COMMAND_CENTER_GITHUB_API ?? 'https://api.github.com'

async function gh<T>(token: string, url: string): Promise<T> {
  const res = await fetch(`${githubApi()}${url}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'command-center-app',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    signal: AbortSignal.timeout(20_000)
  })
  if (res.status === 401) throw new Error('GitHub did not accept that token. Make a new one and paste it again.')
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${url}`)
  return (await res.json()) as T
}

export function githubUser(token: string): Promise<GithubUser> {
  return gh<GithubUser>(token, '/user')
}

export async function githubRepos(token: string): Promise<GithubRepo[]> {
  const repos: GithubRepo[] = []
  for (let page = 1; page <= 3; page++) {
    const batch = await gh<GithubRepo[]>(token, `/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator&page=${page}`)
    repos.push(...batch)
    if (batch.length < 100) break
  }
  return repos.filter((r) => !r.archived)
}

/** Recent commits on a repository, as activity entries ("Fix leaderboard sorting."). */
export async function recentCommits(token: string, fullName: string, since?: Date, max = 15): Promise<ActivityEntry[]> {
  const q = since ? `&since=${encodeURIComponent(since.toISOString())}` : ''
  let commits: GithubCommit[]
  try {
    commits = await gh<GithubCommit[]>(token, `/repos/${fullName}/commits?per_page=${max}${q}`)
  } catch (err) {
    // An empty repository answers 409; treat it as no activity.
    if (String((err as Error).message).includes(' 409 ')) return []
    throw err
  }
  return commits
    .filter((c) => c.commit.author?.date)
    .map((c) => {
      let text = c.commit.message.split('\n')[0]!.trim()
      if (text.length > 120) text = `${text.slice(0, 117)}...`
      if (!/[.!?]$/.test(text)) text += '.'
      return { at: formatLocal(new Date(c.commit.author!.date)), text }
    })
    .reverse()
}

export interface ClaudeCodeProject {
  folder: string
  lastActive: string
}

/**
 * Claude Code keeps one folder per project under ~/.claude/projects, each holding
 * session logs whose lines include the working folder ("cwd"). Reading only, never writing.
 */
export async function claudeCodeProjects(homeDir: string): Promise<ClaudeCodeProject[]> {
  const root = path.join(homeDir, '.claude', 'projects')
  let dirs: string[]
  try {
    dirs = (await fs.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return []
  }
  const found = new Map<string, number>()
  for (const dir of dirs) {
    const full = path.join(root, dir)
    let files: string[]
    try {
      files = (await fs.readdir(full)).filter((f) => f.endsWith('.jsonl'))
    } catch {
      continue
    }
    let newest = 0
    let cwd: string | undefined
    for (const f of files) {
      const stat = await fs.stat(path.join(full, f)).catch(() => null)
      if (!stat) continue
      if (stat.mtimeMs > newest) newest = stat.mtimeMs
      if (!cwd) cwd = await readCwd(path.join(full, f))
    }
    if (!cwd || newest === 0 || !looksLikeProject(cwd, homeDir)) continue
    found.set(cwd, Math.max(found.get(cwd) ?? 0, newest))
  }
  return [...found.entries()].map(([folder, ms]) => ({ folder, lastActive: new Date(ms).toISOString() }))
}

/** Everyday folders that hold many things, never one project. */
const GENERAL_FOLDERS = new Set([
  'downloads',
  'desktop',
  'documents',
  'pictures',
  'music',
  'movies',
  'videos',
  'onedrive',
  'icloud drive',
  'appdata',
  'library',
  'tmp',
  'temp'
])

/**
 * False for folders that are not a project: the home folder itself (on Mac or a Windows
 * profile like C:\Users\sam), a drive root, temporary folders, and everyday folders such as
 * Downloads or Desktop. Works on paths written by either system.
 */
export function looksLikeProject(folder: string, homeDir?: string): boolean {
  const parts = folder.split(/[\\/]/).filter(Boolean)
  const norm = (f: string) => f.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase()
  if (parts.length === 0) return false
  if (/^[a-z]:$/i.test(parts[0]!) && parts.length === 1) return false
  if (homeDir && norm(folder) === norm(homeDir)) return false
  const lower = parts.map((p) => p.toLowerCase())
  // A profile folder: /Users/<name>, /home/<name>, C:\Users\<name>.
  const start = /^[a-z]:$/i.test(parts[0]!) ? 1 : 0
  if (lower.length - start <= 2 && ['users', 'home'].includes(lower[start] ?? '')) return false
  if (lower.length - start === 1 && lower[start] === 'root') return false
  const last = lower[lower.length - 1]!
  if (GENERAL_FOLDERS.has(last)) return false
  return true
}

async function readCwd(file: string): Promise<string | undefined> {
  const handle = await fs.open(file, 'r').catch(() => null)
  if (!handle) return undefined
  try {
    const buf = Buffer.alloc(64 * 1024)
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    for (const line of buf.subarray(0, bytesRead).toString('utf8').split('\n')) {
      try {
        const obj = JSON.parse(line) as { cwd?: unknown }
        if (typeof obj.cwd === 'string' && obj.cwd) return obj.cwd
      } catch {
        // Partial or non-JSON line.
      }
    }
    return undefined
  } finally {
    await handle.close()
  }
}

const SUGGEST_DAYS = 60

/** Folder name, whichever system wrote the path. */
function baseName(folder: string): string {
  return folder.split(/[\\/]/).filter(Boolean).pop() ?? folder
}

/** Joins GitHub repositories and Claude Code folders into one ranked list. */
export function mergeCandidates(repos: GithubRepo[], local: ClaudeCodeProject[], now: Date, skipGithub: Set<string> = new Set()): Candidate[] {
  const byName = new Map<string, Candidate>()
  const out: Candidate[] = []
  for (const r of repos) {
    if (skipGithub.has(r.full_name.toLowerCase())) continue
    const c: Candidate = {
      key: `gh:${r.full_name}`,
      name: prettyName(r.name),
      github: r.full_name,
      description: r.description ?? undefined,
      lastActive: r.pushed_at ?? '1970-01-01T00:00:00Z',
      sources: ['github'],
      suggested: false
    }
    byName.set(r.name.toLowerCase(), c)
    out.push(c)
  }
  for (const l of local) {
    const name = baseName(l.folder)
    const match = byName.get(name.toLowerCase())
    if (match) {
      match.folder = l.folder
      match.sources.push('claude-code')
      if (l.lastActive > match.lastActive) match.lastActive = l.lastActive
      continue
    }
    out.push({ key: `cc:${l.folder}`, name: prettyName(name), folder: l.folder, lastActive: l.lastActive, sources: ['claude-code'], suggested: false })
  }
  const cutoff = now.getTime() - SUGGEST_DAYS * 24 * 3600_000
  for (const c of out) c.suggested = new Date(c.lastActive).getTime() >= cutoff
  return out.sort((a, b) => b.lastActive.localeCompare(a.lastActive))
}
