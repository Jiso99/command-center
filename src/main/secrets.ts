import { app, safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'

/**
 * Keeps the GitHub token in the system keychain-backed store (Keychain on macOS,
 * DPAPI on Windows), in the app's own settings folder. Hard rule: it is never
 * written to the data folder and never sent to the interface.
 */
let memoryOnly: string | undefined

function tokenPath(): string {
  return path.join(app.getPath('userData'), 'github-token.bin')
}

export async function loadToken(): Promise<string | undefined> {
  if (memoryOnly) return memoryOnly
  if (!safeStorage.isEncryptionAvailable()) return undefined
  try {
    return safeStorage.decryptString(await fs.readFile(tokenPath()))
  } catch {
    return undefined
  }
}

export async function saveToken(token: string): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) {
    // No secure store (only on some Linux setups): keep it for this session only.
    memoryOnly = token
    return
  }
  await fs.mkdir(path.dirname(tokenPath()), { recursive: true })
  await fs.writeFile(tokenPath(), safeStorage.encryptString(token))
}

export async function clearToken(): Promise<void> {
  memoryOnly = undefined
  await fs.rm(tokenPath(), { force: true })
}
