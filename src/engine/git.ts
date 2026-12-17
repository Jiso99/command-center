/**
 * The little bit of git a run needs. Every run gets its own branch in its own
 * copy of the project (a git worktree), so the owner's own checkout is never
 * touched and every change can be looked at, kept or thrown away.
 */
import { execFile } from 'node:child_process'

/** No git call a run makes should take this long; past it, give up instead of hanging the run. */
const GIT_TIMEOUT_MS = 2 * 60 * 1000

export function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    // stdin closed and no prompts: git must never sit waiting for an answer nobody can give.
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    execFile('git', args, { cwd, env, windowsHide: true, timeout: GIT_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const missing = (err as NodeJS.ErrnoException).code === 'ENOENT'
        const slow = (err as { killed?: boolean }).killed
        reject(new Error(missing ? 'Git is not installed on this computer, and runs need it to keep every change undoable.' : slow ? `git ${args[0]} took more than two minutes and was stopped.` : (stderr || err.message).trim()))
      } else resolve(stdout.trim())
    })
  })
}

export async function isRepo(folder: string): Promise<boolean> {
  try {
    return (await git(folder, ['rev-parse', '--is-inside-work-tree'])) === 'true'
  } catch {
    return false
  }
}

export async function headCommit(folder: string): Promise<string | undefined> {
  try {
    return await git(folder, ['rev-parse', 'HEAD'])
  } catch {
    return undefined
  }
}

/** A new branch from the current commit, checked out in its own folder. */
export async function addWorktree(repo: string, workDir: string, branch: string): Promise<string> {
  const base = await headCommit(repo)
  if (!base) throw new Error('This project has no saved commits yet, so there is nothing for Claude to branch from.')
  await git(repo, ['worktree', 'add', '-b', branch, workDir, base])
  return base
}

/** Saves anything Claude left uncommitted, so all of its work is on the branch. */
export async function commitAll(workDir: string, message: string): Promise<boolean> {
  await git(workDir, ['add', '-A'])
  const status = await git(workDir, ['status', '--porcelain'])
  if (!status) return false
  await git(workDir, ['-c', 'user.name=Claude (Command Center)', '-c', 'user.email=noreply@anthropic.com', 'commit', '-q', '-m', message])
  return true
}

/** How many files differ between the branch and where it started. */
export async function changedFiles(workDir: string, base: string): Promise<number> {
  const out = await git(workDir, ['diff', '--name-only', `${base}..HEAD`])
  return out ? out.split('\n').length : 0
}

/** Removes the run's folder once its work is committed; the branch stays in the project. */
export async function removeWorktree(repo: string, workDir: string): Promise<void> {
  await git(repo, ['worktree', 'remove', '--force', workDir])
}

export async function deleteBranch(repo: string, branch: string): Promise<void> {
  await git(repo, ['branch', '-D', branch])
}
