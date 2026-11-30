// Secret Storage (4S) key handling shared by the MatrixClient construction and
// the recovery/security module.
//
// The recovery key is decoded in memory and kept only for the current app
// session. It is never written to localStorage, IndexedDB, a log, or the
// keychain. `null` means locked.

import type { CryptoCallbacks } from 'matrix-js-sdk/lib/crypto-api'

let pendingKey: Uint8Array<ArrayBuffer> | null = null
let pendingKeyId: string | null = null

function copyKey(key: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(key.byteLength))
  copy.set(key)
  return copy
}

export function setSecretStorageKey(key: Uint8Array, keyId?: string | null): void {
  pendingKey = copyKey(key)
  pendingKeyId = keyId ?? null
}

export function clearSecretStorageKey(): void {
  if (pendingKey) pendingKey.fill(0)
  pendingKey = null
  pendingKeyId = null
}

export function hasSecretStorageKey(): boolean {
  return pendingKey !== null
}

export function getSecretStorageKeyId(): string | null {
  return pendingKeyId
}

/**
 * The SDK calls this whenever it needs to decrypt (or encrypt) a secret in 4S.
 * It passes every key id that can decrypt the secret; we answer with the key
 * the user unlocked, choosing the default key when it is among them.
 */
export const cryptoCallbacks: CryptoCallbacks = {
  getSecretStorageKey: async ({ keys }) => {
    if (!pendingKey) return null
    const available = Object.keys(keys)
    if (available.length === 0) return null
    // Prefer the default key the user unlocked. If it is not one of the keys
    // that can decrypt this secret, only use a sole alternative; never hand the
    // SDK a key id that does not match the key bytes.
    let keyId: string | null = null
    if (pendingKeyId && available.includes(pendingKeyId)) keyId = pendingKeyId
    else if (available.length === 1) keyId = available[0]
    if (!keyId) return null
    return [keyId, copyKey(pendingKey)]
  },

  // Called by bootstrapSecretStorage when a new key is created. Caching here
  // fixes the old bug where the key was only available during the setup call:
  // the following key-backup and secret-storage operations could not decrypt.
  cacheSecretStorageKey: (keyId, _keyInfo, key) => {
    setSecretStorageKey(key, keyId)
  },
}
