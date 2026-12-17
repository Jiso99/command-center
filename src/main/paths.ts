import path from 'node:path'

/** Resolves a request path inside a folder, or null if it tries to leave it. */
export function inside(root: string, requestPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(requestPath)
  } catch {
    return null
  }
  const target = path.resolve(root, '.' + path.posix.normalize('/' + decoded.replace(/\\/g, '/')))
  const rel = path.relative(root, target)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  return target
}

/** Only these speech models may be downloaded. */
const MODEL_PATH = /^\/onnx-community\/whisper-(tiny|base|small)\.en\/resolve\/main\/[A-Za-z0-9_./-]+$/

export function isAllowedModelPath(p: string): boolean {
  return MODEL_PATH.test(p) && !p.includes('..')
}

