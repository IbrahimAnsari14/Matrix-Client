// Public Matrix service API. Everything outside services/matrix imports from
// here, never from matrix-js-sdk directly.

import { clearMediaCache } from './media'
import { initCrypto } from './crypto'
import { getClient, logoutLocal, startClientSync } from './client'
import { clearSecretStorageKey } from './cryptoCallbacks'
import { initSearchIndex, resetSearchIndex } from './search'
import { startNotifications, stopNotifications } from './notifications'
import { disposeVerification } from './verification'

export * from './attachmentCrypto'
export * from './attachments'
export * from './client'
export * from './crypto'
export * from './media'
export * from './notifications'
export * from './search'
export * from './util'
export * from './verification'

let lastSearchError = ''
let bootstrapping: Promise<void> | null = null
let bootstrappedClient: ReturnType<typeof getClient> = null

/**
 * Initialise crypto, start sync and open the local search index. Search failure
 * is non-fatal: the messenger must still work without an index.
 */
export async function startSync(): Promise<void> {
  const client = getClient()
  if (!client) throw new Error('کلاینت آماده نیست. دوباره وارد شوید.')
  // A cached bootstrap belongs to one client only. Without this check, logging
  // in again without an explicit logout would reuse it and skip initCrypto.
  if (bootstrapping && bootstrappedClient === client) return bootstrapping
  bootstrappedClient = client
  bootstrapping = (async () => {
    await initCrypto()
    await startClientSync()
    try {
      await initSearchIndex()
      lastSearchError = ''
    } catch (error) {
      lastSearchError = error instanceof Error ? error.message : 'جستجوی محلی در دسترس نیست.'
    }
    // Best-effort OS notifications. Permission denial must not block the app.
    await startNotifications().catch(() => undefined)
  })()
  try {
    await bootstrapping
  } catch (error) {
    bootstrapping = null
    bootstrappedClient = null
    throw error
  }
}

export function getLastSearchError(): string {
  return lastSearchError
}

export function clearLastSearchError(): void {
  lastSearchError = ''
}

export async function logout(): Promise<void> {
  stopNotifications()
  disposeVerification()
  clearSecretStorageKey()
  clearMediaCache()
  await logoutLocal()
  // The encrypted search DB and its keychain key are removed separately from
  // the Matrix secrets; resetSearch handles both.
  await resetSearchIndex().catch(() => undefined)
  lastSearchError = ''
  bootstrapping = null
  bootstrappedClient = null
}
