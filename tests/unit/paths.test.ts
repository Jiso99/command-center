import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { inside, isAllowedModelPath } from '../../src/main/paths'

describe('serving files safely', () => {
  const root = path.resolve('/app/renderer')
  it('serves files inside the folder', () => {
    expect(inside(root, '/index.html')).toBe(path.join(root, 'index.html'))
    expect(inside(root, '/assets/a%20b.js')).toBe(path.join(root, 'assets', 'a b.js'))
  })
  it('refuses anything that climbs out', () => {
    expect(inside(root, '/../secret.txt')).toBe(path.join(root, 'secret.txt'))
    expect(inside(root, '/%2e%2e/%2e%2e/etc/passwd')).toBe(path.join(root, 'etc', 'passwd'))
    expect(inside(root, '/..\\..\\x')).toBe(path.join(root, 'x'))
    expect(inside(root, '/%E0%A4%A')).toBeNull()
  })
})

describe('speech model downloads', () => {
  it('only allows the Whisper English models', () => {
    expect(isAllowedModelPath('/onnx-community/whisper-base.en/resolve/main/onnx/encoder_model_quantized.onnx')).toBe(true)
    expect(isAllowedModelPath('/onnx-community/whisper-base.en/resolve/main/config.json')).toBe(true)
    expect(isAllowedModelPath('/someone/else/resolve/main/x.onnx')).toBe(false)
    expect(isAllowedModelPath('/onnx-community/whisper-base.en/resolve/main/../../x')).toBe(false)
  })
})
