import { useCallback, useEffect, useRef, useState } from 'react'
import { Recorder } from './recorder'
import type { FromWorker } from './stt.worker'

export type VoiceStatus = 'idle' | 'listening' | 'thinking' | 'error'

export interface Voice {
  status: VoiceStatus
  /** Live microphone levels for the five bars, 0 to 1. */
  levels: number[]
  /** null until the speech model is ready; download progress while it loads. */
  modelPercent: number | null
  modelReady: boolean
  error: string | null
  start: () => Promise<void>
  /** Stops listening and returns what was said ('' if nothing). */
  stop: () => Promise<string>
  /** The last problem, if any, cleared once read. */
  takeError: () => string | null
}

const MIN_SECONDS = 0.4
/** Below this peak level the recording is treated as silence. */
const SILENCE = 0.01

/** One speech worker for the whole app. */
let worker: Worker | null = null
let nextId = 1
let loadAsked = false
const waiting = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>()
const listeners = new Set<(m: FromWorker) => void>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./stt.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data
    if (m.type === 'ready') console.info(`voice: speech model ready on ${m.device}`)
    if (m.type === 'error') console.warn(`voice: ${m.message}`)
    if (m.type === 'text') {
      console.info(`voice: heard ${JSON.stringify(m.text)} in ${m.ms} ms`)
      waiting.get(m.id)?.resolve(m.text)
      waiting.delete(m.id)
    } else if (m.type === 'error' && m.id !== undefined) {
      waiting.get(m.id)?.reject(new Error(m.message))
      waiting.delete(m.id)
    }
    listeners.forEach((l) => l(m))
  }
  return worker
}

function transcribe(audio: Float32Array): Promise<string> {
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    getWorker().postMessage({ type: 'transcribe', id, audio }, [audio.buffer])
  })
}

export function useVoice(): Voice {
  const [status, setStatus] = useState<VoiceStatus>('idle')
  const [levels, setLevels] = useState([0, 0, 0, 0, 0])
  const [modelPercent, setModelPercent] = useState<number | null>(null)
  const [modelReady, setModelReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fake, setFake] = useState(false)
  const testMic = useRef(false)
  const recorder = useRef<Recorder | null>(null)
  const frame = useRef<number | null>(null)
  const lastError = useRef<string | null>(null)
  const fail = (message: string) => {
    lastError.current = message
    setError(message)
    setStatus('error')
  }

  useEffect(() => {
    void window.commandCenter.voiceConfig().then((c) => {
      setFake(c.fake)
      testMic.current = c.testMic
      if (c.fake) {
        setModelReady(true)
        return
      }
      const onMsg = (m: FromWorker) => {
        if (m.type === 'progress') setModelPercent(m.percent)
        if (m.type === 'ready') {
          setModelReady(true)
          setModelPercent(100)
        }
        if (m.type === 'error' && m.id === undefined) setError(`Voice could not get ready: ${m.message}`)
      }
      listeners.add(onMsg)
      // The speech model is loaded the first time someone talks (see start), so
      // the app starts fast and costs nothing for people who never use voice.
      return () => listeners.delete(onMsg)
    })
  }, [])

  const start = useCallback(async () => {
    if (recorder.current) return
    // Start getting the speech model ready while they talk (only does work once).
    if (!fake && !loadAsked) {
      loadAsked = true
      getWorker().postMessage({ type: 'load' })
    }
    setError(null)
    lastError.current = null
    try {
      const allowed = await window.commandCenter.askMic()
      if (!allowed) throw new Error('The microphone is turned off for Command Center. Turn it on in your system privacy settings.')
      const r = new Recorder()
      recorder.current = r
      await r.start(testMic.current ? ((await window.commandCenter.testMic()) ?? undefined) : undefined)
      setStatus('listening')
      const tick = () => {
        setLevels(r.levels())
        frame.current = requestAnimationFrame(tick)
      }
      tick()
    } catch (err) {
      recorder.current = null
      const message = (err as Error).message
      fail(/denied|NotAllowed/i.test(message) ? 'The microphone is turned off for Command Center. Turn it on in your system privacy settings.' : message)
    }
  }, [fake])

  const stop = useCallback(async () => {
    const r = recorder.current
    if (!r) return ''
    recorder.current = null
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    setLevels([0, 0, 0, 0, 0])
    const audio = await r.stop()
    const seconds = audio.length / 16000
    if (seconds < MIN_SECONDS) {
      setStatus('idle')
      return ''
    }
    setStatus('thinking')
    try {
      let peak = 0
      for (let i = 0; i < audio.length; i += 16) peak = Math.max(peak, Math.abs(audio[i]!))
      console.info(`voice: recorded ${seconds.toFixed(1)} s, loudest ${peak.toFixed(3)}`)
      // Whisper invents words ("you", "thank you") for silence, so skip it.
      if (!fake && peak < SILENCE) {
        setStatus('idle')
        return ''
      }
      const text = fake ? `Heard ${seconds.toFixed(1)} seconds${peak > SILENCE ? ' of sound' : ' of silence'}.` : await transcribe(audio)
      setStatus('idle')
      return text.replace(/\[BLANK_AUDIO\]|\(.*?\)/g, '').trim()
    } catch (err) {
      fail(`Could not turn that into text: ${(err as Error).message}`)
      return ''
    }
  }, [fake])

  const takeError = useCallback(() => {
    const e = lastError.current
    lastError.current = null
    if (e) setStatus('idle')
    return e
  }, [])

  return { status, levels, modelPercent, modelReady, error, start, stop, takeError }
}
