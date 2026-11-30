import { rememberOwnEvent, requireClient, roomEncryptionState } from './client'
import { encryptAttachment, type EncryptedFile } from './attachmentCrypto'
import { matrixErrorMessage } from './util'

export interface UploadedAttachment {
  /** Present for unencrypted rooms. */
  url?: string
  /** Present for encrypted rooms. */
  file?: EncryptedFile
}

/**
 * Upload bytes. In encrypted rooms the file is encrypted client-side and the
 * `file` object (key/iv/hash) must be placed in the event content instead of
 * a plain `url`. In unencrypted rooms a normal content URI is returned.
 */
export async function uploadAttachment(
  roomId: string,
  blob: Blob,
  filename: string,
  mimetype: string,
): Promise<UploadedAttachment> {
  const client = requireClient()
  try {
    // Never assume a not-yet-loaded room is unencrypted: that would upload a
    // plaintext voice message into an encrypted room.
    const encrypted = await roomEncryptionState(roomId)
    if (encrypted) {
      const { ciphertext, file } = await encryptAttachment(await blob.arrayBuffer())
      const response = await client.uploadContent(
        new Blob([ciphertext], { type: 'application/octet-stream' }),
        {
          name: 'encrypted',
          type: 'application/octet-stream',
          includeFilename: false,
        },
      )
      return { file: { ...file, url: response.content_uri } }
    }

    const response = await client.uploadContent(blob, {
      name: filename,
      type: mimetype,
      includeFilename: true,
    })
    return { url: response.content_uri }
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'بارگذاری فایل ناموفق بود.'))
  }
}


export interface AttachmentOptions {
  width?: number
  height?: number
  durationMs?: number
}

/**
 * Send a normal (non-voice) attachment as the appropriate `m.room.message`
 * type. Images get dimensions, audio gets a duration, and everything else is
 * an `m.file`. Encrypted rooms use the same encrypted upload path as voice.
 */
export async function sendAttachmentMessage(
  roomId: string,
  blob: Blob,
  filename: string,
  mimetype: string,
  options: AttachmentOptions = {},
): Promise<string> {
  const client = requireClient()
  const safeMimetype = mimetype || 'application/octet-stream'
  if (blob.size > 100 * 1024 * 1024) {
    throw new Error('حجم فایل نباید بیشتر از ۱۰۰ مگابایت باشد.')
  }
  const normalizedMime = safeMimetype.split(';')[0].trim().toLowerCase()
  const msgtype = normalizedMime.startsWith('image/')
    ? 'm.image'
    : normalizedMime.startsWith('video/')
      ? 'm.video'
      : normalizedMime.startsWith('audio/')
        ? 'm.audio'
        : 'm.file'
  const safeName = filename.trim() || 'attachment'
  const uploaded = await uploadAttachment(roomId, blob, safeName, safeMimetype)

  const info: Record<string, unknown> = {
    mimetype: safeMimetype,
    size: blob.size,
  }
  if (options.width && options.height) {
    info.w = Math.round(options.width)
    info.h = Math.round(options.height)
  }
  if (options.durationMs !== undefined && (msgtype === 'm.audio' || msgtype === 'm.video')) {
    info.duration = Math.max(0, Math.round(options.durationMs))
  }

  const content: Record<string, unknown> = {
    msgtype,
    body: safeName,
    info,
    ...(uploaded.file ? { file: uploaded.file } : { url: uploaded.url }),
  }

  try {
    const response = await client.sendEvent(roomId, 'm.room.message' as never, content as never)
    rememberOwnEvent(response.event_id)
    return response.event_id
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'ارسال فایل ناموفق بود.'))
  }
}

export interface VoiceUploadOptions {
  durationMs: number
  mimetype: string
}

function extensionForMime(mimetype: string): string {
  const base = mimetype.split(';')[0].trim().toLowerCase()
  if (base.includes('ogg')) return 'ogg'
  if (base.includes('webm')) return 'webm'
  if (base.includes('mp4') || base.includes('m4a')) return 'm4a'
  if (base.includes('mpeg')) return 'mp3'
  if (base.includes('wav')) return 'wav'
  return 'ogg'
}

/**
 * Send an `m.audio` voice message. Includes the MSC3245 voice flag and the
 * MSC1767 audio duration for interoperability with Element and other clients.
 */
export async function sendVoiceMessage(
  roomId: string,
  blob: Blob,
  options: VoiceUploadOptions,
): Promise<string> {
  const client = requireClient()
  const mimetype = options.mimetype || 'audio/ogg'
  const filename = `voice-message.${extensionForMime(mimetype)}`
  const uploaded = await uploadAttachment(roomId, blob, filename, mimetype)

  const content: Record<string, unknown> = {
    msgtype: 'm.audio',
    body: filename,
    info: {
      mimetype,
      size: blob.size,
      duration: Math.max(0, Math.round(options.durationMs)),
    },
    // MSC3245 voice message marker; harmless for clients that ignore it.
    'org.matrix.msc3245.voice': {},
    // MSC1767 audio representation, used by newer clients.
    'org.matrix.msc1767.audio': { duration: Math.max(0, Math.round(options.durationMs)) },
    ...(uploaded.file ? { file: uploaded.file } : { url: uploaded.url }),
  }

  try {
    const response = await client.sendEvent(roomId, 'm.room.message' as never, content as never)
    rememberOwnEvent(response.event_id)
    return response.event_id
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'ارسال پیام صوتی ناموفق بود.'))
  }
}
