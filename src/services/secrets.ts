import { invoke } from '@tauri-apps/api/core'
import { isBrowserDev, isTauriRuntime } from './runtime'

// Thin wrapper around the Rust secrets module (src-tauri/src/secrets.rs).
// The frontend only asks for named keys from an allowlist. It never sees
// the keychain itself and never persists anything in localStorage.
//
// When the Vite dev server is opened in a normal browser for UI development,
// an in-memory map is used instead. It is not persisted and is unavailable in
// production builds.
export const SECRET_KEYS = [
  'access_token',
  'user_id',
  'device_id',
  'homeserver',
  'pickle_key',
] as const
export type SecretKey = (typeof SECRET_KEYS)[number]

const memorySecrets = new Map<SecretKey, string>()

function assertDesktop(): void {
  if (!isTauriRuntime() && !isBrowserDev()) {
    throw new Error('OS keychain is only available inside the desktop app.')
  }
}

export async function saveSecret(key: SecretKey, value: string): Promise<void> {
  assertDesktop()
  if (!isTauriRuntime()) {
    memorySecrets.set(key, value)
    return
  }
  return invoke('save_secret', { key, value })
}

export async function loadSecret(key: SecretKey): Promise<string | null> {
  assertDesktop()
  if (!isTauriRuntime()) {
    return memorySecrets.get(key) ?? null
  }
  return invoke('load_secret', { key })
}

export async function deleteSecret(key: SecretKey): Promise<void> {
  assertDesktop()
  if (!isTauriRuntime()) {
    memorySecrets.delete(key)
    return
  }
  return invoke('delete_secret', { key })
}
