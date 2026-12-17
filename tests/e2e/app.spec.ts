import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Screenshots are saved here as proof of what the app looks like. */
const SHOTS = path.join(__dirname, '..', '..', 'docs', 'screenshots')

let tmp: string
let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  // COMMAND_CENTER_EXECUTABLE points at an installed/packaged app to test the real build.
  const executablePath = process.env.COMMAND_CENTER_EXECUTABLE
  const args = executablePath ? [] : [path.join(__dirname, '..', '..', 'out', 'main', 'index.js')]
  // The Linux test machine runs as an admin user, which Chromium's sandbox refuses.
  if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
  app = await electron.launch({
    executablePath,
    args,
    env: {
      ...process.env,
      COMMAND_CENTER_DATA: path.join(tmp, 'data'),
      COMMAND_CENTER_PROFILE: path.join(tmp, 'profile')
    }
  })
  page = await app.firstWindow()
  await page.setViewportSize({ width: 1280, height: 940 })
  await page.getByTestId('do-first').waitFor()
}

test.beforeEach(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'cc-e2e-'))
  await launch()
})

test.afterEach(async () => {
  await app?.close()
  rmSync(tmp, { recursive: true, force: true })
})

test('first launch shows the morning briefing from sample data', async () => {
  await expect(page.getByTestId('do-first')).toContainText('Finish the essay draft')
  await expect(page.getByTestId('do-first')).toContainText('60% DONE')
  await expect(page.getByText('SAMPLE DATA')).toBeVisible()
  await expect(page.getByTestId('then-today')).toContainText('Review the backtest results')
  await expect(page.getByTestId('needs-you')).toContainText('NEEDS YOU · 2')
  await expect(page.getByTestId('while-away')).toContainText('Leaderboard drafted')
  await expect(page.getByTestId('attention')).toContainText('projects moved')
  await expect(page.getByText('NQDesk is going cold.')).toBeVisible()
  await expect(page.getByText(/pushed "Clean up the mailing list" back 3 times/)).toBeVisible()
  await expect(page.getByText('Roblox game is at 92%.')).toBeVisible()

  // The sample data was written as readable files in the data folder.
  const file = path.join(tmp, 'data', 'projects', 'school', 'commitments.json')
  expect(JSON.parse(readFileSync(file, 'utf8'))[0].title).toBe('Finish the essay draft')

  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOTS, 'briefing.png'), fullPage: true })
})

test('marking the first task done saves it and moves the plan along', async () => {
  await page.getByRole('button', { name: 'Mark done' }).first().click()
  await expect(page.getByTestId('do-first')).not.toContainText('Finish the essay draft')
  await expect(page.getByTestId('do-first')).toContainText('Review the backtest results')
  await expect(page.getByTestId('while-away')).toContainText('Finished: Finish the essay draft.')

  const file = path.join(tmp, 'data', 'projects', 'school', 'commitments.json')
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  expect(saved[0].done).toBe(true)
})

test('pushing a task to tomorrow counts the push-back', async () => {
  await page.getByRole('button', { name: 'Push to tomorrow' }).click()
  const file = path.join(tmp, 'data', 'projects', 'school', 'commitments.json')
  await expect.poll(() => JSON.parse(readFileSync(file, 'utf8'))[0].timesPushedBack).toBe(1)
  await expect(page.getByTestId('do-first')).not.toContainText('Finish the essay draft')
})

test('editing a file in the data folder updates the screen on its own', async () => {
  const file = path.join(tmp, 'data', 'projects', 'command-center', 'commitments.json')
  writeFileSync(file, JSON.stringify([{ id: 'ship', title: 'Ship the first build', due: '2000-01-01' }], null, 2))
  await expect(page.getByTestId('do-first')).toContainText('Ship the first build')
  await expect(page.getByTestId('do-first')).toContainText('overdue')
})

test('a broken file is reported instead of crashing', async () => {
  writeFileSync(path.join(tmp, 'data', 'projects', 'nqdesk', 'project.json'), '{ not json')
  await expect(page.getByTestId('problems')).toContainText('projects/nqdesk/project.json'.replace(/\//g, path.sep))
  await expect(page.getByTestId('do-first')).toContainText('Finish the essay draft')
  await page.screenshot({ path: path.join(SHOTS, 'broken-file.png') })
})

test('the window stays usable at a small size', async () => {
  await page.setViewportSize({ width: 900, height: 700 })
  await expect(page.getByTestId('do-first')).toBeVisible()
  await page.screenshot({ path: path.join(SHOTS, 'briefing-small.png'), fullPage: true })
})
