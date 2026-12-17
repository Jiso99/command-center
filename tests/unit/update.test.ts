import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bundleOf, cleanOldBundles, extractTarGz, isNewer, pickFile, sha512, swapBundle, type Manifest } from '../../src/main/update-core'

let tmp: string
beforeEach(() => (tmp = mkdtempSync(path.join(os.tmpdir(), 'cc-update-'))))
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const posix = process.platform !== 'win32'

describe('versions and downloads', () => {
  it('compares versions', () => {
    expect(isNewer('0.6.1', '0.6.0')).toBe(true)
    expect(isNewer('v1.0.0', '0.9.9')).toBe(true)
    expect(isNewer('0.10.0', '0.9.0')).toBe(true)
    expect(isNewer('0.6.0', '0.6.0')).toBe(false)
    expect(isNewer('0.5.9', '0.6.0')).toBe(false)
  })
  it('picks the right file for this computer', () => {
    const m: Manifest = {
      version: '0.7.0',
      files: [
        { name: 'a.zip', sha512: 'x', size: 1, platform: 'darwin', arch: 'arm64', kind: 'mac-zip' },
        { name: 'a.tar.gz', sha512: 'x', size: 1, platform: 'darwin', arch: 'arm64', kind: 'mac-update' },
        { name: 'b.tar.gz', sha512: 'x', size: 1, platform: 'darwin', arch: 'x64', kind: 'mac-update' },
        { name: 'c.exe', sha512: 'x', size: 1, platform: 'win32', arch: 'x64', kind: 'win-installer' }
      ]
    }
    expect(pickFile(m, 'darwin', 'arm64')?.name).toBe('a.tar.gz')
    expect(pickFile(m, 'win32', 'x64')?.name).toBe('c.exe')
    expect(pickFile(m, 'win32', 'arm64')).toBeUndefined()
    expect(sha512(Buffer.from('hi'))).toBe('FQoU7VvqbMcxz4bEFWasQnqNtI7xuf1iZmSzv7uZBx+kySLzPd44cZuMg1Tit6udd+Dmf8EoQ5IKcS5z1Vjhlw==')
  })
})

describe.runIf(posix)('Mac update bundle', () => {
  it('unpacks an app with its links and modes', async () => {
    const src = path.join(tmp, 'src')
    const app = path.join(src, 'Command Center.app', 'Contents')
    mkdirSync(path.join(app, 'MacOS'), { recursive: true })
    mkdirSync(path.join(app, 'Frameworks', 'X.framework', 'Versions', 'A'), { recursive: true })
    writeFileSync(path.join(app, 'MacOS', 'Command Center'), '#!/bin/sh\necho hi\n', { mode: 0o755 })
    writeFileSync(path.join(app, 'Frameworks', 'X.framework', 'Versions', 'A', 'X'), 'lib')
    symlinkSync('A', path.join(app, 'Frameworks', 'X.framework', 'Versions', 'Current'))
    execFileSync('tar', ['-czf', path.join(tmp, 'u.tar.gz'), 'Command Center.app'], { cwd: src })

    const out = path.join(tmp, 'out')
    await extractTarGz(readFileSync(path.join(tmp, 'u.tar.gz')), out)
    const exe = path.join(out, 'Command Center.app', 'Contents', 'MacOS', 'Command Center')
    expect(readFileSync(exe, 'utf8')).toContain('echo hi')
    expect(statSync(exe).mode & 0o111).not.toBe(0)
    expect(readlinkSync(path.join(out, 'Command Center.app', 'Contents', 'Frameworks', 'X.framework', 'Versions', 'Current'))).toBe('A')
  })

  it('refuses files that would land outside the update folder', async () => {
    const header = Buffer.alloc(512)
    header.write('../evil.txt', 0)
    header.write('0000644\0', 100)
    header.write('00000000004\0', 124)
    header.write('0', 156)
    header.write('ustar\0', 257)
    let sum = 0
    header.fill(' ', 148, 156)
    for (const b of header) sum += b
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
    const body = Buffer.alloc(512)
    body.write('evil')
    const tgz = gzipSync(Buffer.concat([header, body, Buffer.alloc(1024)]))
    await expect(extractTarGz(tgz, path.join(tmp, 'out'))).rejects.toThrow(/outside/)
    expect(existsSync(path.join(tmp, 'evil.txt'))).toBe(false)
  })

  it('swaps the app in place and tidies up the old one later', async () => {
    const current = path.join(tmp, 'Applications', 'Command Center.app')
    const next = path.join(tmp, 'staged', 'Command Center.app')
    mkdirSync(current, { recursive: true })
    mkdirSync(next, { recursive: true })
    writeFileSync(path.join(current, 'v'), '0.6.0')
    writeFileSync(path.join(next, 'v'), '0.7.0')
    const aside = await swapBundle(current, next, 1)
    expect(readFileSync(path.join(current, 'v'), 'utf8')).toBe('0.7.0')
    expect(existsSync(aside)).toBe(true)
    await cleanOldBundles(current)
    expect(existsSync(aside)).toBe(false)
    expect(bundleOf(path.join(current, 'Contents', 'MacOS', 'Command Center'))).toBe(current)
  })

  it('puts the old app back if the swap fails, and asks to move a translocated app', async () => {
    const current = path.join(tmp, 'Applications', 'Command Center.app')
    mkdirSync(current, { recursive: true })
    writeFileSync(path.join(current, 'v'), '0.6.0')
    await expect(swapBundle(current, path.join(tmp, 'missing.app'))).rejects.toThrow()
    expect(readFileSync(path.join(current, 'v'), 'utf8')).toBe('0.6.0')
    await expect(swapBundle('/private/var/folders/x/AppTranslocation/ABC/d/Command Center.app', current)).rejects.toThrow(/Applications/)
  })
})
