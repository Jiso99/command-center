// Writes manifest.json for a release: every download with its size and
// sha512 fingerprint, so the app can check what it fetched before installing.
// Usage: node scripts/make-manifest.mjs <folder with the downloads> <version>
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const [dir, version] = process.argv.slice(2)
if (!dir || !version) throw new Error('usage: make-manifest.mjs <dir> <version>')

const kinds = [
  [/-mac-(arm64|x64)\.tar\.gz$/, 'darwin', 'mac-update'],
  [/-mac-(arm64|x64)\.zip$/, 'darwin', 'mac-zip'],
  [/-win-(x64|arm64)\.exe$/, 'win32', 'win-installer'],
]

const files = []
for (const name of readdirSync(dir).sort()) {
  for (const [re, platform, kind] of kinds) {
    const m = name.match(re)
    if (!m) continue
    const data = readFileSync(path.join(dir, name))
    files.push({ name, sha512: createHash('sha512').update(data).digest('base64'), size: data.length, platform, arch: m[1], kind })
  }
}
for (const need of ['mac-update', 'win-installer']) {
  if (!files.some((f) => f.kind === need)) throw new Error(`No ${need} download found in ${dir}`)
}
writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version, files }, null, 2))
console.log(files.map((f) => `${f.kind} ${f.arch} ${f.name}`).join('\n'))
