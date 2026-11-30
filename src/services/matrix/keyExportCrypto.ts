// Passphrase-encrypted room-key export.
//
// matrix-js-sdk's exportRoomKeysAsJson() returns plaintext Megolm session data.
// Writing that to disk would leave every message key unprotected. This module
// wraps it in a small, self-describing envelope encrypted with AES-256-GCM and a
// PBKDF2-SHA-256 key derived from a user passphrase.

const VERSION = 1
const ALGORITHM = 'm.matrix-client.room_keys.aes-gcm.v1'
const ITERATIONS = 250_000

export interface EncryptedKeyExport {
  version: number
  algorithm: string
  kdf: {
    name: 'PBKDF2'
    hash: 'SHA-256'
    salt: string
    iterations: number
  }
  cipher: {
    name: 'AES-GCM'
    iv: string
    data: string
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptKeyExport(
  plaintext: string,
  passphrase: string,
): Promise<EncryptedKeyExport> {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('گذرواژه‌ی فایل کلید باید حداقل ۸ نویسه باشد.')
  }
  const salt = new Uint8Array(new ArrayBuffer(16))
  const iv = new Uint8Array(new ArrayBuffer(12))
  crypto.getRandomValues(salt)
  crypto.getRandomValues(iv)
  const key = await deriveKey(passphrase, salt)
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext)),
  )
  return {
    version: VERSION,
    algorithm: ALGORITHM,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', salt: toBase64(salt), iterations: ITERATIONS },
    cipher: { name: 'AES-GCM', iv: toBase64(iv), data: toBase64(ciphertext) },
  }
}

export async function decryptKeyExport(
  envelope: EncryptedKeyExport,
  passphrase: string,
): Promise<string> {
  if (!envelope || envelope.version !== VERSION || envelope.algorithm !== ALGORITHM) {
    throw new Error('این فایل، فایل کلید معتبر Matrix Desktop نیست.')
  }
  if (!passphrase) throw new Error('گذرواژه‌ی فایل کلید را وارد کنید.')
  const salt = fromBase64(envelope.kdf.salt)
  const iv = fromBase64(envelope.cipher.iv)
  const key = await deriveKey(passphrase, salt)
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      fromBase64(envelope.cipher.data),
    )
    return new TextDecoder().decode(plaintext)
  } catch {
    throw new Error('گذرواژه نادرست است یا فایل کلید آسیب دیده است.')
  }
}

export function parseKeyExport(text: string): EncryptedKeyExport {
  try {
    return JSON.parse(text) as EncryptedKeyExport
  } catch {
    throw new Error('فایل کلید قابل خواندن نیست.')
  }
}

// ---------------------------------------------------------------------------
// Element / Matrix standard key export
// ---------------------------------------------------------------------------
//
// Element Web and other Matrix clients export keys as a passphrase-encrypted
// text file:
//
//   -----BEGIN MEGOLM SESSION DATA-----
//   <base64(version | salt | iv | rounds | ciphertext | hmac)>
//   -----END MEGOLM SESSION DATA-----
//
// Decrypting it requires PBKDF2-HMAC-SHA512 (512 bits), AES-CTR-256 and
// HMAC-SHA256. Supporting this format lets users move keys between this client
// and Element Web without a custom envelope.

const STANDARD_HEADER = '-----BEGIN MEGOLM SESSION DATA-----'
const STANDARD_FOOTER = '-----END MEGOLM SESSION DATA-----'
const STANDARD_ROUNDS = 500_000
const STANDARD_VERSION = 1

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

function uint32BE(value: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(4))
  new DataView(out.buffer).setUint32(0, value, false)
  return out
}

function readUint32BE(bytes: Uint8Array): number {
  return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false)
}

async function deriveStandardKeys(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  rounds: number,
): Promise<[CryptoKey, CryptoKey]> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-512', salt, iterations: rounds },
      material,
      512,
    ),
  )
  const aesKey = await crypto.subtle.importKey('raw', bits.slice(0, 32), { name: 'AES-CTR' }, false, [
    'encrypt',
    'decrypt',
  ])
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    bits.slice(32, 64),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
  return [aesKey, hmacKey]
}

/** Encrypt a plaintext room-key JSON array in Element's key-export format. */
export async function encryptStandardKeyExport(
  plaintext: string,
  passphrase: string,
): Promise<string> {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('گذرواژه‌ی فایل کلید باید حداقل ۸ نویسه باشد.')
  }
  const salt = new Uint8Array(new ArrayBuffer(16))
  const iv = new Uint8Array(new ArrayBuffer(16))
  crypto.getRandomValues(salt)
  crypto.getRandomValues(iv)
  // The Matrix key-export format requires bit 63 of the IV to be zero for
  // compatibility with AES-CTR implementations that only use 64-bit counters.
  iv[8] &= 0x7f
  const [aesKey, hmacKey] = await deriveStandardKeys(passphrase, salt, STANDARD_ROUNDS)
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-CTR', counter: iv, length: 64 }, aesKey, new TextEncoder().encode(plaintext)),
  )
  const prefix = concatBytes([new Uint8Array([STANDARD_VERSION]), salt, iv, uint32BE(STANDARD_ROUNDS), ciphertext])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, prefix))
  const encoded = toBase64(concatBytes([prefix, mac]))
  const lines = encoded.match(/.{1,64}/g) ?? [encoded]
  return `${STANDARD_HEADER}\n${lines.join('\n')}\n${STANDARD_FOOTER}\n`
}

/** Decrypt an Element-compatible key export. Returns the plaintext JSON. */
export async function decryptStandardKeyExport(text: string, passphrase: string): Promise<string> {
  if (!passphrase) throw new Error('گذرواژه‌ی فایل کلید را وارد کنید.')
  const body = text
    .split(STANDARD_HEADER)
    .join('')
    .split(STANDARD_FOOTER)
    .join('')
    .replace(/\s+/g, '')
  if (!body) throw new Error('فایل کلید خالی است.')
  let raw: Uint8Array<ArrayBuffer>
  try {
    raw = fromBase64(body)
  } catch {
    throw new Error('فایل کلید معتبر نیست.')
  }
  if (raw.byteLength < 1 + 16 + 16 + 4 + 32) throw new Error('فایل کلید ناقص است.')
  if (raw[0] !== STANDARD_VERSION) throw new Error('نسخه‌ی فایل کلید پشتیبانی نمی‌شود.')
  const salt = raw.slice(1, 17)
  const iv = raw.slice(17, 33)
  const rounds = readUint32BE(raw.slice(33, 37))
  const ciphertext = raw.slice(37, raw.byteLength - 32)
  const mac = raw.slice(raw.byteLength - 32)
  if (rounds < 100_000) throw new Error('تعداد دورهای فایل کلید معتبر نیست.')
  const [aesKey, hmacKey] = await deriveStandardKeys(passphrase, salt, rounds)
  const valid = await crypto.subtle.verify(
    'HMAC',
    hmacKey,
    mac,
    raw.slice(0, raw.byteLength - 32),
  )
  if (!valid) throw new Error('گذرواژه نادرست است یا فایل کلید آسیب دیده است.')
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-CTR', counter: iv, length: 64 }, aesKey, ciphertext)
  return new TextDecoder().decode(plaintext)
}
