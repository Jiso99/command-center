/**
 * Reads the official claude.ai data export (Settings > Privacy > Export data) to find the
 * owner's Claude Projects. Only projects.json and memories.json are read; conversations are
 * left alone. Accepts the zip itself, the folder it unpacks to (Safari unpacks downloads),
 * or projects.json inside that folder. Read only.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { z } from 'zod'

export interface ClaudeProject {
  uuid: string
  name: string
  /** The project's description, instructions and Claude's memory of it, trimmed. */
  about: string
  lastActive: string
  files: number
}

const MAX_BYTES = 300 * 1024 * 1024
const ABOUT_CHARS = 2500

const ProjectEntry = z.looseObject({
  uuid: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullish(),
  prompt_template: z.string().nullish(),
  is_starter_project: z.boolean().nullish(),
  created_at: z.string().nullish(),
  updated_at: z.string().nullish(),
  docs: z.array(z.looseObject({ created_at: z.string().nullish() })).nullish()
})

/** memories.json is a list with one entry per account (or, in some exports, that entry alone). */
function projectMemories(raw: unknown): Map<string, string> {
  const out = new Map<string, string>()
  const entries = Array.isArray(raw) ? raw : [raw]
  for (const e of entries) {
    const pm = (e as { project_memories?: unknown } | null)?.project_memories
    if (pm && typeof pm === 'object') {
      for (const [uuid, text] of Object.entries(pm as Record<string, unknown>)) {
        if (typeof text === 'string' && text.trim()) out.set(uuid, text.trim())
      }
    }
  }
  return out
}

async function readFiles(source: string): Promise<{ projects?: string; memories?: string }> {
  const stat = await fs.stat(source)
  if (stat.isDirectory() || source.toLowerCase().endsWith('.json')) {
    const dir = stat.isDirectory() ? source : path.dirname(source)
    const read = (name: string) => fs.readFile(path.join(dir, name), 'utf8').catch(() => undefined)
    return { projects: await read('projects.json'), memories: await read('memories.json') }
  }
  if (stat.size > MAX_BYTES) throw new Error('That file is too big to be a Claude export.')
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(new Uint8Array(await fs.readFile(source)), {
      filter: (f) => /(^|\/)(projects|memories)\.json$/.test(f.name) && f.originalSize < MAX_BYTES
    })
  } catch {
    throw new Error("That file isn't a zip from Claude's data export.")
  }
  const text = (name: string) => {
    const key = Object.keys(files).find((k) => k === name || k.endsWith(`/${name}`))
    return key ? new TextDecoder().decode(files[key]) : undefined
  }
  return { projects: text('projects.json'), memories: text('memories.json') }
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+\n/g, '\n').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

export async function readClaudeExport(source: string): Promise<ClaudeProject[]> {
  const { projects, memories } = await readFiles(source)
  if (!projects) throw new Error("No projects were found in that export. Pick the zip Claude emailed you, or the folder it unpacked to.")
  let list: unknown
  try {
    list = JSON.parse(projects)
  } catch {
    throw new Error("The export's projects.json could not be read.")
  }
  if (!Array.isArray(list)) throw new Error("The export's projects.json is not in the expected shape.")
  let memory = new Map<string, string>()
  if (memories) {
    try {
      memory = projectMemories(JSON.parse(memories))
    } catch {
      // Memories are a bonus; carry on without them.
    }
  }
  const out: ClaudeProject[] = []
  for (const raw of list) {
    const parsed = ProjectEntry.safeParse(raw)
    if (!parsed.success) continue
    const p = parsed.data
    if (p.is_starter_project) continue
    const dates = [p.updated_at, p.created_at, ...(p.docs ?? []).map((d) => d.created_at)].filter((d): d is string => Boolean(d) && !Number.isNaN(Date.parse(d!)))
    const lastActive = dates.length ? new Date(Math.max(...dates.map((d) => Date.parse(d)))).toISOString() : new Date(0).toISOString()
    const parts = [
      p.description?.trim() && `About: ${p.description.trim()}`,
      p.prompt_template?.trim() && `Instructions: ${clip(p.prompt_template, 1000)}`,
      memory.get(p.uuid) && `What Claude remembers: ${memory.get(p.uuid)}`
    ].filter(Boolean) as string[]
    out.push({ uuid: p.uuid, name: p.name.trim(), about: clip(parts.join('\n'), ABOUT_CHARS), lastActive, files: p.docs?.length ?? 0 })
  }
  return out.sort((a, b) => b.lastActive.localeCompare(a.lastActive))
}
