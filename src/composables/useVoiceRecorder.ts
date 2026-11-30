import { onUnmounted, ref } from 'vue'

export interface VoiceRecording {
  blob: Blob
  durationMs: number
  mimetype: string
}

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  const candidates = [
    'audio/ogg;codecs=opus',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
  ]
  return candidates.find((type) => {
    try {
      return MediaRecorder.isTypeSupported(type)
    } catch {
      return false
    }
  }) ?? ''
}

export function canRecordVoice(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== 'undefined'
  )
}

export async function getAudioDuration(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const audio = new Audio()
    const finish = (value: number) => {
      audio.src = ''
      URL.revokeObjectURL(url)
      resolve(Number.isFinite(value) ? Math.max(0, Math.round(value * 1000)) : 0)
    }
    audio.addEventListener('loadedmetadata', () => finish(audio.duration * 1000))
    audio.addEventListener('error', () => finish(0))
    setTimeout(() => finish(0), 5000)
    audio.src = url
  })
}

/**
 * Microphone recorder with a small, UI-friendly state machine. It intentionally
 * records only locally; upload/encryption is done in services/matrix/attachments.
 */
export function useVoiceRecorder() {
  const recording = ref(false)
  const stopping = ref(false)
  const durationMs = ref(0)
  const error = ref('')

  let recorder: MediaRecorder | null = null
  let stream: MediaStream | null = null
  let chunks: Blob[] = []
  let timer: ReturnType<typeof setInterval> | null = null
  let startedAt = 0
  let discard = false
  let stopResolve: ((value: VoiceRecording | null) => void) | null = null
  let stopPromise: Promise<VoiceRecording | null> | null = null

  function cleanupTracks() {
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    if (timer) clearInterval(timer)
    timer = null
  }

  function resetState() {
    recording.value = false
    stopping.value = false
    durationMs.value = 0
    recorder = null
    chunks = []
    stopResolve = null
    stopPromise = null
  }

  async function start(): Promise<void> {
    error.value = ''
    if (recording.value) return
    if (!canRecordVoice()) {
      throw new Error('ضبط صدا در این نسخه پشتیبانی نمی‌شود. می‌توانید فایل صوتی انتخاب کنید.')
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
    } catch (e) {
      const name = (e as { name?: string })?.name
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new Error('دسترسی به میکروفون داده نشد. در تنظیمات سیستم اجازه‌ی دسترسی بدهید.')
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        throw new Error('میکروفونی پیدا نشد. یک میکروفون وصل کنید یا فایل صوتی انتخاب کنید.')
      }
      throw new Error('شروع ضبط صدا ناموفق بود.')
    }

    const mimeType = pickMimeType()
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000 })
        : new MediaRecorder(stream, { audioBitsPerSecond: 64_000 })
    } catch {
      cleanupTracks()
      throw new Error('قالب ضبط صدا در این سیستم پشتیبانی نمی‌شود.')
    }

    chunks = []
    discard = false
    startedAt = Date.now()
    durationMs.value = 0
    recording.value = true

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data)
    })
    recorder.addEventListener('stop', () => {
      const duration = Math.max(0, Date.now() - startedAt)
      const actualMime = recorder?.mimeType || mimeType || 'audio/ogg'
      const blob = new Blob(chunks, { type: actualMime })
      const result: VoiceRecording | null = discard
        ? null
        : { blob, durationMs: duration, mimetype: actualMime }
      const resolve = stopResolve
      cleanupTracks()
      resetState()
      resolve?.(result)
    })
    recorder.addEventListener('error', () => {
      error.value = 'ضبط صدا با خطا متوقف شد.'
    })

    timer = setInterval(() => {
      durationMs.value = Math.max(0, Date.now() - startedAt)
    }, 200)
    recorder.start(250)
  }

  function stop(): Promise<VoiceRecording | null> {
    if (!recording.value || !recorder) return Promise.resolve(null)
    if (stopPromise) return stopPromise
    stopping.value = true
    stopPromise = new Promise<VoiceRecording | null>((resolve) => {
      stopResolve = resolve
      recorder?.stop()
    })
    return stopPromise
  }

  function cancel(): void {
    discard = true
    if (recorder && recording.value) {
      stop().catch(() => undefined)
    } else {
      cleanupTracks()
      resetState()
    }
  }

  onUnmounted(() => {
    discard = true
    try {
      if (recorder && recording.value) recorder.stop()
    } catch {
      // Already stopped.
    }
    cleanupTracks()
  })

  return {
    recording,
    stopping,
    durationMs,
    error,
    start,
    stop,
    cancel,
  }
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/**
 * Convert a recorded audio blob to 16-bit mono WAV. Voice messages are short,
 * and WAV is decodable by WebKitGTK/GStreamer, Chromium and Firefox, unlike
 * some Ogg/Opus combinations produced by WebView MediaRecorder implementations.
 * Returns null when the recorded bytes cannot be decoded so the caller can send
 * the original blob instead of losing the recording.
 */
export async function convertVoiceToWav(blob: Blob): Promise<Blob | null> {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return null
    const context = new AudioCtx()
    let decoded: AudioBuffer
    try {
      decoded = await context.decodeAudioData(await blob.arrayBuffer())
    } finally {
      await context.close().catch(() => undefined)
    }
    const sampleRate = 16_000
    const frames = Math.max(1, Math.ceil(decoded.duration * sampleRate))
    const channel = decoded.getChannelData(0)
    const data = new ArrayBuffer(44 + frames * 2)
    const view = new DataView(data)
    const writeText = (offset: number, text: string) => {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
    }
    writeText(0, 'RIFF')
    view.setUint32(4, 36 + frames * 2, true)
    writeText(8, 'WAVE')
    writeText(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true) // PCM
    view.setUint16(22, 1, true) // mono
    view.setUint32(24, sampleRate, true)
    view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    writeText(36, 'data')
    view.setUint32(40, frames * 2, true)
    const ratio = decoded.sampleRate / sampleRate
    for (let i = 0; i < frames; i++) {
      const sourceIndex = Math.min(channel.length - 1, Math.floor(i * ratio))
      const sample = Math.max(-1, Math.min(1, channel[sourceIndex] || 0))
      view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
    }
    return new Blob([data], { type: 'audio/wav' })
  } catch {
    return null
  }
}
