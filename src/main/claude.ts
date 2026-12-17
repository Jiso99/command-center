/**
 * Gets Claude Code (the program the Agent SDK drives) onto this computer the
 * first time a run starts, instead of shipping ~300 MB inside the app. The
 * exact version matching the SDK is downloaded from the npm registry and
 * checked against its published SHA-512 before it is ever run.
 */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

export const CLAUDE_VERSION = '0.3.351'

/** Published integrity of each platform's package (npm `dist.integrity`). */
const PACKAGES: Record<string, string> = {
  'darwin-arm64': 'sha512-jmyVpa+v5MkyQmItw2Pl8MTv/Y/E0aGlUxKQEVWc2gW5x4+WiR4FMQSNyRUFxnEl5n+uC1KT+xGM8e4j/mP/sw==',
  'darwin-x64': 'sha512-MAorlD7JwTYmczW8WLanHVto30WyV6tYH++njdBBtakdp9OzC+nSZN/1Fg0T7HZvLUflkvHNCQHNjxDFMf0ipQ==',
  'win32-x64': 'sha512-e12CY5xBzLMvAYp4PqMKexuIUHo0C54aRNxxXvbWfTTwOjseWnfReS3h7E8KE9m/JybS8fDYJldXN2NCdNK4Sw==',
  'win32-arm64': 'sha512-6yWgey9HAQLKMaRMFAJpIPgdSpw+YVbXx4CXmcn+PCtSVwK6/5voGjgA7bQldhhOaLBpOfqlEsfqf2hSMiEzSQ==',
  'linux-x64': 'sha512-FLkNYsTqRi3B8G1L06krRT3sonBG8wdZUpOYRGJCNI+0brH0AUgrCP1YS3yDbip/NCEGRGDgFIKuF2cvprRHcQ==',
  'linux-arm64': 'sha512-/7bc3laFx3XeEnaC6HrphN0zDStkKhDIDzpwhVHE3ZR7mbALw/HDBm/JwxFwSM73cjemzYb10w0co0hP0wIZrA=='
}

export function claudeTarget(platform = process.platform, arch = process.arch): { pkg: string; url: string; integrity: string; binary: string } {
  const key = `${platform}-${arch}`
  const integrity = PACKAGES[key]
  if (!integrity) throw new Error(`Claude Code isn't available for this computer (${key}).`)
  const pkg = `claude-agent-sdk-${key}`
  return {
    pkg,
    url: `https://registry.npmjs.org/@anthropic-ai/${pkg}/-/${pkg}-${CLAUDE_VERSION}.tgz`,
    integrity,
    binary: platform === 'win32' ? 'claude.exe' : 'claude'
  }
}

export function claudePath(root: string): string {
  return path.join(root, CLAUDE_VERSION, claudeTarget().binary)
}

export async function isInstalled(root: string): Promise<boolean> {
  try {
    await fs.access(claudePath(root))
    return true
  } catch {
    return false
  }
}

let installing: Promise<string> | undefined

/** Downloads and checks Claude Code once; later calls return the same path. */
export function ensureClaude(root: string, fetcher: typeof fetch, onProgress: (percent: number) => void): Promise<string> {
  installing ??= install(root, fetcher, onProgress).finally(() => (installing = undefined))
  return installing
}

async function install(root: string, fetcher: typeof fetch, onProgress: (percent: number) => void): Promise<string> {
  const target = claudeTarget()
  const dest = claudePath(root)
  if (await isInstalled(root)) return dest
  const res = await fetcher(target.url)
  if (!res.ok || !res.body) throw new Error(`Could not download Claude Code (${res.status}).`)
  const total = Number(res.headers.get('content-length')) || 0
  const chunks: Uint8Array[] = []
  let got = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    got += value.length
    if (total) onProgress(Math.min(99, Math.round((got / total) * 100)))
  }
  const tgz = Buffer.concat(chunks)
  const [algo, expected] = [target.integrity.split('-')[0]!, target.integrity.slice(target.integrity.indexOf('-') + 1)]
  const actual = createHash(algo).update(tgz).digest('base64')
  if (actual !== expected) throw new Error('The Claude Code download did not match its published fingerprint, so it was thrown away.')
  const file = untarOne(gunzipSync(tgz), `package/${target.binary}`)
  if (!file) throw new Error('The Claude Code download was missing its program.')
  await fs.mkdir(path.dirname(dest), { recursive: true })
  const tmp = `${dest}.${process.pid}.part`
  await fs.writeFile(tmp, file, { mode: 0o755 })
  await fs.rename(tmp, dest)
  onProgress(100)
  return dest
}

/** Pulls one file out of a tar archive (ustar, with long names via pax/GNU headers). */
export function untarOne(tar: Buffer, wanted: string): Buffer | undefined {
  let at = 0
  let longName: string | undefined
  while (at + 512 <= tar.length) {
    const header = tar.subarray(at, at + 512)
    if (header.every((b) => b === 0)) break
    const field = (from: number, len: number) => header.subarray(from, from + len).toString('utf8').replace(/\0.*$/s, '')
    const size = parseInt(field(124, 12).trim() || '0', 8)
    const type = String.fromCharCode(header[156] ?? 48)
    const prefix = field(345, 155)
    let name = longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100))
    longName = undefined
    const body = tar.subarray(at + 512, at + 512 + size)
    at += 512 + Math.ceil(size / 512) * 512
    if (type === 'L') {
      longName = body.toString('utf8').replace(/\0.*$/s, '')
      continue
    }
    if (type === 'x') {
      const m = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8'))
      if (m) longName = m[1]
      continue
    }
    if ((type === '0' || type === '\0') && name === wanted) return Buffer.from(body)
    name = ''
  }
  return undefined
}
