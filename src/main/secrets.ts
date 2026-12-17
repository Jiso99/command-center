import { app, safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'

/**
 * Keeps secrets (the GitHub token, the Claude API key) in the system's
 * keychain-backed store (Keychain on macOS, DPAPI on Windows), in the app's own
 * settings folder. Hard rule: they are never written to the data folder and
 * never sent to the interface.
 */
type Name = 'github-token' | 'claude-api-key'
const memoryOnly = new Map<Name, string>()

function secretPath(name: Name): string {
  return path.join(app.getPath('userData'), `${name}.bin`)
}

export async function loadSecret(name: Name): Promise<string | undefined> {
  if (memoryOnly.has(name)) return memoryOnly.get(name)
  if (!safeStorage.isEncryptionAvailable()) return undefined
  try {
    return safeStorage.decryptString(await fs.readFile(secretPath(name)))
  } catch {
    return undefined
  }
}

export async function saveSecret(name: Name, value: string): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) {
    // No secure store (only on some Linux setups): keep it for this session only.
    memoryOnly.set(name, value)
    return
  }
  await fs.mkdir(path.dirname(secretPath(name)), { recursive: true })
  await fs.writeFile(secretPath(name), safeStorage.encryptString(value))
}

export async function clearSecret(name: Name): Promise<void> {
  memoryOnly.delete(name)
  await fs.rm(secretPath(name), { force: true })
}

export const loadToken = () => loadSecret('github-token')
export const saveToken = (token: string) => saveSecret('github-token', token)
export const clearToken = () => clearSecret('github-token')
