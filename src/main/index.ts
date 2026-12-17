import { app, BrowserWindow, dialog, ipcMain, net, session, shell, systemPreferences, utilityProcess, type UtilityProcess } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { ClaudeStatus, EngineRequest, FromEngine, GithubStatus, ToEngine } from '../shared/protocol'
import type { StartRun } from '../shared/runs'
import { ensureClaude, isInstalled } from './claude'
import { handleApp, handleModels, registerSchemes } from './protocols'
import { clearSecret, clearToken, loadSecret, loadToken, saveSecret, saveToken } from './secrets'
import { createTray, openedAtLogin, refreshTray, setStartsWithComputer, startsWithComputer } from './tray'
import { Updater } from './update'
import { isActive, type RunRecord } from '../shared/runs'

registerSchemes()

/** Page where the owner makes a read-only GitHub token, with the form filled in. */
const GITHUB_TOKEN_PAGE =
  'https://github.com/settings/personal-access-tokens/new?name=Command%20Center&description=Lets%20Command%20Center%20see%20your%20projects%20(read%20only)&expires_in=366&contents=read&metadata=read'

/** Requests the interface may send. Anything else is refused. */
const FROM_WINDOW = new Set<EngineRequest['type']>([
  'briefing', 'markDone', 'pushBack', 'resolveNeed', 'projects', 'project', 'updateProject', 'createProject',
  'addCommitment', 'setProgress', 'capture', 'ideas', 'setIdeaStatus', 'promoteIdea', 'setupState', 'discover',
  'import', 'archiveSamples', 'seedSample', 'runs', 'answerRun', 'stopRun', 'chat', 'removeProject'
])

/** claude.ai's page with the Export data button. */
const CLAUDE_EXPORT_PAGE = 'https://claude.ai/settings/data-privacy-controls'

/**
 * Where the data folder lives. Defaults to "Command Center" in the user's
 * Documents folder on both macOS and Windows. Tests point it elsewhere.
 */
function dataDir(): string {
  return process.env.COMMAND_CENTER_DATA ?? path.join(app.getPath('documents'), 'Command Center')
}

/** Per-computer state (not synced), kept in the app's own settings folder. */
function localStatePath(): string {
  return path.join(app.getPath('userData'), 'local-state.json')
}

interface LocalState {
  lastSeenAt?: string
  /** Set once start-with-the-computer has been switched on the first time (or off by the owner). */
  loginItemDecided?: boolean
}

async function readLocalState(): Promise<LocalState> {
  try {
    return JSON.parse(await fs.readFile(localStatePath(), 'utf8')) as LocalState
  } catch {
    return {}
  }
}

async function writeLocalState(patch: LocalState): Promise<void> {
  const next = { ...(await readLocalState()), ...patch }
  await fs.mkdir(path.dirname(localStatePath()), { recursive: true })
  await fs.writeFile(localStatePath(), JSON.stringify(next, null, 2), 'utf8')
}

// Tests run with their own throwaway profile so they never touch real settings.
if (process.env.COMMAND_CENTER_PROFILE) app.setPath('userData', process.env.COMMAND_CENTER_PROFILE)

// One Command Center per computer: opening it again brings the window back.
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => showWindow())

let engine: UtilityProcess | undefined
/** Latest status of each run this session, for the tray. */
const runStatus = new Map<string, RunRecord['status']>()
/** True once the owner chose Quit; until then, closing the window only hides it. */
let quitting = false
let window: BrowserWindow | undefined
let nextId = 1
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
let ready: Promise<void> | undefined

function startEngine(lastSeenAt: string | undefined): Promise<void> {
  engine = utilityProcess.fork(path.join(__dirname, 'engine.js'), [], { serviceName: 'Command Center engine' })
  return new Promise((resolve) => {
    engine!.on('message', (msg: FromEngine) => {
      if (msg.type === 'ready') resolve()
      else if (msg.type === 'changed') window?.webContents.send('cc:changed')
      else if (msg.type === 'run') {
        window?.webContents.send('cc:run', msg.run)
        runStatus.set(msg.run.id, msg.run.status)
        refreshTray()
      }
      else if (msg.type === 'response') {
        const p = pending.get(msg.id)
        if (!p) return
        pending.delete(msg.id)
        if (msg.ok) p.resolve(msg.result)
        else p.reject(new Error(msg.error))
      }
    })
    const init: ToEngine = {
      type: 'init',
      dataDir: dataDir(),
      lastSeenAt,
      name: process.env.COMMAND_CENTER_NAME ?? 'Sam',
      homeDir: process.env.COMMAND_CENTER_HOME ?? os.homedir(),
      workRoot: path.join(app.getPath('userData'), 'runs'),
      agent: FAKE_AGENT ? 'fake' : undefined
    }
    engine!.postMessage(init)
  })
}

async function ask(request: EngineRequest): Promise<unknown> {
  await ready
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    const msg: ToEngine = { type: 'request', id, request }
    engine!.postMessage(msg)
  })
}

/** Shows the window, creating it if needed. */
function showWindow(): void {
  if (!window) createWindow()
  else {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
}

function runLine(): string | undefined {
  const statuses = [...runStatus.values()]
  const going = statuses.filter((s) => isActive({ status: s })).length
  const waiting = statuses.filter((s) => s === 'waiting').length
  if (!going) return undefined
  return `Claude: ${going} run${going === 1 ? '' : 's'} going${waiting ? ` · ${waiting} need${waiting === 1 ? 's' : ''} your OK` : ''}`
}

let startHidden = false

const updater = new Updater(loadToken, (s) => {
  window?.webContents.send('cc:update', s)
  refreshTray()
})
const installUpdate = () =>
  updater.install(() => {
    quitting = true
    app.quit()
  })
ipcMain.handle('cc:update:status', () => updater.status)
ipcMain.handle('cc:update:check', async () => {
  await updater.check()
  return updater.status
})
ipcMain.handle('cc:update:install', () => installUpdate())

function createWindow(): void {
  window = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: '#07090D',
    title: 'Command Center',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  if (!startHidden) window.once('ready-to-show', () => window?.show())
  startHidden = false
  // Closing the window keeps Command Center running in the tray, so runs carry on.
  window.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    window?.hide()
  })
  // Links never open inside the app window.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadURL('app://ui/index.html')
  window.on('closed', () => (window = undefined))
}

ipcMain.handle('cc:request', async (_e, request: EngineRequest) => {
  if (!request || !FROM_WINDOW.has(request.type)) throw new Error('Refused: unknown request')
  // The token is added here, in the main process; the interface never sees it.
  if (request.type === 'discover' || request.type === 'import') {
    return ask({ ...request, token: await loadToken() })
  }
  return ask(request)
})
ipcMain.handle('cc:openDataFolder', async () => {
  await shell.openPath(dataDir())
})

let githubLogin: string | undefined

ipcMain.handle('cc:github:status', async (): Promise<GithubStatus> => {
  const token = await loadToken()
  if (!token) return { connected: false }
  if (!githubLogin) {
    try {
      githubLogin = ((await ask({ type: 'githubUser', token })) as { login: string }).login
    } catch {
      return { connected: true }
    }
  }
  return { connected: true, login: githubLogin }
})
ipcMain.handle('cc:github:connect', async (_e, raw: string): Promise<GithubStatus> => {
  const token = String(raw ?? '').trim()
  if (!/^[A-Za-z0-9_]{20,255}$/.test(token)) throw new Error('That does not look like a GitHub token. Copy the whole token and paste it again.')
  const user = (await ask({ type: 'githubUser', token })) as { login: string }
  await saveToken(token)
  githubLogin = user.login
  void syncGithub()
  return { connected: true, login: user.login }
})
ipcMain.handle('cc:github:disconnect', async () => {
  githubLogin = undefined
  await clearToken()
})
ipcMain.handle('cc:github:tokenPage', async () => {
  await shell.openExternal(GITHUB_TOKEN_PAGE)
})
ipcMain.handle('cc:claude:exportPage', async () => {
  await shell.openExternal(CLAUDE_EXPORT_PAGE)
})
/** The owner picks Claude's data export; only the chosen path ever reaches the engine. */
ipcMain.handle('cc:claude:importExport', async () => {
  let picked = process.env.COMMAND_CENTER_TEST_EXPORT
  if (!picked) {
    const options: Electron.OpenDialogOptions = {
      title: "Pick Claude's data export",
      buttonLabel: 'Use this export',
      // Safari unpacks downloaded zips, so on a Mac the folder works too.
      properties: process.platform === 'darwin' ? ['openFile', 'openDirectory'] : ['openFile'],
      filters: [{ name: 'Claude data export', extensions: ['zip', 'json'] }]
    }
    const r = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (r.canceled || !r.filePaths[0]) return { canceled: true }
    picked = r.filePaths[0]
  }
  const result = (await ask({ type: 'claudeExport', path: picked })) as object
  return { canceled: false, ...result }
})

/** Brings in new commits from GitHub so "While you were away" stays real. */
async function syncGithub(): Promise<void> {
  const token = await loadToken()
  if (!token) return
  try {
    await ask({ type: 'syncGithub', token })
  } catch (err) {
    console.error('[main] GitHub sync failed:', err)
  }
}

/** Tests only: runs use a scripted stand-in instead of Claude. */
const FAKE_AGENT = process.env.COMMAND_CENTER_AGENT === 'fake'

/** Where Claude Code is kept after its one-time download. */
function claudeDir(): string {
  return process.env.COMMAND_CENTER_CLAUDE_DIR ?? path.join(app.getPath('userData'), 'claude')
}

async function claudeStatus(): Promise<ClaudeStatus> {
  return { installed: FAKE_AGENT || (await isInstalled(claudeDir())), hasApiKey: Boolean(await loadSecret('claude-api-key')), fake: FAKE_AGENT }
}

ipcMain.handle('cc:claude:status', () => claudeStatus())
/** False when Chromium draws without a graphics chip; the interface then keeps its background still. */
ipcMain.handle('cc:display:smoothMotion', () => app.getGPUFeatureStatus().gpu_compositing.startsWith('enabled'))
ipcMain.handle('cc:claude:setKey', async (_e, raw: string) => {
  const key = String(raw ?? '').trim()
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw new Error('That does not look like a Claude API key. They start with sk-ant-.')
  await saveSecret('claude-api-key', key)
  return claudeStatus()
})
ipcMain.handle('cc:claude:clearKey', async () => {
  await clearSecret('claude-api-key')
  return claudeStatus()
})
/** Gets Claude Code ready (downloaded once) and the saved key, for anything that asks Claude. The interface never sees the key. */
async function claudeCreds(): Promise<{ claudePath?: string; apiKey?: string }> {
  let claudePath: string | undefined
  if (!FAKE_AGENT) {
    claudePath = process.env.COMMAND_CENTER_CLAUDE_PATH ??
      (await ensureClaude(claudeDir(), (url, init) => net.fetch(String(url), init), (percent) => window?.webContents.send('cc:claude:progress', percent)))
  }
  return { claudePath, apiKey: await loadSecret('claude-api-key') }
}
ipcMain.handle('cc:run:start', async (_e, run: StartRun) => ask({ type: 'startRun', run, ...(await claudeCreds()) }))
ipcMain.handle('cc:brief', async (_e, projectId: string, force?: boolean) => ask({ type: 'brief', projectId: String(projectId), force: Boolean(force), ...(await claudeCreds()) }))
ipcMain.handle('cc:chat:send', async (_e, text: string, projectId?: string) =>
  ask({ type: 'sendChat', text: String(text).slice(0, 4000), projectId: projectId ? String(projectId) : undefined, ...(await claudeCreds()) })
)
ipcMain.handle('cc:chat:action', async (_e, messageId: string, index: number, start: boolean) =>
  ask({ type: 'chatAction', messageId: String(messageId), index: Number(index), start: Boolean(start), ...(await claudeCreds()) })
)

/** Where the speech model is kept after its one-time download. */
function modelsDir(): string {
  return process.env.COMMAND_CENTER_MODELS ?? path.join(app.getPath('userData'), 'models')
}

ipcMain.handle('cc:voice:config', () => ({ fake: process.env.COMMAND_CENTER_STT === 'fake', testMic: Boolean(process.env.COMMAND_CENTER_TEST_MIC) }))
// Tests only: a sound file that stands in for the microphone, for test machines whose mic records silence.
ipcMain.handle('cc:voice:testMic', async () => {
  const file = process.env.COMMAND_CENTER_TEST_MIC
  return file ? new Uint8Array(await fs.readFile(file)) : null
})
ipcMain.handle('cc:voice:askMic', async () => {
  // macOS asks the person once; Windows uses its own privacy setting.
  if (process.platform === 'darwin') return systemPreferences.askForMediaAccess('microphone')
  return true
})

app.whenReady().then(async () => {
  handleApp(path.join(__dirname, '../renderer'))
  handleModels(modelsDir())
  // Only the microphone may be used, and only by the app's own pages.
  const own = (url: string) => url.startsWith('app://ui/') || (!!process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL))
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const audioOnly = permission === 'media' && !(details as { mediaTypes?: string[] }).mediaTypes?.includes('video')
    callback(audioOnly && own(wc.getURL()))
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => permission === 'media' && own(origin + '/'))
  const state = await readLocalState()
  await writeLocalState({ lastSeenAt: new Date().toISOString() })
  ready = startEngine(state.lastSeenAt)
  // Start with the computer, switched on once for an installed app; the tray menu turns it off.
  if (!state.loginItemDecided && app.isPackaged && !process.env.COMMAND_CENTER_PROFILE) {
    setStartsWithComputer(true)
    await writeLocalState({ loginItemDecided: true })
  }
  startHidden = openedAtLogin()
  createWindow()
  const tray = createTray({
    open: showWindow,
    capture: () => {
      showWindow()
      window?.webContents.send('cc:capture')
    },
    quit: () => app.quit(),
    runLine,
    startsWithComputer,
    updateReady: () => (updater.status.state === 'ready' ? updater.status.latest : undefined),
    installUpdate: () => void installUpdate().catch((err: Error) => window?.webContents.send('cc:update', { ...updater.status, state: 'error', message: err.message })),
    setStartsWithComputer: (on) => {
      setStartsWithComputer(on)
      void writeLocalState({ loginItemDecided: true })
      refreshTray()
    }
  })
  ;(globalThis as Record<string, unknown>).__commandCenterTray = tray
  // Updates: only for an installed app (or a test pointing at a stand-in release).
  if (app.isPackaged || process.env.COMMAND_CENTER_UPDATE_REPO) {
    void updater.cleanUp()
    setTimeout(() => void updater.check(), process.env.COMMAND_CENTER_UPDATE_REPO ? 500 : 10_000)
    setInterval(() => void updater.check(), 3600_000)
  }
  void ready.then(syncGithub)
  setInterval(() => void syncGithub(), 30 * 60_000)
  app.on('activate', showWindow)
})

// Opening the window looks for a new version if the last look was a while ago.
app.on('browser-window-focus', () => {
  if (app.isPackaged || process.env.COMMAND_CENTER_UPDATE_REPO) updater.checkIfStale()
})

app.on('window-all-closed', () => {
  // Stay in the tray. Quit from the tray menu.
})

app.on('before-quit', () => {
  quitting = true
})

app.on('will-quit', () => engine?.kill())
