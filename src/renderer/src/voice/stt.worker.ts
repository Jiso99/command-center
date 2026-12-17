/// <reference lib="webworker" />
/**
 * Speech to text, entirely on this computer: Whisper (base, English) running in
 * WebAssembly or WebGPU. Audio never leaves the machine. The model is downloaded
 * once through the app's own ccmodel:// address and kept on disk.
 */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'

export const MODEL = 'onnx-community/whisper-base.en'

env.allowLocalModels = false
env.allowRemoteModels = true
env.useBrowserCache = false
// The library only checks which files exist for http(s) addresses, so it keeps
// asking huggingface.co, and every request is sent through the app's own
// ccmodel:// address instead (allowlisted, and kept on disk after one download).
const HF = 'https://huggingface.co/'
const fetchDirect = self.fetch.bind(self)
env.fetch = (input: string | URL, init?: RequestInit) => {
  const url = String(input)
  return fetchDirect(url.startsWith(HF) ? `ccmodel://hf/${url.slice(HF.length)}` : url, init)
}
// Use the copies bundled with the app instead of a download from a CDN.
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } }
if (onnx.wasm) {
  onnx.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(mjsUrl, self.location.href).href }
  // Half the cores at most, so the rest of the computer (and the app's window) stays quick.
  onnx.wasm.numThreads = Math.max(1, Math.min(4, Math.floor((self.navigator.hardwareConcurrency || 2) / 2)))
}

export type ToWorker = { type: 'load' } | { type: 'transcribe'; id: number; audio: Float32Array }
export type FromWorker =
  | { type: 'progress'; percent: number }
  | { type: 'ready'; device: string }
  | { type: 'text'; id: number; text: string; ms: number }
  | { type: 'error'; id?: number; message: string }

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null
const post = (m: FromWorker) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m)

function load(): Promise<AutomaticSpeechRecognitionPipeline> {
  if (asr) return asr
  const loaded = new Map<string, number>()
  const total = new Map<string, number>()
  const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status === 'progress' && p.file && p.total) {
      loaded.set(p.file, p.loaded ?? 0)
      total.set(p.file, p.total)
      const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
      post({ type: 'progress', percent: Math.min(99, Math.round((sum(loaded) / Math.max(1, sum(total))) * 100)) })
    }
  }
  const make = async (device: 'webgpu' | 'wasm') =>
    (await pipeline('automatic-speech-recognition', MODEL, {
      device,
      dtype: device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
      progress_callback
    })) as AutomaticSpeechRecognitionPipeline
  asr = (async () => {
    const gpu = (self.navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
    if (gpu && (await gpu.requestAdapter().catch(() => null))) {
      try {
        const p = await make('webgpu')
        post({ type: 'ready', device: 'webgpu' })
        return p
      } catch {
        // Fall back to WebAssembly below.
      }
    }
    const p = await make('wasm')
    post({ type: 'ready', device: 'wasm' })
    return p
  })()
  asr.catch(() => (asr = null))
  return asr
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data
  try {
    if (msg.type === 'load') {
      await load()
      return
    }
    const started = performance.now()
    const run = await load()
    const out = (await run(msg.audio, { chunk_length_s: 30, stride_length_s: 5 })) as { text: string } | { text: string }[]
    const text = (Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text).trim()
    post({ type: 'text', id: msg.id, text, ms: Math.round(performance.now() - started) })
  } catch (err) {
    post({ type: 'error', id: msg.type === 'transcribe' ? msg.id : undefined, message: (err as Error).message || String(err) })
  }
}
