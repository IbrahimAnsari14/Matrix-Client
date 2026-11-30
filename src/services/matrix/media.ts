// Authenticated media loading and encrypted attachment decryption.
//
// Synapse can require the access token for media (MSC3916). An <img src> cannot
// send an Authorization header, and putting the token in a URL would leak it.
// Therefore media is fetched with the token kept inside this module and turned
// into a short-lived blob: URL. The token never reaches the DOM.
//
// Encrypted attachments (Matrix EncryptedFile v2) are fetched as ciphertext,
// decrypted locally with AES-CTR, verified against the embedded SHA-256, and
// only then exposed as a blob URL.

import { decryptAttachment, type AttachmentRef } from './attachmentCrypto'
import { requireClient } from './client'
import { matrixErrorMessage } from './util'

interface CachedMedia {
  url: string
  createdAt: number
}

const MAX_CACHE_ENTRIES = 240
const cache = new Map<string, CachedMedia>()
const inflight = new Map<string, Promise<string>>()

function cacheKey(mxc: string, width?: number, height?: number): string {
  return `${mxc}|${width ?? ''}x${height ?? ''}`
}

function encryptedCacheKey(file: AttachmentRef): string {
  return `${file.url}|enc|${file.encryptedFile?.hashes.sha256 ?? file.encryptedFile?.iv ?? ''}`
}

function evictIfNeeded(): void {
  if (cache.size <= MAX_CACHE_ENTRIES) return
  const oldest = [...cache.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)
  for (const [key, value] of oldest.slice(0, cache.size - MAX_CACHE_ENTRIES)) {
    URL.revokeObjectURL(value.url)
    cache.delete(key)
  }
}

async function fetchBlob(url: string, withAuth: boolean): Promise<Blob> {
  const client = requireClient()
  const token = client.getAccessToken()
  const headers: Record<string, string> = {}
  if (withAuth && token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(url, { headers })
  if (!response.ok) throw new Error(`media ${response.status}`)
  return response.blob()
}

/** Fetch full media bytes, preferring the authenticated MSC3916 endpoint. */
async function fetchMediaBlob(mxc: string, width?: number, height?: number): Promise<Blob> {
  const client = requireClient()
  // The SDK switches to the /thumbnail endpoint whenever a resize method is
  // passed. With no dimensions at all Synapse rejects that request with 400
  // ("Missing required integer query parameter width"), so only ask for a
  // thumbnail when a size is known. Otherwise download the original.
  const resized = width !== undefined || height !== undefined
  const method = resized ? 'scale' : undefined
  const authedUrl = client.mxcUrlToHttp(mxc, width, height, method, false, true, true)
  const legacyUrl = client.mxcUrlToHttp(mxc, width, height, method, false, true, false)
  if (!authedUrl) throw new Error('آدرس رسانه معتبر نیست.')
  let firstError: unknown = null
  try {
    return await fetchBlob(authedUrl, true)
  } catch (error) {
    firstError = error
  }
  if (legacyUrl) {
    // Even the legacy endpoint accepts an access token, and newer Synapse
    // deployments can require authenticated media on both endpoints.
    try {
      return await fetchBlob(legacyUrl, true)
    } catch (error) {
      firstError = error
    }
    try {
      return await fetchBlob(legacyUrl, false)
    } catch (error) {
      firstError = error
    }
  }
  throw new Error(matrixErrorMessage(firstError, 'بارگذاری رسانه ناموفق بود.'))
}

/**
 * Resolve an mxc:// URI to a local blob URL. The authenticated endpoint is
 * tried first; if the homeserver does not implement it, legacy media is used.
 */
export function resolveMediaUrl(mxc: string, width?: number, height?: number): Promise<string> {
  if (!mxc.startsWith('mxc://')) return Promise.reject(new Error('آدرس رسانه معتبر نیست.'))
  const key = cacheKey(mxc, width, height)
  const cached = cache.get(key)
  if (cached) return Promise.resolve(cached.url)
  const pending = inflight.get(key)
  if (pending) return pending

  const task = (async () => {
    const blob = await fetchMediaBlob(mxc, width, height)
    const objectUrl = URL.createObjectURL(blob)
    cache.set(key, { url: objectUrl, createdAt: Date.now() })
    evictIfNeeded()
    return objectUrl
  })()

  inflight.set(key, task)
  task.finally(() => inflight.delete(key)).catch(() => undefined)
  return task
}

/**
 * Resolve any attachment to a local blob URL: plain media, or an encrypted
 * file that is fetched as ciphertext and decrypted locally.
 */
export function resolveAttachmentUrl(file: AttachmentRef): Promise<string> {
  if (!file.url.startsWith('mxc://')) {
    return Promise.reject(new Error('آدرس رسانه معتبر نیست.'))
  }
  if (!file.encryptedFile) {
    return resolveMediaUrl(file.url, file.width, file.height)
  }

  const key = encryptedCacheKey(file)
  const cached = cache.get(key)
  if (cached) return Promise.resolve(cached.url)
  const pending = inflight.get(key)
  if (pending) return pending

  const task = (async () => {
    const ciphertext = await (await fetchMediaBlob(file.url)).arrayBuffer()
    const plaintext = await decryptAttachment(ciphertext, file.encryptedFile!)
    const blob = new Blob([plaintext], { type: file.mimetype || 'application/octet-stream' })
    const objectUrl = URL.createObjectURL(blob)
    cache.set(key, { url: objectUrl, createdAt: Date.now() })
    evictIfNeeded()
    return objectUrl
  })()

  inflight.set(key, task)
  task.finally(() => inflight.delete(key)).catch(() => undefined)
  return task
}

export async function downloadAttachment(file: AttachmentRef): Promise<void> {
  const url = await resolveAttachmentUrl(file)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = file.name || 'download'
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

export async function downloadMedia(mxc: string, filename: string): Promise<void> {
  const url = await resolveMediaUrl(mxc)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename || 'download'
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

export function clearMediaCache(): void {
  for (const value of cache.values()) URL.revokeObjectURL(value.url)
  cache.clear()
  inflight.clear()
}
