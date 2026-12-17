import { net, protocol } from 'electron'
import { createWriteStream, promises as fs } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { inside, isAllowedModelPath } from './paths'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Two private address schemes:
 *  - app://ui/...       serves the interface's own files (lets voice run in a worker, securely)
 *  - ccmodel://hf/...   serves the speech model, downloaded once from Hugging Face and kept on disk
 */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
    { scheme: 'ccmodel', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
  ])
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.onnx': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8'
}

/** Headers that let the page use fast multi-threaded speech recognition. */
const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'cross-origin'
}

export function handleApp(rendererDir: string): void {
  protocol.handle('app', async (req) => {
    const url = new URL(req.url)
    const file = inside(rendererDir, url.pathname === '/' ? '/index.html' : url.pathname)
    if (!file) return new Response('Not found', { status: 404 })
    try {
      const body = await fs.readFile(file)
      return new Response(body, {
        headers: { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', ...ISOLATION }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

export function handleModels(modelsDir: string, upstream = 'https://huggingface.co'): void {
  protocol.handle('ccmodel', async (req) => {
    const url = new URL(req.url)
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length', ...ISOLATION }
    if (!isAllowedModelPath(url.pathname)) return new Response('Refused', { status: 403, headers: cors })
    const file = inside(modelsDir, url.pathname)
    if (!file) return new Response('Refused', { status: 403, headers: cors })
    try {
      // Large files: let Electron stream them from disk rather than holding them in memory here.
      const size = (await fs.stat(file)).size
      const disk = await net.fetch(pathToFileURL(file).href)
      return new Response(disk.body, { headers: { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': String(size), ...cors } })
    } catch {
      // Not on disk yet: fetch it once.
    }
    const range = req.headers.get('range')
    if (range) {
      // A quick "does this file exist, how big is it" check: pass it through, keep nothing.
      try {
        const head = await net.fetch(`${upstream}${url.pathname}`, { headers: { Range: range } })
        const headers: Record<string, string> = { 'Content-Type': head.headers.get('content-type') ?? 'application/octet-stream', ...cors }
        for (const h of ['content-range', 'content-length']) {
          const v = head.headers.get(h)
          if (v) headers[h] = v
        }
        return new Response(head.body, { status: head.status, headers })
      } catch (err) {
        return new Response(`Download failed: ${(err as Error).message}`, { status: 502, headers: cors })
      }
    }
    let res: Response
    try {
      res = await net.fetch(`${upstream}${url.pathname}`)
    } catch (err) {
      return new Response(`Download failed: ${(err as Error).message}`, { status: 502, headers: cors })
    }
    if (!res.ok || !res.body) return new Response(`Download failed (${res.status})`, { status: res.status || 502, headers: cors })
    // Stream it to the page (so progress shows) and to disk at the same time.
    const [toPage, toDisk] = res.body.tee()
    void saveStream(toDisk, file)
    const headers: Record<string, string> = { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', ...cors }
    const length = res.headers.get('content-length')
    if (length) headers['Content-Length'] = length
    return new Response(toPage, { headers })
  })
}

async function saveStream(stream: ReadableStream<Uint8Array>, file: string): Promise<void> {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.part`
  try {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await pipeline(Readable.fromWeb(stream as unknown as WebReadableStream), createWriteStream(tmp))
    await fs.rename(tmp, file)
  } catch (err) {
    console.error('[models] could not save', file, err)
    await fs.rm(tmp, { force: true })
  }
}
