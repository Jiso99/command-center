/** Records the microphone as 16 kHz mono samples (what Whisper expects) and reports live levels. */
export class Recorder {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: ScriptProcessorNode | null = null
  private analyser: AnalyserNode | null = null
  private chunks: Float32Array[] = []
  private bins = new Uint8Array(0)

  /** `testSound` (tests only) plays a sound file in place of the microphone. */
  async start(testSound?: Uint8Array): Promise<void> {
    this.chunks = []
    this.ctx = new AudioContext({ sampleRate: 16000 })
    let source: AudioNode
    if (testSound) {
      const player = this.ctx.createBufferSource()
      player.buffer = await this.ctx.decodeAudioData(testSound.slice().buffer)
      player.start()
      source = player
    } else {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
      source = this.ctx.createMediaStreamSource(this.stream)
    }
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 256
    this.bins = new Uint8Array(this.analyser.frequencyBinCount)
    this.node = this.ctx.createScriptProcessor(4096, 1, 1)
    this.node.onaudioprocess = (e) => this.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)))
    source.connect(this.analyser)
    source.connect(this.node)
    // A processor only runs while connected to an output; it outputs silence.
    this.node.connect(this.ctx.destination)
  }

  /** Five levels from 0 to 1 for the little bars. */
  levels(): number[] {
    if (!this.analyser) return [0, 0, 0, 0, 0]
    this.analyser.getByteFrequencyData(this.bins)
    const bands = [2, 4, 8, 16, 32]
    let from = 1
    return bands.map((to) => {
      let max = 0
      for (let i = from; i < to && i < this.bins.length; i++) max = Math.max(max, this.bins[i]!)
      from = to
      return Math.min(1, max / 200)
    })
  }

  async stop(): Promise<Float32Array> {
    this.node?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    await this.ctx?.close().catch(() => undefined)
    this.node = null
    this.analyser = null
    this.ctx = null
    this.stream = null
    const length = this.chunks.reduce((n, c) => n + c.length, 0)
    const audio = new Float32Array(length)
    let at = 0
    for (const c of this.chunks) {
      audio.set(c, at)
      at += c.length
    }
    this.chunks = []
    return audio
  }
}
