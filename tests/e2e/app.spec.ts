import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs, { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fakeClaudeExport } from '../helpers/fake-export'
import { FAKE_TOKEN, fakeClaudeHistory, startFakeGithub } from '../helpers/fake-github'

/** Screenshots are saved here as proof of what the app looks like. */
const SHOTS = path.join(__dirname, '..', '..', 'docs', 'screenshots')
/** A short public-domain speech clip played as the microphone. */
const SPEECH = path.join(__dirname, '..', 'fixtures', 'jfk.wav')
/** VOICE_TEST=real runs the real speech model (needs to download it once); otherwise a stand-in. */
const REAL_VOICE = process.env.VOICE_TEST === 'real'
const MODELS = path.join(os.tmpdir(), 'cc-test-models')

let tmp: string
let app: ElectronApplication
let page: Page
let github: Awaited<ReturnType<typeof startFakeGithub>>

test.beforeAll(async () => {
  github = await startFakeGithub()
  mkdirSync(SHOTS, { recursive: true })
})
test.afterAll(async () => {
  await github.close()
})

async function launch(): Promise<void> {
  // COMMAND_CENTER_EXECUTABLE points at an installed/packaged app to test the real build.
  const executablePath = process.env.COMMAND_CENTER_EXECUTABLE
  const args = executablePath ? [] : [path.join(__dirname, '..', '..', 'out', 'main', 'index.js')]
  // The Linux test machine runs as an admin user, which Chromium's sandbox refuses.
  if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
  // A pretend microphone that plays a speech clip.
  args.push('--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${SPEECH}`)
  // On GitHub's Windows machines a launch now and then stalls for good (every process idle,
  // the window never reported). Such a stalled start is ended and the app started again,
  // up to three times; every stall is reported as a notice, so it stays visible.
  const env = {
      ...process.env,
      COMMAND_CENTER_DATA: path.join(tmp, 'data'),
      COMMAND_CENTER_PROFILE: path.join(tmp, 'profile'),
      COMMAND_CENTER_HOME: path.join(tmp, 'home'),
      COMMAND_CENTER_GITHUB_API: github.url,
      COMMAND_CENTER_MODELS: MODELS,
      // Runs use a scripted stand-in for Claude that goes through the real safety rules.
      COMMAND_CENTER_AGENT: 'fake',
      // Updates are checked against the stand-in GitHub, which has no release unless a test adds one.
      COMMAND_CENTER_UPDATE_REPO: 'sam/command-center',
      // Stands in for the file picked in "Pick the downloaded file".
      COMMAND_CENTER_TEST_EXPORT: fakeClaudeExport(path.join(tmp, 'export'), new Date()),
      ...(REAL_VOICE ? {} : { COMMAND_CENTER_STT: 'fake' }),
      // GitHub's Mac test machines record pure silence from any microphone, pretend
      // or not, so there the speech clip is played into the recorder directly.
      ...(process.platform === 'darwin' || process.env.TEST_MIC_FILE ? { COMMAND_CENTER_TEST_MIC: SPEECH } : {})
  }
  for (let attempt = 1; ; attempt++) {
    let stage = 'starting the app'
    const started = Date.now()
    const opening = (async () => {
      const launched = await electron.launch({ executablePath, args, env, timeout: 50_000 })
      stage = 'waiting for the window'
      app = launched
      return launched.firstWindow({ timeout: 50_000 })
    })()
    const stall = process.platform === 'win32' && process.env.CI && attempt < 3 ? 20_000 : 0
    const result = await (stall ? Promise.race([opening, new Promise<null>((r) => setTimeout(() => r(null), stall))]) : opening)
    if (result) {
      page = result
      break
    }
    opening.catch(() => undefined)
    console.log(`::notice title=Windows launch stall::${test.info().title.slice(0, 40)}: stalled while ${stage} for ${Date.now() - started} ms (attempt ${attempt}); starting again.`)
    endStrayApps()
  }
  await page.setViewportSize({ width: 1280, height: 940 })
}

/** Ends every Command Center process (Windows test machines only; tests run one at a time). */
function endStrayApps(): void {
  try {
    execFileSync('taskkill', ['/F', '/T', '/IM', 'Command Center.exe'], { stdio: 'ignore', timeout: 20_000 })
  } catch {
    // Nothing to end.
  }
}

/** First launch lands on setup; this picks the sample data instead. */
async function useSampleData(): Promise<void> {
  await page.getByRole('button', { name: 'Show me sample data first' }).click()
  await page.getByTestId('do-first').waitFor()
}

async function shot(name: string, fullPage = true): Promise<void> {
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOTS, name), fullPage })
}

test.beforeEach(async () => {
  // Room for restarting a stalled launch (see launch()).
  if (process.platform === 'win32' && process.env.CI) test.setTimeout(test.info().timeout + 45_000)
  tmp = mkdtempSync(path.join(os.tmpdir(), 'cc-e2e-'))
  // The home folder and Downloads are in the history too; they must not show up as projects.
  fakeClaudeHistory(fs, path, path.join(tmp, 'home'), [
    path.join(tmp, 'code', 'school-essays'),
    path.join(tmp, 'code', 'NQDesk'),
    path.join(tmp, 'home'),
    path.join(tmp, 'home', 'Downloads')
  ])
  const started = Date.now()
  try {
    await launch()
  } catch (err) {
    diagnose('failed launch', Date.now() - started, true)
    throw err
  }
  diagnose('launch', Date.now() - started)
})

/**
 * On the Windows test machine, reports anything unusual as a notice GitHub
 * shows on the run (it keeps only ten per step): a slow launch or close, or
 * app processes still running after the app was closed.
 */
function diagnose(note: string, ms: number, afterClose = false): void {
  if (!process.env.CI || process.platform !== 'win32') return
  let left = ''
  if (afterClose) {
    try {
      left = execFileSync('powershell', ['-NoProfile', '-Command',
        "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'electron|Command Center' } | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; $t = ([regex]::Match($_.CommandLine, '--(type|utility-sub-type)=\\S+')).Value; '{0}#{1} cpu={2:N0}s {3}' -f $_.Name,$_.ProcessId,$p.CPU,$(if ($t) { $t } else { 'main' }) }"], { encoding: 'utf8', timeout: 20_000 })
        .trim().split(/\r?\n/).filter(Boolean).join(' | ')
    } catch (err) {
      left = `(could not list processes: ${(err as Error).message})`
    }
  }
  if (ms < 3000 && !left) return
  console.log(`::notice title=Windows timing::${test.info().title.slice(0, 40)} (try ${test.info().retry}): ${note} took ${ms} ms.${left ? ` Still running: ${left}` : ''}`)
}

test.afterEach(async () => {
  const closing = Date.now()
  await app?.close()
  diagnose('close', Date.now() - closing, true)
  // Windows can hold a file for a moment after the app quits.
  try {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  } catch {
    // A leftover temp folder is harmless.
  }
})

test('first launch finds real projects from GitHub and Claude Code', async () => {
  await expect(page.getByRole('heading', { name: "Let's find your work." })).toBeVisible()
  // Before GitHub is connected, the Claude Code history is already found.
  await expect(page.getByTestId('candidates')).toContainText('School essays')
  await shot('setup-start.png')

  await page.getByLabel('GitHub token').fill(FAKE_TOKEN)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByTestId('github-card')).toContainText('Connected as sam')
  await expect(page.getByTestId('candidates')).toContainText('Roblox obby')
  // NQDesk is both on GitHub and in Claude Code: one row, two sources.
  await expect(page.locator('.cand', { hasText: 'NQDesk' })).toHaveCount(1)
  await expect(page.locator('.cand', { hasText: 'Old site' }).getByRole('checkbox')).not.toBeChecked()
  await shot('setup-found.png')

  await page.getByRole('button', { name: /Add 3 projects/ }).click()
  await expect(page.getByTestId('while-away')).toContainText('Tune the entry filter.')
  await expect(page.getByText('SAMPLE DATA')).toHaveCount(0)

  await page.getByRole('button', { name: /^Projects/ }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(3)
  await shot('projects-real.png')

  // The token never lands in the data folder.
  const all = fs.readdirSync(path.join(tmp, 'data'), { recursive: true }) as string[]
  for (const f of all) {
    const full = path.join(tmp, 'data', f)
    if (fs.statSync(full).isFile()) expect(readFileSync(full, 'utf8')).not.toContain(FAKE_TOKEN)
  }
})

test('sample data shows the design G briefing', async () => {
  await useSampleData()
  await expect(page.getByTestId('do-first')).toContainText('Finish the essay draft')
  await expect(page.getByTestId('do-first')).toContainText('60% DONE')
  await expect(page.getByTestId('sample-banner')).toBeVisible()
  // Without a graphics chip the moving background would cost a processor core, so it holds still.
  const hardware = await app.evaluate(({ app }) => app.getGPUFeatureStatus().gpu_compositing.startsWith('enabled'))
  await expect(page.locator('html')).toHaveClass(hardware ? /^(?!.*\bcalm\b)/ : /\bcalm\b/)
  await expect(page.getByTestId('then-today')).toContainText('Review the backtest results')
  await expect(page.getByTestId('needs-you')).toContainText('NEEDS YOU · 2')
  await expect(page.getByTestId('attention')).toContainText('Family business and NQDesk got none of you this week.')
  await expect(page.getByText('NQDesk is going cold.')).toBeVisible()
  await expect(page.getByText(/pushed "Clean up the mailing list" back 3 times/)).toBeVisible()
  await expect(page.getByText('Roblox game is at 92%.')).toBeVisible()
  await shot('briefing.png')
})

test('taking the first task to 100% saves it and moves the plan along', async () => {
  await useSampleData()
  await page.getByRole('button', { name: 'Take it to 100%' }).click()
  await expect(page.getByTestId('do-first')).toContainText('Review the backtest results')
  await expect(page.getByTestId('while-away')).toContainText('Finished: Finish the essay draft.')
  const saved = JSON.parse(readFileSync(path.join(tmp, 'data', 'projects', 'school', 'commitments.json'), 'utf8'))
  expect(saved[0].done).toBe(true)
})

test('pushing a task to tomorrow counts the push-back', async () => {
  await useSampleData()
  await page.getByRole('button', { name: 'Push to tomorrow' }).click()
  const file = path.join(tmp, 'data', 'projects', 'school', 'commitments.json')
  await expect.poll(() => JSON.parse(readFileSync(file, 'utf8'))[0].timesPushedBack).toBe(1)
  await expect(page.getByTestId('do-first')).not.toContainText('Finish the essay draft')
})

test('a project card opens into done, now, next and needs you', async () => {
  await useSampleData()
  await page.getByRole('button', { name: /^Projects/ }).click()
  await expect(page.getByTestId('project-card').first()).toContainText('Roblox game')
  await shot('projects.png')

  await page.getByRole('button', { name: 'Open School' }).click()
  await expect(page.getByTestId('col-now')).toContainText('Finish the essay draft')
  await expect(page.getByTestId('col-next')).toContainText('Read chapter 7')
  await expect(page.getByTestId('col-done')).toContainText('Essay outline finished.')

  await page.getByLabel('New task').fill('Email the teacher')
  await page.getByLabel('How long').selectOption('15')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByTestId('col-next')).toContainText('Email the teacher')

  const slider = page.getByLabel('Progress on Finish the essay draft')
  await slider.focus()
  for (let i = 0; i < 6; i++) await slider.press('ArrowRight')
  const file = path.join(tmp, 'data', 'projects', 'school', 'commitments.json')
  await expect.poll(() => JSON.parse(readFileSync(file, 'utf8'))[0].progress).toBe(90)
  await shot('project.png')

  await page.getByRole('button', { name: /^Briefing/ }).click()
  await expect(page.getByTestId('do-first')).toContainText('ONE PUSH FROM DONE')
})

test('space opens capture, and ideas are parked without changing the plan', async () => {
  await useSampleData()
  // Wait for the plan to finish loading before remembering it.
  await expect(page.getByTestId('then-today')).toContainText('Review the backtest results')
  const plan = await page.getByTestId('then-today').innerText()
  await page.keyboard.press('Space')
  await expect(page.getByRole('dialog', { name: 'Capture a thought' })).toBeVisible()
  await page.getByLabel('Your idea').fill('Add a pet shop to the obby')
  await page.getByLabel('Where it belongs').selectOption({ label: 'Roblox game' })
  await shot('capture.png', false)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toContainText("Parked for Roblox game. Today's plan is unchanged.")
  expect(await page.getByTestId('then-today').innerText()).toBe(plan)

  await page.getByRole('button', { name: 'Idea Lab' }).click()
  await expect(page.getByTestId('idea')).toContainText('Add a pet shop to the obby')
  await shot('ideas.png')
  await page.getByRole('button', { name: 'Make it a task' }).click()
  await expect(page.getByTestId('idea')).toHaveCount(0)
})

test('holding Space listens, and the words land in capture', async () => {
  test.setTimeout(REAL_VOICE ? 300_000 : 60_000)
  await useSampleData()
  const voiceLog: string[] = []
  page.on('console', (m) => {
    console.log(`[page ${m.type()}] ${m.text()}`)
    if (m.text().startsWith('voice:')) voiceLog.push(m.text())
  })
  await page.keyboard.down('Space')
  await expect(page.getByRole('dialog', { name: 'Listening' })).toBeVisible()
  await page.waitForTimeout(3000)
  await page.screenshot({ path: path.join(SHOTS, 'listening.png') })
  await page.waitForTimeout(4500)
  await page.keyboard.up('Space')
  const idea = page.getByLabel('Your idea')
  // If voice fails, the app says why in a status line: fail with that text.
  const outcome = await Promise.race([
    idea.waitFor({ timeout: REAL_VOICE ? 280_000 : 15_000 }).then(() => 'capture'),
    page.getByRole('status').waitFor({ timeout: REAL_VOICE ? 280_000 : 15_000 }).then(() => 'status')
  ])
  if (outcome === 'status') throw new Error(`Voice failed: ${await page.getByRole('status').innerText()}\n${voiceLog.join('\n')}`)
  // Capture opens only once the words are in, so check them now.
  expect(await idea.inputValue(), voiceLog.join('\n')).toMatch(REAL_VOICE ? /fellow America/i : /^Heard \d+\.\d seconds of sound\.$/)
  await expect(page.getByText('CAPTURE · FROM YOUR VOICE')).toBeVisible()
  await shot('capture-voice.png', false)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toContainText('Parked in Idea Lab')
})

test('the talk button: a click types, holding talks', async () => {
  await useSampleData()
  const talk = page.getByRole('button', { name: 'Hold to talk, or click to type' }).first()
  await talk.click()
  await expect(page.getByLabel('Your idea')).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Capture a thought' })).toHaveCount(0)
})

test('editing a file in the data folder updates the screen on its own', async () => {
  await useSampleData()
  const file = path.join(tmp, 'data', 'projects', 'command-center', 'commitments.json')
  writeFileSync(file, JSON.stringify([{ id: 'ship', title: 'Ship the first build', due: '2000-01-01' }], null, 2))
  await expect(page.getByTestId('do-first')).toContainText('Ship the first build')
  await expect(page.getByTestId('do-first')).toContainText('OVERDUE')
})

test('a broken file is reported instead of crashing', async () => {
  await useSampleData()
  writeFileSync(path.join(tmp, 'data', 'projects', 'nqdesk', 'project.json'), '{ not json')
  await expect(page.getByTestId('problems')).toContainText(path.join('projects', 'nqdesk', 'project.json'))
  await expect(page.getByTestId('do-first')).toContainText('Finish the essay draft')
})

test('the window stays usable at a small size', async () => {
  await useSampleData()
  await page.setViewportSize({ width: 900, height: 700 })
  await expect(page.getByTestId('do-first')).toBeVisible()
  await shot('briefing-small.png')
})

test('let Claude handle it: suggests a plan first, then works on a branch, asks before commands and sending, and stops at hard rules', async () => {
  await useSampleData()
  // Give the School project a real git folder on this computer.
  const repo = path.join(tmp, 'code', 'school-essays')
  mkdirSync(repo, { recursive: true })
  const gitIn = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' }).trim()
  gitIn('init', '-q', '-b', 'main')
  writeFileSync(path.join(repo, 'README.md'), '# Essays\n')
  gitIn('add', '-A')
  gitIn('commit', '-q', '-m', 'first')
  const file = path.join(tmp, 'data', 'projects', 'school', 'project.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), folder: repo }, null, 2))

  await page.getByTestId('do-first').getByRole('button', { name: 'Let Claude handle it' }).click()
  const sheet = page.getByRole('dialog', { name: 'Let Claude handle it' })
  await expect(sheet.getByLabel('Goal')).toHaveValue('Finish the essay draft')
  // "What do you think?" is the first choice: Claude looks and suggests a plan, changing nothing.
  await expect(sheet.getByRole('radio', { name: /What do you think/ })).toHaveAttribute('aria-checked', 'true')
  await shot('run-start.png', false)
  await sheet.getByRole('button', { name: 'Ask Claude' }).click()

  const panel = page.getByRole('dialog', { name: "Claude's run" })
  const plan = panel.getByRole('group', { name: "Claude's plan" })
  await expect(plan).toContainText('Done when: the draft has an ending', { timeout: 15_000 })
  await expect(panel).toContainText('only looks and suggests a plan')
  await shot('run-plan.png', false)
  await plan.getByRole('button', { name: 'Go ahead' }).click()

  await expect(panel.getByRole('group', { name: 'Claude is asking' })).toContainText('Run: npm test', { timeout: 15_000 })
  await expect(panel.getByTestId('run-status')).toHaveText(/NEEDS YOUR OK/)
  await expect(panel).toContainText('is outside this project')
  await expect(panel).toContainText('live trading')
  await shot('run-asking.png', false)
  await panel.getByRole('button', { name: 'Allow once' }).click()

  await expect(panel.getByRole('group', { name: 'Claude is asking' })).toContainText('git push', { timeout: 15_000 })
  await expect(panel).toContainText('Nothing leaves this computer without your OK')
  await panel.getByRole('button', { name: 'Say no' }).click()

  await expect(panel.getByTestId('run-status')).toHaveText('DONE', { timeout: 15_000 })
  await expect(panel).toContainText('1 file changed')
  await shot('run-done.png', false)
  const branch = (await panel.locator('.run-result .mono').innerText()).trim()
  expect(gitIn('show', `${branch}:CLAUDE-WAS-HERE.md`)).toContain('Finish the essay draft')
  expect(gitIn('branch', '--show-current')).toBe('main')

  await panel.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: /^Claude's work/ }).click()
  await expect(page.getByTestId('run-row')).toHaveCount(2)
  await expect(page.getByTestId('run-row').first()).toContainText('Finish the essay draft')
  await expect(page.getByTestId('run-row').first()).toContainText('Do it')
  await expect(page.getByTestId('run-row').first()).toContainText('DONE')
  await expect(page.getByTestId('run-row').last()).toContainText('What do you think?')
  await shot('runs.png')
})

test('Claude suggests next steps for a project, and the chat adds tasks and offers to work on things', async () => {
  await useSampleData()
  // A real (not sample) project, so Claude looks at it.
  const file = path.join(tmp, 'data', 'projects', 'school', 'project.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), sample: false }, null, 2))
  await page.getByRole('button', { name: /^Projects/ }).click()
  await page.getByRole('button', { name: 'Open School' }).click()

  const ideas = page.getByTestId('suggestions')
  await expect(ideas).toContainText('Write down what "finished" means', { timeout: 15_000 })
  await ideas.getByRole('button', { name: 'Add to plan' }).first().click()
  await expect(ideas.getByRole('button', { name: 'Added' })).toHaveCount(1)
  await expect(page.getByTestId('col-next')).toContainText('Write down what "finished" means')
  // What got done reads in plain words.
  await expect(page.getByTestId('col-done')).toContainText('In plain words: essay outline finished')
  await shot('project-suggestions.png')

  await page.getByLabel('Tell Claude about School').fill('add Email the teacher about the deadline')
  await page.getByLabel('Tell Claude about School').press('Enter')
  const chat = page.getByRole('dialog', { name: 'Talk to Claude' })
  await expect(chat).toContainText('Added "Email the teacher about the deadline" to the plan.', { timeout: 15_000 })
  await expect(chat).toContainText('✓ Added to School: Email the teacher about the deadline')

  await chat.getByLabel('Message to Claude').fill('fix the intro paragraph')
  await chat.getByLabel('Message to Claude').press('Enter')
  const offer = chat.getByRole('group', { name: 'Claude offers to work on it' })
  await expect(offer).toContainText('fix the intro paragraph', { timeout: 15_000 })
  await shot('chat.png', false)
  await offer.getByRole('button', { name: 'Not now' }).click()
  await expect(offer).toContainText('Not now.')

  // The conversation is kept in the data folder, and the task really is on the plan.
  const saved = JSON.parse(readFileSync(path.join(tmp, 'data', 'chat.json'), 'utf8')) as { from: string }[]
  expect(saved.map((m) => m.from)).toEqual(['you', 'claude', 'you', 'claude'])
  await chat.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByTestId('col-next')).toContainText('Email the teacher about the deadline')
})

test('closing the window keeps it running in the tray, and opening it again brings it back', async () => {
  await useSampleData()
  const menu = await app.evaluate(() => (globalThis as Record<string, unknown>).__commandCenterTrayMenu as string[])
  expect(menu).toEqual(expect.arrayContaining(['Open Command Center', 'Capture a thought…', 'Start with the computer', 'Quit Command Center']))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))).toEqual([false])
  // Opening Command Center again (a second launch, or the tray) shows the same window.
  await app.evaluate(({ app }) => app.emit('second-instance'))
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))).toEqual([true])
  await expect(page.getByTestId('do-first')).toBeVisible()
})

test('a newer version is downloaded, checked and offered with one click', async () => {
  // The file this computer would install: a Mac update is a zipped-up app, Windows gets an installer.
  let payload: Buffer
  let name: string
  if (process.platform === 'darwin') {
    const src = path.join(tmp, 'pkg')
    mkdirSync(path.join(src, 'Command Center.app', 'Contents'), { recursive: true })
    writeFileSync(path.join(src, 'Command Center.app', 'Contents', 'Info.plist'), '<plist/>')
    execFileSync('tar', ['-czf', path.join(tmp, 'u.tar.gz'), 'Command Center.app'], { cwd: src })
    payload = readFileSync(path.join(tmp, 'u.tar.gz'))
    name = 'Command-Center-999.0.0-mac-arm64.tar.gz'
  } else {
    payload = Buffer.from('pretend installer')
    name = 'Command-Center-999.0.0-win-x64.exe'
  }
  const kind = process.platform === 'darwin' ? 'mac-update' : process.platform === 'win32' ? 'win-installer' : 'linux-test'
  const manifest = {
    version: '999.0.0',
    files: [{ name, sha512: createHash('sha512').update(payload).digest('base64'), size: payload.length, platform: process.platform, arch: process.arch, kind }]
  }
  github.setRelease({ tag: 'v999.0.0', assets: { 'manifest.json': Buffer.from(JSON.stringify(manifest)), [name]: payload } })
  try {
    await useSampleData()
    await page.evaluate((t) => window.commandCenter.connectGithub(t), FAKE_TOKEN)
    const status = await page.evaluate(() => window.commandCenter.checkForUpdate())
    expect(status.message ?? '').toBe('')
    expect(status.state).toBe('ready')
    const banner = page.getByRole('region', { name: 'Update ready' })
    await expect(banner).toContainText('Version 999.0.0 is downloaded and checked')
    await expect(banner.getByRole('button', { name: 'Restart to update' })).toBeVisible()
    const menu = await app.evaluate(() => (globalThis as Record<string, unknown>).__commandCenterTrayMenu as string[])
    expect(menu[0]).toBe('Restart to update to 999.0.0')
    await shot('update-ready.png', false)
  } finally {
    github.setRelease(undefined)
  }
})

test('a download that does not match its fingerprint is thrown away', async () => {
  const name = 'Command-Center-999.0.0-any.bin'
  const kind = process.platform === 'darwin' ? 'mac-update' : process.platform === 'win32' ? 'win-installer' : 'linux-test'
  const manifest = { version: '999.0.0', files: [{ name, sha512: 'not-the-right-hash', size: 4, platform: process.platform, arch: process.arch, kind }] }
  github.setRelease({ tag: 'v999.0.0', assets: { 'manifest.json': Buffer.from(JSON.stringify(manifest)), [name]: Buffer.from('evil') } })
  try {
    await useSampleData()
    await page.evaluate((t) => window.commandCenter.connectGithub(t), FAKE_TOKEN)
    const status = await page.evaluate(() => window.commandCenter.checkForUpdate())
    expect(status.state).toBe('error')
    expect(status.message).toContain('fingerprint')
    await expect(page.getByRole('region', { name: 'Update ready' })).toHaveCount(0)
  } finally {
    github.setRelease(undefined)
  }
})

test('Claude Projects come in from the data export, and Settings can remove a project', async () => {
  await expect(page.getByRole('heading', { name: "Let's find your work." })).toBeVisible()
  await expect(page.getByTestId('candidates')).toContainText('School essays')
  await expect(page.getByTestId('candidates')).not.toContainText('Downloads')
  await expect(page.locator('.cand')).toHaveCount(2)

  await page.getByRole('button', { name: 'Pick the downloaded file' }).click()
  await expect(page.getByTestId('claude-projects-card')).toContainText('3 Claude Projects found.')
  const essay = page.locator('.cand', { hasText: 'English Discussion Post' })
  await expect(essay).toContainText('CLAUDE PROJECT')
  await expect(essay.getByRole('checkbox')).toBeChecked()
  await expect(page.locator('.cand', { hasText: 'Old Idea' }).getByRole('checkbox')).not.toBeChecked()
  // The starter project Claude makes for everyone is left out.
  await expect(page.getByTestId('candidates')).not.toContainText('How to use Claude')
  // NQDesk is both a Claude Code folder and a Claude Project: one row, two sources.
  await expect(page.locator('.cand', { hasText: /nqdesk/i })).toHaveCount(1)
  await expect(page.locator('.cand', { hasText: /nqdesk/i })).toContainText('CLAUDE PROJECT')
  await shot('setup-claude-projects.png')

  await page.getByRole('button', { name: /Add 3 projects/ }).click()
  // Nothing is due, so the briefing offers Claude's top suggestion for the project closest to done.
  await expect(page.getByTestId('do-first')).toContainText('CLAUDE SUGGESTS')
  await shot('briefing-suggestion.png', false)
  await page.getByTestId('do-first').getByRole('button', { name: 'Add to today' }).click()
  await expect(page.getByTestId('do-first')).toContainText('DO THIS FIRST')
  await page.getByRole('button', { name: /^Projects/ }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(3)

  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByTestId('settings-project')).toHaveCount(3)
  await expect(page.getByTestId('settings-project').filter({ hasText: 'English Discussion Post' })).toContainText('Claude Project')
  await expect(page.getByTestId('app-version')).toContainText('Version')
  await page.getByRole('button', { name: 'Remove School essays' }).click()
  await shot('settings.png')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.getByTestId('settings-project')).toHaveCount(2)
  await page.getByRole('button', { name: /^Projects/ }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(2)
})
