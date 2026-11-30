import { describe, expect, it } from 'vitest'
import {
  decryptAttachment,
  encryptAttachment,
  fromBase64,
  fromBase64Url,
  isEncryptedFile,
  toBase64,
  toBase64Url,
} from './attachmentCrypto'

describe('attachmentCrypto', () => {
  it('round-trips attachment bytes with AES-CTR', async () => {
    const source = new Uint8Array(4096)
    for (let i = 0; i < source.length; i++) source[i] = (i * 37) % 256

    const { ciphertext, file } = await encryptAttachment(source.buffer)
    expect(ciphertext).toHaveLength(source.length)
    expect(isEncryptedFile({ ...file, url: 'mxc://example.org/abc' })).toBe(true)
    // Matrix requires unpadded base64 for the IV and the ciphertext hash.
    expect(file.iv).not.toContain('=')
    expect(file.hashes.sha256).not.toContain('=')

    const decrypted = await decryptAttachment(ciphertext.buffer, {
      ...file,
      url: 'mxc://example.org/abc',
    })
    expect(new Uint8Array(decrypted)).toEqual(source)
  })

  it('rejects tampered ciphertext via the sha256 hash', async () => {
    const source = new Uint8Array([1, 2, 3, 4, 5]).buffer
    const { ciphertext, file } = await encryptAttachment(source)
    ciphertext[0] ^= 0xff
    await expect(
      decryptAttachment(ciphertext.buffer, { ...file, url: 'mxc://example.org/abc' }),
    ).rejects.toThrow()
  })

  it('encodes and decodes base64/base64url', () => {
    const bytes = new Uint8Array([0, 1, 250, 255, 128, 64])
    expect(fromBase64(toBase64(bytes))).toEqual(bytes)
    expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes)
    expect(toBase64Url(bytes)).not.toContain('=')
  })

  it('validates encrypted file metadata', () => {
    expect(isEncryptedFile(null)).toBe(false)
    expect(isEncryptedFile({ url: 'https://example.org', v: 'v2' })).toBe(false)
    expect(
      isEncryptedFile({
        url: 'mxc://example.org/abc',
        iv: 'AAAAAAAAAAAAAAAAAAAAAA',
        key: { kty: 'oct', k: 'abc', key_ops: ['decrypt'], alg: 'A256CTR', ext: true },
        hashes: { sha256: 'x' },
        v: 'v2',
      }),
    ).toBe(true)
  })
})
