import { app, BrowserWindow, ipcMain, shell, utilityProcess, type UtilityProcess } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { EngineRequest, FromEngine, ToEngine } from '../shared/protocol'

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

async function readLastSeen(): Promise<string | undefined> {
  try {
    const raw = JSON.parse(await fs.readFile(localStatePath(), 'utf8')) as { lastSeenAt?: string }
    return raw.lastSeenAt
  } catch {
    return undefined
  }
}

async function writeLastSeen(at: Date): Promise<void> {
  await fs.mkdir(path.dirname(localStatePath()), { recursive: true })
  await fs.writeFile(localStatePath(), JSON.stringify({ lastSeenAt: at.toISOString() }, null, 2), 'utf8')
}

// Tests run with their own throwaway profile so they never touch real settings.
if (process.env.COMMAND_CENTER_PROFILE) app.setPath('userData', process.env.COMMAND_CENTER_PROFILE)

let engine: UtilityProcess | undefined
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
      else if (msg.type === 'response') {
        const p = pending.get(msg.id)
        if (!p) return
        pending.delete(msg.id)
        if (msg.ok) p.resolve(msg.result)
        else p.reject(new Error(msg.error))
      }
    })
    const init: ToEngine = { type: 'init', dataDir: dataDir(), lastSeenAt, name: process.env.COMMAND_CENTER_NAME ?? 'Sam' }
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
  window.once('ready-to-show', () => window?.show())
  // Links never open inside the app window.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(path.join(__dirname, '../renderer/index.html'))
  window.on('closed', () => (window = undefined))
}

ipcMain.handle('cc:request', (_e, request: EngineRequest) => ask(request))
ipcMain.handle('cc:openDataFolder', async () => {
  await shell.openPath(dataDir())
})

app.whenReady().then(async () => {
  const lastSeenAt = await readLastSeen()
  await writeLastSeen(new Date())
  ready = startEngine(lastSeenAt)
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // Tray mode comes later; for now closing the window quits on every system.
  app.quit()
})

app.on('will-quit', () => engine?.kill())
