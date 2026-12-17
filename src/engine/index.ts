/**
 * The engine: a background process, separate from the window, that owns the
 * data folder. Later it will also run Claude and keep working with the window closed.
 */
import { watch, type FSWatcher } from 'node:fs'
import type { FromEngine, ToEngine } from '../shared/protocol'
import { ensureDataFolder } from './seed'
import { EngineService } from './service'

const port = process.parentPort
let service: EngineService | undefined
let watcher: FSWatcher | undefined
let debounce: NodeJS.Timeout | undefined

function send(msg: FromEngine): void {
  port.postMessage(msg)
}

function watchDataFolder(dir: string): void {
  try {
    watcher = watch(dir, { recursive: true }, (_event, file) => {
      if (file && String(file).endsWith('.tmp')) return
      // Runs report themselves as they go; their files need no refresh.
      if (file && /[\\/]runs[\\/]/.test(String(file))) return
      clearTimeout(debounce)
      debounce = setTimeout(() => send({ type: 'changed' }), 150)
    })
  } catch (err) {
    console.error('[engine] could not watch the data folder:', err)
  }
}

port.on('message', async (event: { data: ToEngine }) => {
  const msg = event.data
  if (msg.type === 'init') {
    service = new EngineService({
      dataDir: msg.dataDir,
      lastSeenAt: msg.lastSeenAt ? new Date(msg.lastSeenAt) : undefined,
      name: msg.name,
      homeDir: msg.homeDir,
      workRoot: msg.workRoot,
      agent: msg.agent,
      onRun: (run) => send({ type: 'run', run })
    })
    await ensureDataFolder(service.store)
    watchDataFolder(service.store.dataDir)
    send({ type: 'ready', seeded: false })
    return
  }
  if (!service) {
    send({ type: 'response', id: msg.id, ok: false, error: 'Engine is still starting' })
    return
  }
  try {
    const result = await service.handle(msg.request)
    send({ type: 'response', id: msg.id, ok: true, result })
  } catch (err) {
    send({ type: 'response', id: msg.id, ok: false, error: (err as Error).message })
  }
})

process.on('exit', () => watcher?.close())
