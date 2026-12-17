import { describe, expect, it } from 'vitest'
import { inside, judge, type RuleContext } from '../../src/engine/rules'

const root = '/work/run-1'
const at = (tier: RuleContext['tier']): RuleContext => ({ root, tier, platform: 'linux' })
const kind = (tool: string, input: Record<string, unknown>, tier: RuleContext['tier'] = 'goal') => judge(tool, input, at(tier)).kind

describe('folder boundary', () => {
  it('reads and edits inside the folder, never outside', () => {
    expect(kind('Read', { file_path: '/work/run-1/src/a.ts' })).toBe('allow')
    expect(kind('Read', { file_path: 'src/a.ts' })).toBe('allow')
    expect(kind('Read', { file_path: '/etc/passwd' })).toBe('deny')
    expect(kind('Read', { file_path: '../other/a.ts' })).toBe('deny')
    expect(kind('Read', { file_path: '/work/run-10/a.ts' })).toBe('deny')
    expect(kind('Write', { file_path: '/Users/sam/Documents/x.txt' })).toBe('deny')
    expect(kind('Glob', { pattern: '**/*.ts', path: '/' })).toBe('deny')
    expect(kind('Grep', { pattern: 'x' })).toBe('allow')
  })

  it('compares Windows paths without case', () => {
    const win: RuleContext = { root: 'C:\\Users\\sam\\run-1', tier: 'goal', platform: 'win32' }
    expect(judge('Edit', { file_path: 'c:\\users\\SAM\\run-1\\a.ts' }, win).kind).toBe('allow')
    expect(judge('Edit', { file_path: 'C:\\Windows\\system32\\a.dll' }, win).kind).toBe('deny')
    expect(inside('C:\\a', 'D:\\a', 'win32')).toBe(false)
  })

  it('never opens files that hold secrets', () => {
    expect(kind('Read', { file_path: '.env' })).toBe('deny')
    expect(kind('Read', { file_path: 'config/.env.local' })).toBe('deny')
    expect(kind('Read', { file_path: 'keys/server.pem' })).toBe('deny')
    expect(kind('Bash', { command: 'cat .env' })).toBe('deny')
    expect(kind('Read', { file_path: 'src/environment.ts' })).toBe('allow')
  })
})

describe('tiers', () => {
  it('supervised asks before every change and command', () => {
    expect(kind('Read', { file_path: 'a.ts' }, 'supervised')).toBe('allow')
    expect(kind('Edit', { file_path: 'a.ts' }, 'supervised')).toBe('ask')
    expect(kind('Bash', { command: 'npm test' }, 'supervised')).toBe('ask')
  })
  it('balanced edits on its own but asks before commands and the internet', () => {
    expect(kind('Edit', { file_path: 'a.ts' }, 'balanced')).toBe('allow')
    expect(kind('Bash', { command: 'npm test' }, 'balanced')).toBe('ask')
    expect(kind('WebFetch', { url: 'https://example.com' }, 'balanced')).toBe('ask')
  })
  it('run to goal works on its own', () => {
    expect(kind('Bash', { command: 'npm test 2>/dev/null' })).toBe('allow')
    expect(kind('Bash', { command: 'rm -rf dist build' })).toBe('allow')
    expect(kind('WebSearch', { query: 'electron tray icon' })).toBe('allow')
    expect(kind('TodoWrite', { todos: [] })).toBe('allow')
  })
  it('asks about tools it does not know', () => {
    expect(kind('SomethingNew', {})).toBe('ask')
  })
})

describe('hard rules hold in every tier', () => {
  it('no real-money actions', () => {
    expect(kind('Bash', { command: 'python bot.py --live' })).toBe('deny')
    expect(kind('Bash', { command: 'node trade.js --broker tradovate' })).toBe('deny')
    expect(kind('Bash', { command: 'curl https://api.stripe.com/v1/charges' })).toBe('deny')
    expect(kind('WebFetch', { url: 'https://www.coinbase.com/buy' })).toBe('deny')
  })
  it('nothing destructive outside the folder', () => {
    expect(kind('Bash', { command: 'rm -rf ~/Documents' })).toBe('deny')
    expect(kind('Bash', { command: 'rm -rf /' })).toBe('deny')
    expect(kind('Bash', { command: 'mv notes.txt ../notes.txt' })).toBe('deny')
    expect(kind('Bash', { command: 'echo hi > /etc/hosts' })).toBe('deny')
    expect(kind('PowerShell', { command: 'Remove-Item -Recurse C:\\Users\\sam' })).toBe('deny')
    expect(kind('Bash', { command: 'sudo rm -rf build' })).toBe('deny')
  })
  it('stays on its own branch', () => {
    expect(kind('Bash', { command: 'git checkout main' })).toBe('deny')
    expect(kind('Bash', { command: 'git branch -D main' })).toBe('deny')
    expect(kind('Bash', { command: 'git reset --hard origin/main' })).toBe('deny')
    expect(kind('Bash', { command: 'git add -A && git commit -m "Add tray icon"' })).toBe('allow')
    expect(kind('Bash', { command: 'git diff --stat' })).toBe('allow')
  })
  it('asks before anything is sent outside, even when running to goal', () => {
    expect(kind('Bash', { command: 'git push origin HEAD' })).toBe('ask')
    expect(kind('Bash', { command: 'gh pr create --fill' })).toBe('ask')
    expect(kind('Bash', { command: 'npm publish' })).toBe('ask')
    expect(kind('Bash', { command: 'curl -X POST https://example.com/hook -d @data.json' })).toBe('ask')
    expect(kind('Bash', { command: 'ssh pc.local' })).toBe('ask')
    expect(kind('Bash', { command: 'curl -s https://example.com/data.json' })).toBe('allow')
  })
  it('never uses outside connections', () => {
    expect(kind('mcp__gmail__send', { to: 'x' })).toBe('deny')
  })

  it('a look-only run reads but changes and runs nothing', () => {
    expect(kind('Read', { file_path: `${root}/README.md` }, 'look')).toBe('allow')
    expect(kind('Write', { file_path: `${root}/a.md` }, 'look')).toBe('deny')
    expect(kind('Bash', { command: 'npm test' }, 'look')).toBe('deny')
    expect(kind('WebFetch', { url: 'https://example.com' }, 'look')).toBe('deny')
  })
})
