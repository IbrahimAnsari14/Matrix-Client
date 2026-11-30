// Matrix encrypted attachment (EncryptedFile v2) helpers.
//
// Spec: client-server API §"Sending encrypted attachments".
// The media repository only receives ciphertext. The AES key/IV and the
// SHA-256 of the ciphertext travel inside the (end-to-end encrypted) event
// content, so the homeserver cannot read the file or its metadata.
//
// This module is deliberately free of Tauri / matrix-js-sdk imports so the
// round-trip can be unit-tested in Node.

export interface EncryptedFileKey {
  kty: 'oct'
  key_ops: string[]
  alg: 'A256CTR'
  k: string
  ext: boolean
}

export interface EncryptedFile {
  url: string
  key: EncryptedFileKey
  iv: string
  hashes: { sha256: string }
  v: 'v2'
}

export interface AttachmentRef {
  url: string
  name?: string
  mimetype?: string
  size?: number
  width?: number
  height?: number
  duration?: number
  voice?: boolean
  encryptedFile?: EncryptedFile | null
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** JWK `k` values are base64url without padding. */
export function toUnpaddedBase64(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/=+$/g, '')
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  return fromBase64(value.replace(/-/g, '+').replace(/_/g, '/'))
}

export function isEncryptedFile(value: unknown): value is EncryptedFile {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<EncryptedFile>
  return (
    typeof candidate.url === 'string' &&
    candidate.url.startsWith('mxc://') &&
    typeof candidate.iv === 'string' &&
    !!candidate.key &&
    typeof candidate.key.k === 'string' &&
    candidate.v === 'v2'
  )
}

export interface EncryptionResult {
  ciphertext: Uint8Array<ArrayBuffer>
  /** The `file` object to place in the event content (url is filled later). */
  file: Omit<EncryptedFile, 'url'>
}

/**
 * Encrypt attachment bytes with AES-256-CTR and produce the Matrix
 * `EncryptedFile` metadata. The caller uploads `ciphertext` and adds the
 * returned mxc URI as `file.url`.
 */
export async function encryptAttachment(data: ArrayBuffer): Promise<EncryptionResult> {
  const keyBytes = new Uint8Array(new ArrayBuffer(32))
  const iv = new Uint8Array(new ArrayBuffer(16))
  crypto.getRandomValues(keyBytes)
  crypto.getRandomValues(iv)

  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-CTR' },
    false,
    ['encrypt'],
  )
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-CTR', counter: iv, length: 64 }, key, data),
  )
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', ciphertext))

  return {
    ciphertext,
    file: {
      key: {
        kty: 'oct',
        key_ops: ['encrypt', 'decrypt'],
        alg: 'A256CTR',
        k: toBase64Url(keyBytes),
        ext: true,
      },
      // Matrix requires unpadded base64 for the IV and the ciphertext hash.
      iv: toUnpaddedBase64(iv),
      hashes: { sha256: toUnpaddedBase64(hash) },
      v: 'v2',
    },
  }
}

/** Decrypt and verify attachment bytes. Throws on hash mismatch. */
export async function decryptAttachment(
  ciphertext: ArrayBuffer,
  file: EncryptedFile,
): Promise<ArrayBuffer> {
  const keyBytes = fromBase64Url(file.key.k)
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-CTR' },
    false,
    ['decrypt'],
  )
  const iv = fromBase64(file.iv)
  if (iv.byteLength !== 16) throw new Error('invalid attachment IV')

  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-CTR', counter: iv, length: 64 },
    key,
    ciphertext,
  )

  if (file.hashes?.sha256) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', ciphertext))
    const expected = fromBase64(file.hashes.sha256)
    if (
      expected.byteLength !== digest.byteLength ||
      expected.some((byte, index) => byte !== digest[index])
    ) {
      throw new Error('attachment hash mismatch')
    }
  }
  return plaintext
}
