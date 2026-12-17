import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** A stand-in for api.github.com with two repositories, used by the tests. */
export const FAKE_TOKEN = 'github_pat_TESTTOKEN0000000000000000'

export interface FakeRelease {
  tag: string
  /** name -> contents */
  assets: Record<string, Buffer>
}

export async function startFakeGithub(
  now = new Date()
): Promise<{ url: string; close: () => Promise<void>; hits: string[]; setRelease: (r: FakeRelease | undefined) => void }> {
  let release: FakeRelease | undefined
  const hits: string[] = []
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString()
  const repos = [
    { full_name: 'sam/nq-desk', name: 'NQDesk', description: 'Futures trading bot', pushed_at: daysAgo(2), archived: false, fork: false },
    { full_name: 'sam/roblox-obby', name: 'roblox-obby', description: null, pushed_at: daysAgo(5), archived: false, fork: false },
    { full_name: 'sam/old-site', name: 'old-site', description: 'Old website', pushed_at: daysAgo(400), archived: false, fork: false },
    { full_name: 'sam/archived', name: 'archived', description: null, pushed_at: daysAgo(1), archived: true, fork: false }
  ]
  const server: Server = createServer((req, res) => {
    hits.push(req.url ?? '')
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const url = new URL(req.url ?? '/', 'http://x')
    // Public download links, like a public repository's release files: no token, and one is refused.
    const pub = url.pathname.match(/^\/download\/(\d+)$/)
    if (pub && release) {
      if (req.headers.authorization) return send(400, { message: 'Only one auth mechanism allowed' })
      const body = Object.values(release.assets)[Number(pub[1])]
      if (body) {
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(body.length) })
        return res.end(body)
      }
    }
    if (req.headers.authorization !== `Bearer ${FAKE_TOKEN}`) return send(401, { message: 'Bad credentials' })
    if (url.pathname === '/user') return send(200, { login: 'sam', name: 'Sam' })
    if (/^\/repos\/[^/]+\/[^/]+\/releases\/latest$/.test(url.pathname)) {
      if (!release) return send(404, { message: 'Not Found' })
      const names = Object.keys(release.assets)
      return send(200, {
        tag_name: release.tag,
        assets: names.map((name, i) => ({
          name,
          url: `http://${req.headers.host}/assets/${i}`,
          browser_download_url: `http://${req.headers.host}/download/${i}`,
          size: release!.assets[name]!.length }))
      })
    }
    const asset = url.pathname.match(/^\/assets\/(\d+)$/)
    if (asset && release && req.headers.accept === 'application/octet-stream') {
      const body = Object.values(release.assets)[Number(asset[1])]
      if (body) {
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(body.length) })
        return res.end(body)
      }
    }
    if (url.pathname === '/user/repos') return send(200, url.searchParams.get('page') === '1' ? repos : [])
    const m = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/commits$/)
    if (m) {
      return send(200, [
        { commit: { message: 'Tune the entry filter\n\nlonger body', author: { date: daysAgo(0.2) } } },
        { commit: { message: 'Add backtest report', author: { date: daysAgo(1) } } }
      ])
    }
    send(404, { message: 'Not Found' })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  return { url: `http://127.0.0.1:${port}`, hits, close: () => new Promise((r) => server.close(() => r())), setRelease: (r) => (release = r) }
}

/** Writes a fake Claude Code history folder under a fake home directory. */
export function fakeClaudeHistory(fs: typeof import('node:fs'), path: typeof import('node:path'), home: string, folders: string[]): void {
  folders.forEach((folder, i) => {
    const dir = path.join(home, '.claude', 'projects', `p${i}`)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 's.jsonl'), `{"type":"summary"}\n${JSON.stringify({ type: 'user', cwd: folder })}\n`)
  })
}
