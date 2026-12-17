import type { Candidate } from './protocol'

/** Names compare equal when they differ only in case, spaces or punctuation. */
export function sameName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/**
 * Folds Claude Projects from the export into what the scan found: a Claude Project with the
 * same name as a GitHub repository or Claude Code folder becomes one row with both sources.
 */
export function withClaudeProjects(found: Candidate[], exported: Candidate[]): Candidate[] {
  const out = found.map((c) => ({ ...c, sources: [...c.sources] }))
  const byName = new Map(out.map((c) => [sameName(c.name), c]))
  const extra: Candidate[] = []
  for (const e of exported) {
    const match = byName.get(sameName(e.name))
    if (!match || e.existingId) {
      extra.push(e)
      continue
    }
    match.claudeProject = e.claudeProject
    match.about = e.about
    if (!match.sources.includes('claude-project')) match.sources.push('claude-project')
    if (e.lastActive > match.lastActive) match.lastActive = e.lastActive
    match.suggested = match.suggested || e.suggested
  }
  return [...extra, ...out]
}
