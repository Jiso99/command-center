import { z } from 'zod'

/**
 * The data folder is plain, human-readable JSON so it can be opened in any
 * editor and, later, synced between computers through a private Git repo.
 *
 *   <data folder>/
 *     projects/<project-id>/project.json      name, progress, status, needs-you items
 *     projects/<project-id>/commitments.json  things with a due date or owed to someone
 *     projects/<project-id>/activity.json     what got done, newest last
 *     projects/<project-id>/brief.json        Claude's next steps and plain-language activity
 *     chat.json                               the conversation with Claude
 *     ideas.json                              ideas captured on the fly (Idea Lab)
 */

/** A local date-time like "2026-12-17T23:59", or a date like "2026-12-19" (end of that day). */
const LocalDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/, 'use YYYY-MM-DD or YYYY-MM-DDTHH:MM')

export const ProjectColor = z.enum(['cyan', 'violet', 'amber', 'green', 'grey'])
export type ProjectColor = z.infer<typeof ProjectColor>

export const NeedsYouItem = z.object({
  id: z.string().min(1),
  question: z.string().min(1)
})

export const ProjectFile = z.object({
  name: z.string().min(1),
  color: ProjectColor.default('cyan'),
  status: z.enum(['active', 'shelved', 'done']).default('active'),
  /** Overall progress, 0 to 100. */
  progress: z.number().min(0).max(100).default(0),
  nextStep: z.string().optional(),
  lastWorkedAt: LocalDateTime.optional(),
  needsYou: z.array(NeedsYouItem).default([]),
  /** "owner/repo" when the project was found on GitHub. */
  github: z.string().optional(),
  /** The folder on this computer where the work lives, when known. */
  folder: z.string().optional(),
  /** The claude.ai Project this one came from (its id in Claude's data export). */
  claudeProject: z.string().optional(),
  /** What the project is about, from its Claude Project (description, instructions, Claude's memory). */
  about: z.string().optional(),
  /** True for the example projects created on first launch. */
  sample: z.boolean().default(false)
})
export type ProjectFile = z.infer<typeof ProjectFile>

export const Commitment = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  due: LocalDateTime.optional(),
  estimateMinutes: z.number().int().positive().optional(),
  progress: z.number().min(0).max(100).optional(),
  owedTo: z.string().optional(),
  timesPushedBack: z.number().int().min(0).default(0),
  done: z.boolean().default(false),
  doneAt: LocalDateTime.optional()
})
export type Commitment = z.infer<typeof Commitment>
export const CommitmentsFile = z.array(Commitment)

/** An idea captured on the fly. Parked ideas never change the day's plan. */
export const Idea = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  at: LocalDateTime,
  projectId: z.string().optional(),
  status: z.enum(['parked', 'promoted', 'archived']).default('parked')
})
export type Idea = z.infer<typeof Idea>
export const IdeasFile = z.array(Idea)

export const ActivityEntry = z.object({
  at: LocalDateTime,
  text: z.string().min(1)
})
export type ActivityEntry = z.infer<typeof ActivityEntry>
export const ActivityFile = z.array(ActivityEntry)

/** Claude's latest look at a project (see brain.ts): next steps and plain-language activity. */
export const BriefFile = z.object({
  at: z.string(),
  basis: z.string(),
  steps: z.array(z.object({ title: z.string().min(1), why: z.string(), minutes: z.number().optional() })),
  plain: z.record(z.string(), z.string()).default({})
})

/** One project as loaded from its folder. */
export interface Project extends ProjectFile {
  id: string
  commitments: Commitment[]
  activity: ActivityEntry[]
  brief?: z.infer<typeof BriefFile>
}

/** A file that could not be read, shown to the user instead of crashing. */
export interface StoreProblem {
  file: string
  message: string
}

export interface StoreSnapshot {
  dataDir: string
  projects: Project[]
  problems: StoreProblem[]
}

/** Parses a local date-time string. A bare date means the end of that day. */
export function parseLocal(value: string): Date {
  const [datePart, timePart] = value.split('T')
  const [y, m, d] = (datePart ?? '').split('-').map(Number)
  if (!timePart) return new Date(y!, m! - 1, d!, 23, 59, 0, 0)
  const [hh, mm, ss] = timePart.split(':').map(Number)
  return new Date(y!, m! - 1, d!, hh!, mm!, ss ?? 0, 0)
}

/** Formats a Date as a local date-time string ("2026-12-17T08:12"). */
export function formatLocal(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`
}
