import { describe, expect, it } from 'vitest'
import {
  decryptKeyExport,
  decryptStandardKeyExport,
  encryptKeyExport,
  encryptStandardKeyExport,
  parseKeyExport,
} from './keyExportCrypto'

describe('keyExportCrypto', () => {
  it('encrypts and decrypts a key export with a passphrase', async () => {
    const plaintext = JSON.stringify([{ session_id: 'abc', room_id: '!r:test' }])
    const envelope = await encryptKeyExport(plaintext, 'correct horse battery staple')
    expect(envelope.algorithm).toBe('m.matrix-client.room_keys.aes-gcm.v1')
    const parsed = parseKeyExport(JSON.stringify(envelope))
    await expect(decryptKeyExport(parsed, 'correct horse battery staple')).resolves.toBe(plaintext)
  })

  it('rejects a wrong passphrase', async () => {
    const envelope = await encryptKeyExport('secret', 'right-passphrase')
    await expect(decryptKeyExport(envelope, 'wrong-passphrase')).rejects.toThrow()
  })

  it('rejects short passphrases and invalid files', async () => {
    await expect(encryptKeyExport('x', 'short')).rejects.toThrow()
    await expect(
      decryptKeyExport({ version: 99, algorithm: 'x', kdf: {} as never, cipher: {} as never }, 'pass'),
    ).rejects.toThrow()
    expect(() => parseKeyExport('not-json')).toThrow()
  })
})

describe('Element-compatible key export', () => {
  it('round-trips the padded Matrix megolm export format', async () => {
    const plaintext = JSON.stringify([{ session_id: 'x', room_id: '!r:test' }])
    const text = await encryptStandardKeyExport(plaintext, 'element-compatible-pass')
    expect(text).toContain('-----BEGIN MEGOLM SESSION DATA-----')
    await expect(decryptStandardKeyExport(text, 'element-compatible-pass')).resolves.toBe(plaintext)
  })

  it('rejects a wrong passphrase', async () => {
    const text = await encryptStandardKeyExport('secret', 'right-passphrase')
    await expect(decryptStandardKeyExport(text, 'wrong-passphrase')).rejects.toThrow()
  })
})
