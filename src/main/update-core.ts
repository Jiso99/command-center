/**
 * The parts of updating that don't need Electron, so they can be tested
 * directly: comparing versions, picking the right download, checking its
 * fingerprint, unpacking a Mac update, and swapping the app in place.
 */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

/** What each release carries next to its downloads (written by .github/workflows/release.yml). */
export interface Manifest {
  version: string
  files: { name: string; sha512: string; size: number; platform: 'darwin' | 'win32' | 'linux'; arch: 'arm64' | 'x64'; kind: 'mac-update' | 'win-installer' | 'mac-zip' | 'linux-test' }[]
}

/** True when `a` is a newer version than `b` (plain x.y.z). */
export function isNewer(a: string, b: string): boolean {
  const pa = a.replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  }
  return false
}

/** The download that updates this computer, if the release has one. */
export function pickFile(m: Manifest, platform: string, arch: string): Manifest['files'][number] | undefined {
  // Linux builds are only used by the tests here.
  const kind = platform === 'darwin' ? 'mac-update' : platform === 'win32' ? 'win-installer' : 'linux-test'
  return m.files.find((f) => f.kind === kind && f.platform === platform && f.arch === arch)
}

export function sha512(data: Buffer): string {
  return createHash('sha512').update(data).digest('base64')
}

/**
 * Unpacks a .tar.gz (what Mac updates ship as) into `dest`, keeping symbolic
 * links and file modes, which an app bundle needs. Refuses anything that
 * would land outside `dest`.
 */
export async function extractTarGz(tgz: Buffer, dest: string): Promise<void> {
  const tar = gunzipSync(tgz)
  const root = path.resolve(dest)
  const safe = (name: string) => {
    const full = path.resolve(root, name)
    if (full !== root && !full.startsWith(root + path.sep)) throw new Error(`Refused an update file outside its folder: ${name}`)
    return full
  }
  let at = 0
  let pax: Record<string, string> = {}
  let gnuName: string | undefined
  let gnuLink: string | undefined
  while (at + 512 <= tar.length) {
    const h = tar.subarray(at, at + 512)
    if (h.every((b) => b === 0)) break
    const field = (from: number, len: number) => h.subarray(from, from + len).toString('utf8').replace(/\0.*$/s, '')
    const size = parseInt(field(124, 12).trim() || '0', 8)
    const mode = parseInt(field(100, 8).trim() || '644', 8) & 0o777
    const type = String.fromCharCode(h[156] || 48)
    const prefix = field(345, 155)
    const body = tar.subarray(at + 512, at + 512 + size)
    at += 512 + Math.ceil(size / 512) * 512
    if (type === 'x') {
      pax = parsePax(body.toString('utf8'))
      continue
    }
    if (type === 'g') continue
    if (type === 'L') {
      gnuName = body.toString('utf8').replace(/\0.*$/s, '')
      continue
    }
    if (type === 'K') {
      gnuLink = body.toString('utf8').replace(/\0.*$/s, '')
      continue
    }
    const name = pax.path ?? gnuName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100))
    const link = pax.linkpath ?? gnuLink ?? field(157, 100)
    pax = {}
    gnuName = gnuLink = undefined
    if (!name || name === '.' || name === './') continue
    const target = safe(name)
    if (type === '5') {
      await fs.mkdir(target, { recursive: true })
    } else if (type === '2') {
      // A link must point inside the update too.
      const resolved = path.resolve(path.dirname(target), link)
      if (!resolved.startsWith(root + path.sep)) throw new Error(`Refused an update link that points outside its folder: ${name}`)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.rm(target, { force: true })
      await fs.symlink(link, target)
    } else if (type === '0' || type === '7') {
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, body, { mode: mode || 0o644 })
      await fs.chmod(target, mode || 0o644)
    }
  }
}

function parsePax(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  let i = 0
  while (i < text.length) {
    const space = text.indexOf(' ', i)
    if (space < 0) break
    const len = parseInt(text.slice(i, space), 10)
    if (!len) break
    const record = text.slice(space + 1, i + len - 1)
    const eq = record.indexOf('=')
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1)
    i += len
  }
  return out
}

/** The .app folder the running Mac app lives in, from its executable path. */
export function bundleOf(exe: string): string | undefined {
  const bundle = path.resolve(exe, '..', '..', '..')
  return bundle.endsWith('.app') ? bundle : undefined
}

/**
 * Puts a new app bundle where the running one is. The old one is moved aside
 * first (removed at the next start), so a failure halfway puts it back.
 */
export async function swapBundle(current: string, next: string, stamp = Date.now()): Promise<string> {
  if (current.includes('/AppTranslocation/')) {
    throw new Error('Move Command Center into your Applications folder first, then it can update itself.')
  }
  const aside = `${current}.old-${stamp}`
  await fs.rename(current, aside)
  try {
    try {
      await fs.rename(next, current)
    } catch {
      // A different disk: copy instead, keeping links as links.
      await fs.cp(next, current, { recursive: true, verbatimSymlinks: true })
    }
  } catch (err) {
    await fs.rm(current, { recursive: true, force: true }).catch(() => undefined)
    await fs.rename(aside, current)
    throw err
  }
  return aside
}

/** Removes bundles left aside by earlier updates. */
export async function cleanOldBundles(current: string): Promise<void> {
  const dir = path.dirname(current)
  const base = path.basename(current)
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (name.startsWith(`${base}.old-`)) await fs.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => undefined)
  }
}
