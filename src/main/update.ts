/**
 * In-app updates. Every merged version is published as a release of the
 * project's private GitHub repository (see .github/workflows/release.yml).
 * The app checks it with the GitHub token the owner already connected,
 * downloads the right file in the background, checks its SHA-512 against the
 * release's manifest, and installs it on one click: on a Mac by swapping the
 * app bundle and reopening, on Windows by running the installer quietly.
 * Projects, settings and history live outside the app and are kept.
 */
import { app, net } from 'electron'
import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { UpdateStatus } from '../shared/protocol'
import { bundleOf, cleanOldBundles, extractTarGz, isNewer, pickFile, sha512, swapBundle, type Manifest } from './update-core'

const REPO = process.env.COMMAND_CENTER_UPDATE_REPO ?? 'Jiso99/command-center'
const api = () => process.env.COMMAND_CENTER_GITHUB_API ?? 'https://api.github.com'

interface Asset {
  name: string
  url: string
  /** Public download link (the repository is public). */
  browser_download_url?: string
  size: number
}

export class Updater {
  status: UpdateStatus = { state: 'idle', current: app.getVersion() }
  private staged?: { version: string; file: string }
  private checking?: Promise<void>

  constructor(
    private readonly token: () => Promise<string | undefined>,
    private readonly changed: (s: UpdateStatus) => void
  ) {}

  private set(s: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...s, current: app.getVersion() }
    this.changed(this.status)
  }

  /** Looks for a newer version and, if there is one, gets it ready. Safe to call often. */
  check(): Promise<void> {
    this.lastCheck = Date.now()
    this.checking ??= this.run().finally(() => (this.checking = undefined))
    return this.checking
  }

  /** Checks again if the last look was a while ago (used when the window is opened). */
  checkIfStale(minutes = 15): void {
    if (Date.now() - this.lastCheck > minutes * 60_000) void this.check()
  }

  private lastCheck = 0

  private async run(): Promise<void> {
    if (this.staged) return
    // The repository is public, so updates work without GitHub connected; the token just raises GitHub's limits.
    const token = await this.token()
    this.set({ state: 'checking', message: undefined })
    try {
      const release = (await this.json(`${api()}/repos/${REPO}/releases/latest`, token)) as { tag_name: string; assets: Asset[] } | null
      if (!release) return this.set({ state: 'up-to-date' })
      const version = release.tag_name.replace(/^v/, '')
      if (!isNewer(version, app.getVersion())) return this.set({ state: 'up-to-date', latest: version })
      const manifestAsset = release.assets.find((a) => a.name === 'manifest.json')
      if (!manifestAsset) throw new Error('The new version has no manifest.')
      const manifest = JSON.parse((await this.download(manifestAsset, token)).toString('utf8')) as Manifest
      const file = pickFile(manifest, process.platform, process.arch)
      const asset = file && release.assets.find((a) => a.name === file.name)
      if (!file || !asset) throw new Error(`Version ${version} has no download for this computer.`)
      this.set({ state: 'downloading', latest: version, percent: 0 })
      const data = await this.download(asset, token, (p) => this.set({ percent: p }))
      if (sha512(data) !== file.sha512) throw new Error('The download did not match its fingerprint, so it was thrown away.')
      const dir = path.join(app.getPath('userData'), 'updates', version)
      await fs.rm(dir, { recursive: true, force: true })
      await fs.mkdir(dir, { recursive: true })
      let staged: string
      if (process.platform === 'darwin') {
        await extractTarGz(data, dir)
        const name = (await fs.readdir(dir)).find((n) => n.endsWith('.app'))
        if (!name) throw new Error('The Mac update had no app inside.')
        staged = path.join(dir, name)
      } else {
        staged = path.join(dir, file.name)
        await fs.writeFile(staged, data)
      }
      this.staged = { version, file: staged }
      this.set({ state: 'ready', latest: version, percent: 100 })
    } catch (err) {
      this.set({ state: 'error', message: (err as Error).message })
    }
  }

  /** Installs the ready update and reopens the app. */
  async install(quit: () => void): Promise<void> {
    if (!this.staged) throw new Error('No update is ready.')
    if (process.platform === 'darwin') {
      const bundle = bundleOf(app.getPath('exe'))
      if (!bundle) throw new Error('Could not find the installed app to update.')
      await swapBundle(bundle, this.staged.file)
      app.relaunch({ execPath: path.join(bundle, 'Contents', 'MacOS', path.basename(app.getPath('exe'))) })
      quit()
    } else if (process.platform === 'win32') {
      // The installer replaces the app quietly and opens the new version.
      spawn(this.staged.file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref()
      quit()
    } else {
      throw new Error('Updates are for Mac and Windows.')
    }
  }

  /** Tidies up after an update: removes the old app bundle and old downloads. */
  async cleanUp(): Promise<void> {
    const bundle = process.platform === 'darwin' ? bundleOf(app.getPath('exe')) : undefined
    if (bundle) await cleanOldBundles(bundle)
    const updates = path.join(app.getPath('userData'), 'updates')
    for (const v of await fs.readdir(updates).catch(() => [] as string[])) {
      if (!isNewer(v, app.getVersion())) await fs.rm(path.join(updates, v), { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** Asks GitHub with the token, and without it if the token is refused or can't see the repository. */
  private async get(url: string, token: string | undefined, accept: string): Promise<Response> {
    if (token) {
      const res = await net.fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: accept } })
      if (![401, 403, 404].includes(res.status)) return res
    }
    return net.fetch(url, { headers: { Accept: accept } })
  }

  private async json(url: string, token: string | undefined): Promise<unknown> {
    const res = await this.get(url, token, 'application/vnd.github+json')
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`GitHub said ${res.status} while checking for updates.`)
    return res.json()
  }

  private async download(asset: Asset, token: string | undefined, progress?: (percent: number) => void): Promise<Buffer> {
    // The public link first: the API link redirects to storage that can refuse a request still carrying the GitHub token.
    let res = asset.browser_download_url ? await net.fetch(asset.browser_download_url).catch(() => null) : null
    if (!res?.ok) res = await this.get(asset.url, token, 'application/octet-stream')
    if (!res.ok || !res.body) throw new Error(`Could not download the update (${res.status}).`)
    const chunks: Uint8Array[] = []
    let got = 0
    let last = -1
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      got += value.length
      const p = asset.size ? Math.min(99, Math.floor((got / asset.size) * 100)) : 0
      if (progress && p !== last && p % 5 === 0) progress((last = p))
    }
    return Buffer.concat(chunks)
  }
}
