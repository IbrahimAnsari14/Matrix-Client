// Browser-side metadata helpers for outgoing attachments.

export interface ImageDimensions {
  width: number
  height: number
}

export function getImageDimensions(file: Blob): Promise<ImageDimensions | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    let done = false
    const finish = (value: ImageDimensions | null) => {
      if (done) return
      done = true
      image.src = ''
      URL.revokeObjectURL(url)
      resolve(value)
    }
    image.onload = () => finish({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => finish(null)
    setTimeout(() => finish(null), 5000)
    image.src = url
  })
}

export interface VideoMetadata {
  width: number
  height: number
  durationMs: number
}

export function getVideoMetadata(file: Blob): Promise<VideoMetadata | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    let done = false
    const finish = (value: VideoMetadata | null) => {
      if (done) return
      done = true
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
      resolve(value)
    }
    video.preload = 'metadata'
    video.onloadedmetadata = () =>
      finish({
        width: video.videoWidth,
        height: video.videoHeight,
        durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0,
      })
    video.onerror = () => finish(null)
    setTimeout(() => finish(null), 8000)
    video.src = url
  })
}
