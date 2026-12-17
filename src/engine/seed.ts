import { promises as fs } from 'node:fs'
import path from 'node:path'
import { formatLocal, type ActivityEntry, type Commitment, type ProjectFile } from '../shared/model'
import type { Store } from './store'

interface SeedProject {
  id: string
  project: Partial<ProjectFile> & { name: string }
  commitments: Partial<Commitment>[]
  activity: ActivityEntry[]
}

const README = `Command Center data folder
==========================

Everything the app shows lives here as plain JSON files you can open in any editor.
The app notices changes as soon as a file is saved.

projects/<project-id>/project.json      name, progress (0-100), status, next step, things that need you
projects/<project-id>/commitments.json  anything with a due date or owed to someone
projects/<project-id>/activity.json     what got done, newest last
ideas.json                              ideas captured on the fly (Idea Lab)

Dates are local time: "2026-12-17T23:59", or just "2026-12-19" for the end of that day.
Sample projects are marked "sample": true. Setup moves them into .archive when you add your own.
`

/** Example projects, dated relative to the first launch so the briefing looks alive. */
export function sampleProjects(now: Date): SeedProject[] {
  const at = (days: number, hours = 0, minutes = 0): string => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hours, minutes)
    return formatLocal(d)
  }
  const ago = (hoursAgo: number): string => formatLocal(new Date(now.getTime() - hoursAgo * 3600_000))

  return [
    {
      id: 'school',
      project: { name: 'School', color: 'amber', progress: 55, nextStep: 'Finish the essay draft', lastWorkedAt: ago(20), sample: true },
      commitments: [
        { id: 'essay-draft', title: 'Finish the essay draft', due: at(0, 23, 59), estimateMinutes: 120, progress: 60 },
        { id: 'reading-ch7', title: 'Read chapter 7', due: at(3, 9, 0), estimateMinutes: 45 }
      ],
      activity: [{ at: ago(20), text: 'Essay outline finished.' }]
    },
    {
      id: 'family-business',
      project: { name: 'Family business', color: 'green', progress: 40, lastWorkedAt: ago(30), sample: true },
      commitments: [
        { id: 'mailing-list', title: 'Clean up the mailing list', due: at(2, 17, 0), estimateMinutes: 60, owedTo: 'Mom', timesPushedBack: 3 }
      ],
      activity: []
    },
    {
      id: 'nqdesk',
      project: { name: 'NQDesk', color: 'grey', progress: 70, nextStep: 'Review the backtest results', lastWorkedAt: ago(24 * 8), sample: true },
      commitments: [{ id: 'review-backtest', title: 'Review the backtest results', due: at(1, 12, 0), estimateMinutes: 15 }],
      activity: [{ at: ago(24 * 8), text: 'Backtest finished, 3 of 4 checks passed.' }]
    },
    {
      id: 'roblox-game',
      project: {
        name: 'Roblox game',
        color: 'violet',
        progress: 92,
        nextStep: 'Publish the leaderboard update',
        lastWorkedAt: ago(3),
        needsYou: [{ id: 'publish-leaderboard', question: 'Publish the leaderboard update to the Roblox game?' }],
        sample: true
      },
      commitments: [{ id: 'try-leaderboard', title: 'Try the new leaderboard', due: at(1, 18, 0), estimateMinutes: 10 }],
      activity: [
        { at: ago(50), text: 'Shop menu polished.' },
        { at: ago(28), text: 'Daily rewards fixed.' },
        { at: ago(3), text: 'Leaderboard drafted, ready to try.' }
      ]
    },
    {
      id: 'command-center',
      project: {
        name: 'Command Center',
        color: 'cyan',
        progress: 15,
        nextStep: 'Try the first build',
        lastWorkedAt: ago(4),
        needsYou: [{ id: 'try-first-build', question: 'Install the first build and say what feels off.' }],
        sample: true
      },
      commitments: [],
      activity: [
        { at: ago(30), text: 'Design direction picked: Night console.' },
        { at: ago(4), text: 'Local store built and tested.' }
      ]
    }
  ]
}

/** Makes sure the data folder exists, with its README. */
export async function ensureDataFolder(store: Store): Promise<void> {
  await fs.mkdir(store.projectsDir, { recursive: true })
  const readme = store.safePath('README.txt')
  await fs.access(readme).catch(() => fs.writeFile(readme, README, 'utf8'))
}

/** Fills an empty data folder with the sample projects. Returns true if it did. */
export async function seedSamples(store: Store, now: Date): Promise<boolean> {
  if ((await store.load()).projects.length > 0) return false
  for (const s of sampleProjects(now)) {
    const dir = path.join('projects', s.id)
    await store.writeJson(path.join(dir, 'project.json'), { status: 'active', needsYou: [], ...s.project })
    await store.writeJson(
      path.join(dir, 'commitments.json'),
      s.commitments.map((c) => ({ timesPushedBack: 0, done: false, ...c }))
    )
    await store.writeJson(path.join(dir, 'activity.json'), s.activity)
  }
  await ensureDataFolder(store)
  return true
}
