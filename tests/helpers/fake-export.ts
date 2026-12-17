import fs from 'node:fs'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'

/** Writes a stand-in for claude.ai's data export (a zip, like the real one) and returns its path. */
export function fakeClaudeExport(dir: string, now: Date): string {
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString()
  const projects = [
    {
      uuid: 'p-essay',
      name: 'English Discussion Post',
      description: 'Weekly discussion post for English class',
      prompt_template: 'Help me write in my own voice.',
      created_at: daysAgo(40),
      updated_at: daysAgo(2),
      docs: [{ uuid: 'd1', filename: 'rubric.txt', content: 'Rubric', created_at: daysAgo(3) }]
    },
    { uuid: 'p-nq', name: 'nqdesk', description: 'Futures bot notes', prompt_template: '', created_at: daysAgo(100), updated_at: daysAgo(5), docs: [] },
    { uuid: 'p-old', name: 'Old Idea', description: '', prompt_template: '', created_at: daysAgo(400), updated_at: daysAgo(300), docs: [] },
    { uuid: 'p-start', name: 'How to use Claude', description: 'An example project', is_starter_project: true, created_at: daysAgo(10), updated_at: daysAgo(10), docs: [] }
  ]
  const memories = [{ conversations_memory: 'Private chats summary.', project_memories: { 'p-essay': 'The owner is on the third post of five; the next one is due Friday.' }, account_uuid: 'a1' }]
  const zip = zipSync({
    'conversations.json': strToU8('[]'),
    'users.json': strToU8('[]'),
    'projects.json': strToU8(JSON.stringify(projects)),
    'memories.json': strToU8(JSON.stringify(memories))
  })
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'data-export.zip')
  fs.writeFileSync(file, zip)
  return file
}
