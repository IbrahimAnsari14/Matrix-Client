// End-to-end encryption, secret storage (4S), cross-signing and key backup.
//
// The old implementation had several recovery-key bugs:
//  - the recovery key was only held during setup and then discarded, so the
//    key backup and later 4S operations could not decrypt anything;
//  - restoring a recovery key never imported the cross-signing private keys,
//    so the device stayed unverified;
//  - setup could silently replace an existing cross-signing identity;
//  - logout left the `homeserver` secret behind and did not reset verification.
// Those are fixed here. Key material never leaves this module and is never logged.

import type { MatrixClient } from 'matrix-js-sdk'
import {
  AllDevicesIsolationMode,
  CrossSigningKey,
  ImportRoomKeyStage,
  type CryptoApi,
  type CrossSigningStatus,
  type ImportRoomKeyProgressData,
  type KeyBackupInfo,
  type SecretStorageStatus,
} from 'matrix-js-sdk/lib/crypto-api'
import {
  decodeRecoveryKey,
  encodeRecoveryKey,
} from 'matrix-js-sdk/lib/crypto-api/recovery-key'
import { deleteSecret, loadSecret, saveSecret } from '../secrets'
import { requireClient } from './client'
import {
  clearSecretStorageKey,
  getSecretStorageKeyId,
  hasSecretStorageKey,
  setSecretStorageKey,
} from './cryptoCallbacks'
import {
  decryptKeyExport,
  decryptStandardKeyExport,
  encryptStandardKeyExport,
  parseKeyExport,
} from './keyExportCrypto'
import { matrixErrorMessage } from './util'
import { attachVerificationListener, resetVerification } from './verification'

export type RecoveryMode = 'setup' | 'restore' | 'unlocked' | 'backup-only' | 'verify-first'
export type RecoveryReason =
  | 'ready'
  | 'exists'
  | 'unlock-required'
  | 'backup-exists'
  | 'verify-device-first'
  | 'no-crypto'

export interface CrossSigningInfo {
  ready: boolean
  publicKeysOnDevice: boolean
  privateKeysInSecretStorage: boolean
  cached: { masterKey: boolean; selfSigningKey: boolean; userSigningKey: boolean }
  masterKeyId: string | null
  selfSigningKeyId: string | null
  userSigningKeyId: string | null
  serverHasKeys: boolean
}

export interface KeyBackupStatus {
  exists: boolean
  version: string | null
  count: number
  activeVersion: string | null
  trusted: boolean
  matchesKey: boolean
  backupKeyOnDevice: boolean
}

export interface DeviceTrust {
  verified: boolean
  signedByOwner: boolean
  crossSigningVerified: boolean
  localVerified: boolean
}

export interface SecurityStatus {
  cryptoVersion: string
  userId: string
  deviceId: string
  secretStorage: {
    defaultKeyId: string | null
    ready: boolean
    unlocked: boolean
    validity: Record<string, boolean>
  }
  crossSigning: CrossSigningInfo
  keyBackup: KeyBackupStatus
  device: DeviceTrust
  recovery: {
    mode: RecoveryMode
    reason: RecoveryReason
    canSetup: boolean
    canRestore: boolean
    canEnableBackup: boolean
  }
}

export interface OwnDeviceKeys {
  ed25519: string
  curve25519: string
}

export interface DeviceInfo {
  deviceId: string
  displayName: string
  verified: boolean
  signedByOwner: boolean
  current: boolean
  dehydrated: boolean
  ed25519: string | null
  curve25519: string | null
  algorithms: string[]
}

export interface SetupRecoveryResult {
  recoveryKey: string
  keyId: string | null
  backupVersion: string | null
  secretStorageReady: boolean
  partial: boolean
  warnings: string[]
}

export type RestoreStage =
  | 'verify'
  | 'cross-signing'
  | 'backup-key'
  | 'backup-fetch'
  | 'backup'
  | 'done'

export interface RestoreProgress {
  stage: RestoreStage
  imported?: number
  total?: number
  failures?: number
}

export interface RestoreResult {
  crossSigningImported: boolean
  backupKeyLoaded: boolean
  backupRestored: boolean
  imported: number
  total: number
  warnings: string[]
}

// ---------------------------------------------------------------------------
// Crypto initialisation
// ---------------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Key that encrypts the local IndexedDB crypto store; keychain only. */
async function getOrCreateStorageKey(): Promise<{
  key: Uint8Array<ArrayBuffer>
  created: boolean
}> {
  const saved = await loadSecret('pickle_key')
  if (saved) {
    try {
      const bytes = base64ToBytes(saved)
      if (bytes.length === 32) return { key: bytes, created: false }
    } catch {
      // Corrupt keychain entry: create a fresh key and a fresh crypto store.
    }
  }
  const key = new Uint8Array(new ArrayBuffer(32))
  crypto.getRandomValues(key)
  await saveSecret('pickle_key', bytesToBase64(key))
  return { key, created: true }
}

/**
 * Initialise the Rust crypto stack once per client. Must run before sync starts.
 */
export async function initCrypto(): Promise<void> {
  const client = requireClient()
  if (client.getCrypto()) return

  const { key: storageKey, created } = await getOrCreateStorageKey()
  if (created) {
    // A new key cannot open an old crypto store. The old store (if any) is
    // unreadable anyway, so remove it instead of leaving the user stuck.
    await client.clearStores().catch(() => undefined)
  }
  try {
    await client.initRustCrypto({
      useIndexedDB: true,
      // One database per device. A new login never reuses an unreadable store.
      cryptoDatabasePrefix: `matrix-client-${client.getDeviceId() ?? 'device'}`,
      storageKey,
    })
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'راه‌اندازی رمزنگاری ناموفق بود.'))
  }

  const crypto = requireCrypto()
  // Trust cross-signed devices (the normal Element behaviour).
  crypto.setTrustCrossSignedDevices(true)
  // AllDevicesIsolationMode(false) is compatible with other clients and lets
  // the user see shield warnings instead of silently failing to send.
  crypto.setDeviceIsolationMode(new AllDevicesIsolationMode(false))

  attachVerificationListener(client)

  // Enable key backup if the backup key is already on this device. Best effort:
  // a missing backup must not block login.
  try {
    await crypto.checkKeyBackupAndEnable()
  } catch {
    // Ignored; the security page shows the exact state.
  }
}

export function requireCrypto(): CryptoApi {
  const crypto = requireClient().getCrypto()
  if (!crypto) throw new Error('رمزنگاری آماده نیست. دوباره وارد شوید.')
  return crypto
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn()
  } catch {
    return fallback
  }
}

export async function getSecurityStatus(): Promise<SecurityStatus> {
  const client = requireClient()
  const crypto = requireCrypto()
  const userId = client.getUserId() ?? ''
  const deviceId = client.getDeviceId() ?? ''

  const [secretStatus, crossStatus, secretReady, crossReady, backupInfo, activeVersion, backupKey, deviceStatus, serverHasKeys] =
    await Promise.all([
      safe<SecretStorageStatus | null>(() => crypto.getSecretStorageStatus(), null),
      safe<CrossSigningStatus>(
        () => crypto.getCrossSigningStatus(),
        {
          publicKeysOnDevice: false,
          privateKeysInSecretStorage: false,
          privateKeysCachedLocally: { masterKey: false, selfSigningKey: false, userSigningKey: false },
        },
      ),
      safe(() => crypto.isSecretStorageReady(), false),
      safe(() => crypto.isCrossSigningReady(), false),
      safe<KeyBackupInfo | null>(() => crypto.getKeyBackupInfo(), null),
      safe<string | null>(() => crypto.getActiveSessionBackupVersion(), null),
      safe<Uint8Array | null>(() => crypto.getSessionBackupPrivateKey(), null),
      safe(() => crypto.getDeviceVerificationStatus(userId, deviceId), null),
      safe(() => crypto.userHasCrossSigningKeys(userId, true), false),
    ])

  let backupTrusted = false
  let backupMatches = false
  if (backupInfo) {
    const trust = await safe(() => crypto.isKeyBackupTrusted(backupInfo), null)
    backupTrusted = trust?.trusted ?? false
    backupMatches = trust?.matchesDecryptionKey ?? false
  }

  const [masterKeyId, selfSigningKeyId, userSigningKeyId] = await Promise.all([
    safe(() => crypto.getCrossSigningKeyId(CrossSigningKey.Master), null),
    safe(() => crypto.getCrossSigningKeyId(CrossSigningKey.SelfSigning), null),
    safe(() => crypto.getCrossSigningKeyId(CrossSigningKey.UserSigning), null),
  ])

  const defaultKeyId = secretStatus?.defaultKeyId ?? null
  const unlocked =
    hasSecretStorageKey() && !!defaultKeyId && getSecretStorageKeyId() === defaultKeyId
  const cached = crossStatus.privateKeysCachedLocally
  const cachedAll = cached.masterKey && cached.selfSigningKey && cached.userSigningKey
  const backupExists = backupInfo !== null
  const backupKeyOnDevice = backupKey !== null
  const hasAnyCrossSigning = serverHasKeys || crossStatus.publicKeysOnDevice

  let mode: RecoveryMode
  let reason: RecoveryReason
  if (defaultKeyId) {
    mode = unlocked ? 'unlocked' : 'restore'
    reason = unlocked ? 'ready' : 'unlock-required'
  } else if (backupExists) {
    // A cached backup key can be moved into new 4S storage safely, but without
    // it we cannot recover anything (and must not create a new identity blindly).
    if (!backupKeyOnDevice) {
      mode = 'restore'
      reason = 'backup-exists'
    } else if (cachedAll || !hasAnyCrossSigning) {
      mode = 'setup'
      reason = 'ready'
    } else {
      mode = 'backup-only'
      reason = 'verify-device-first'
    }
  } else if (hasAnyCrossSigning) {
    // If the private keys are now local (for example after SAS verification
    // gossiped them), creating 4S is safe. Otherwise the user must verify first.
    mode = cachedAll ? 'setup' : 'verify-first'
    reason = cachedAll ? 'ready' : 'verify-device-first'
  } else {
    mode = 'setup'
    reason = 'ready'
  }

  return {
    cryptoVersion: crypto.getVersion(),
    userId,
    deviceId,
    secretStorage: {
      defaultKeyId,
      ready: secretReady,
      unlocked,
      validity: secretStatus?.secretStorageKeyValidityMap ?? {},
    },
    crossSigning: {
      ready: crossReady,
      publicKeysOnDevice: crossStatus.publicKeysOnDevice,
      privateKeysInSecretStorage: crossStatus.privateKeysInSecretStorage,
      cached,
      masterKeyId,
      selfSigningKeyId,
      userSigningKeyId,
      serverHasKeys,
    },
    keyBackup: {
      exists: backupExists,
      version: backupInfo?.version ?? null,
      count: backupInfo?.count ?? 0,
      activeVersion,
      trusted: backupTrusted,
      matchesKey: backupMatches,
      backupKeyOnDevice,
    },
    device: {
      verified: deviceStatus?.isVerified() ?? false,
      signedByOwner: deviceStatus?.signedByOwner ?? false,
      crossSigningVerified: deviceStatus?.crossSigningVerified ?? false,
      localVerified: deviceStatus?.localVerified ?? false,
    },
    recovery: {
      mode,
      reason,
      canSetup:
        !defaultKeyId &&
        (!backupExists || backupKeyOnDevice) &&
        (!hasAnyCrossSigning || cachedAll),
      canRestore: defaultKeyId !== null,
      canEnableBackup: defaultKeyId !== null && !backupExists && unlocked,
    },
  }
}

export async function getOwnDeviceKeys(): Promise<OwnDeviceKeys> {
  const keys = await requireCrypto().getOwnDeviceKeys()
  return { ed25519: keys.ed25519, curve25519: keys.curve25519 }
}

// ---------------------------------------------------------------------------
// Recovery key setup
// ---------------------------------------------------------------------------

type MakeRequest = (auth: Record<string, unknown>) => Promise<unknown>

/** User-interactive auth callback for uploading cross-signing keys. */
function passwordAuth(password: string): (makeRequest: MakeRequest) => Promise<unknown> {
  const client = requireClient()
  const userId = client.getUserId() ?? ''
  return async (makeRequest: MakeRequest) =>
    makeRequest({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: userId },
      password,
    })
}

/**
 * Create secret storage + cross-signing + key backup for an account that has
 * none. Returns the recovery key exactly once. The caller must show it and ask
 * the user to store it.
 *
 * Safety rules (the old code was missing these):
 *  - refuses if the account already has secret storage (use restore instead);
 *  - refuses if a key backup exists but its key is not on this device;
 *  - refuses if the account has cross-signing keys that are not available
 *    locally (bootstrapping would silently rotate the account identity).
 */
export async function setupRecovery(password: string): Promise<SetupRecoveryResult> {
  if (!password) throw new Error('گذرواژه‌ی حساب را وارد کنید.')
  const client = requireClient()
  const crypto = requireCrypto()
  const status = await getSecurityStatus()

  if (status.secretStorage.defaultKeyId) {
    throw new Error('این حساب از قبل کلید بازیابی دارد. با «بازیابی با کلید» وارد شوید.')
  }
  if (status.keyBackup.exists && !status.keyBackup.backupKeyOnDevice) {
    throw new Error('نسخه‌ی پشتیبان روی سرور وجود دارد. ابتدا کلید بازیابی آن را وارد کنید.')
  }
  const cached = status.crossSigning.cached
  // Do not rely solely on the cached status: if this query fails we must not
  // risk replacing an existing cross-signing identity.
  const serverHasKeys = await crypto
    .userHasCrossSigningKeys(client.getUserId() ?? '', true)
    .catch(() => {
      throw new Error('بررسی هویت امضای متقابل روی سرور ناموفق بود. برای جلوگیری از جایگزینی هویت، عملیات متوقف شد.')
    })
  if (
    (serverHasKeys || status.crossSigning.publicKeysOnDevice) &&
    !(cached.masterKey && cached.selfSigningKey && cached.userSigningKey)
  ) {
    throw new Error(
      'این حساب از قبل هویت امضای متقابل دارد. ابتدا این دستگاه را با ایموجی تأیید کنید تا کلیدها از دستگاه دیگر منتقل شوند.',
    )
  }

  const key = await crypto.createRecoveryKeyFromPassphrase()
  setSecretStorageKey(key.privateKey)

  const warnings: string[] = []
  let partial = false
  let keyId: string | null = null
  let backupVersion: string | null = null
  let secretStorageReady = false

  try {
    // After a destructive reset the account already has cross-signing keys and
    // the private halves are cached locally. Calling bootstrapCrossSigning again
    // makes the SDK read the emptied secret-storage entries ({}), which throws
    // "Content is not encrypted!". There is nothing to bootstrap in that case:
    // only the new secret storage needs to be created below.
    const currentCross = await crypto.getCrossSigningStatus()
    const cachedLocally = currentCross.privateKeysCachedLocally
    const hasLocalCrossKeys =
      cachedLocally.masterKey && cachedLocally.selfSigningKey && cachedLocally.userSigningKey
    if (hasLocalCrossKeys) {
      const deviceId = client.getDeviceId()
      if (deviceId) await crypto.crossSignDevice(deviceId)
    } else {
      await crypto.bootstrapCrossSigning({
        authUploadDeviceSigningKeys: passwordAuth(password) as never,
      })
    }
    const backupInfo = await safe<KeyBackupInfo | null>(() => crypto.getKeyBackupInfo(), null)
    await crypto.bootstrapSecretStorage({
      createSecretStorageKey: async () => key,
      setupNewSecretStorage: true,
      setupNewKeyBackup: backupInfo === null,
    })
    keyId = await client.secretStorage.getDefaultKeyId()
    if (keyId) setSecretStorageKey(key.privateKey, keyId)
    await safe(() => crypto.checkKeyBackupAndEnable(), null)
    backupVersion = await safe<string | null>(() => crypto.getActiveSessionBackupVersion(), null)
    secretStorageReady = await safe(() => crypto.isSecretStorageReady(), false)
    if (!backupVersion) warnings.push('نسخه‌ی پشتیبان فعال نشد؛ کلیدهای روم به سرور پشتیبان نمی‌شوند.')
    if (!secretStorageReady) warnings.push('فضای ذخیره‌ی مخفی کامل نیست؛ ممکن است برخی کلیدها ذخیره نشده باشند.')
  } catch (error) {
    keyId = await safe<string | null>(() => client.secretStorage.getDefaultKeyId(), null)
    if (!keyId) {
      clearSecretStorageKey()
      throw new Error(matrixErrorMessage(error, 'ساخت کلید بازیابی ناموفق بود.'))
    }
    // The 4S key was created but a later step failed. The key is already the
    // account's default, so it MUST be shown to the user, otherwise the account
    // would be left with an unrecoverable secret storage.
    partial = true
    setSecretStorageKey(key.privateKey, keyId)
    warnings.push(matrixErrorMessage(error, 'راه‌اندازی کامل نشد؛ کلید ساخته شد اما برخی مراحل ناموفق بود.'))
    secretStorageReady = await safe(() => crypto.isSecretStorageReady(), false)
    backupVersion = await safe<string | null>(() => crypto.getActiveSessionBackupVersion(), null)
  }

  const encoded = key.encodedPrivateKey ?? encodeRecoveryKey(key.privateKey) ?? ''
  return {
    recoveryKey: encoded,
    keyId,
    backupVersion,
    secretStorageReady,
    partial,
    warnings,
  }
}

// ---------------------------------------------------------------------------
// Recover / unlock
// ---------------------------------------------------------------------------

async function secretIsStored(client: MatrixClient, name: string): Promise<boolean> {
  const stored = await client.secretStorage.isStored(name as never).catch(() => null)
  return !!stored && Object.keys(stored).length > 0
}

/**
 * Decrypt one known secret to prove the recovery key belongs to this account.
 * This catches the common "wrong key / different account" error before we start
 * a long backup restore.
 */
async function verifySecretStorageKey(client: MatrixClient): Promise<void> {
  const candidates = ['m.cross_signing.master', 'm.megolm_backup.v1', 'm.cross_signing.self_signing']
  for (const name of candidates) {
    if (await secretIsStored(client, name)) {
      await client.secretStorage.get(name as never)
      return
    }
  }
  // No cross-signing/backup secret to test against. The key is syntactically
  // valid; later operations will report a mismatch if it is wrong.
}

function decodeOrThrow(encoded: string): Uint8Array<ArrayBuffer> {
  const trimmed = encoded.trim()
  if (!trimmed) throw new Error('کلید بازیابی را وارد کنید.')
  try {
    return decodeRecoveryKey(trimmed)
  } catch {
    throw new Error('کلید بازیابی معتبر نیست. کلید کامل (با فاصله‌ها) را وارد کنید.')
  }
}

/**
 * Unlock secret storage with an existing recovery key, import cross-signing
 * keys, load the key-backup key and restore the backup.
 */
export async function restoreWithRecoveryKey(
  encoded: string,
  onProgress: (progress: RestoreProgress) => void = () => undefined,
): Promise<RestoreResult> {
  const client = requireClient()
  const crypto = requireCrypto()
  onProgress({ stage: 'verify' })

  const decoded = decodeOrThrow(encoded)
  const keyId = await client.secretStorage.getDefaultKeyId()
  if (!keyId) {
    throw new Error('این حساب فضای ذخیره‌ی مخفی (کلید بازیابی) ندارد. از گزینه‌ی ساخت کلید استفاده کنید.')
  }
  setSecretStorageKey(decoded, keyId)

  try {
    await verifySecretStorageKey(client)
  } catch {
    clearSecretStorageKey()
    throw new Error('کلید بازیابی با این حساب مطابقت ندارد یا فضای ذخیره‌ی مخفی آسیب دیده است.')
  }

  const warnings: string[] = []
  let crossSigningImported = false
  let backupKeyLoaded = false
  let backupRestored = false
  let imported = 0
  let total = 0

  const hasCrossSigningSecrets =
    (await secretIsStored(client, 'm.cross_signing.master')) &&
    (await secretIsStored(client, 'm.cross_signing.self_signing')) &&
    (await secretIsStored(client, 'm.cross_signing.user_signing'))

  if (hasCrossSigningSecrets) {
    onProgress({ stage: 'cross-signing' })
    try {
      // No auth callback: private keys come from 4S, not from the password.
      await crypto.bootstrapCrossSigning({})
      crossSigningImported = true
      // Importing the private keys does not sign this device. Without this step
      // the device is only locally trusted and other users still see it as
      // unverified, even though the account identity is available.
      const crossStatus = await crypto.getCrossSigningStatus()
      const deviceId = client.getDeviceId()
      if (crossStatus.privateKeysCachedLocally.selfSigningKey && deviceId) {
        await crypto.crossSignDevice(deviceId)
      }
    } catch (error) {
      warnings.push(matrixErrorMessage(error, 'ورود کلیدهای امضای متقابل ناموفق بود.'))
    }
  } else {
    warnings.push(
      'کلید بازیابی حاوی کلیدهای امضای متقابل نیست. برای تأیید این دستگاه از تأیید با ایموجی استفاده کنید.',
    )
  }

  onProgress({ stage: 'backup-key' })
  try {
    await crypto.loadSessionBackupPrivateKeyFromSecretStorage()
    backupKeyLoaded = true
    await safe(() => crypto.checkKeyBackupAndEnable(), null)
  } catch (error) {
    warnings.push(
      'کلید پشتیبان در فضای ذخیره‌ی مخفی پیدا نشد یا معتبر نبود؛ بازیابی پیام‌های قدیمی ممکن نیست. ' +
        matrixErrorMessage(error, ''),
    )
  }

  if (backupKeyLoaded) {
    onProgress({ stage: 'backup-fetch' })
    try {
      const result = await crypto.restoreKeyBackup({
        progressCallback: (progress: ImportRoomKeyProgressData) => {
          if (progress.stage === ImportRoomKeyStage.Fetch) {
            onProgress({ stage: 'backup-fetch' })
          } else {
            onProgress({
              stage: 'backup',
              imported: progress.successes,
              total: progress.total,
              failures: progress.failures,
            })
          }
        },
      })
      imported = result.imported
      total = result.total
      backupRestored = true
    } catch (error) {
      warnings.push(matrixErrorMessage(error, 'بازیابی پشتیبان پیام‌ها ناموفق بود.'))
    }
  }

  onProgress({ stage: 'done' })
  return {
    crossSigningImported,
    backupKeyLoaded,
    backupRestored,
    imported,
    total,
    warnings,
  }
}

/** Unlock 4S without restoring the backup (for enabling backup/export). */
export async function unlockSecretStorage(encoded: string): Promise<{ keyId: string }> {
  const client = requireClient()
  const decoded = decodeOrThrow(encoded)
  const keyId = await client.secretStorage.getDefaultKeyId()
  if (!keyId) throw new Error('این حساب کلید بازیابی ندارد.')
  setSecretStorageKey(decoded, keyId)
  try {
    await verifySecretStorageKey(client)
  } catch {
    clearSecretStorageKey()
    throw new Error('کلید بازیابی با این حساب مطابقت ندارد.')
  }
  return { keyId }
}

export function lockSecretStorage(): void {
  clearSecretStorageKey()
}

export async function enableKeyBackup(): Promise<string> {
  const crypto = requireCrypto()
  const status = await getSecurityStatus()
  if (status.keyBackup.exists) throw new Error('این حساب از قبل پشتیبان دارد.')
  if (!status.secretStorage.unlocked) throw new Error('ابتدا با کلید بازیابی، فضای ذخیره‌ی مخفی را باز کنید.')
  await crypto.resetKeyBackup()
  await crypto.checkKeyBackupAndEnable()
  const version = await crypto.getActiveSessionBackupVersion()
  if (!version) throw new Error('فعال‌سازی پشتیبان ناموفق بود.')
  return version
}

/**
 * Restore the server backup when the backup key is already cached on this
 * device (for example after verification or a previous session), even if the
 * account has no accessible 4S key.
 */
export async function restoreBackupOnDevice(
  onProgress: (progress: RestoreProgress) => void = () => undefined,
): Promise<RestoreResult> {
  const crypto = requireCrypto()
  const status = await getSecurityStatus()
  if (!status.keyBackup.exists) throw new Error('پشتیبان پیام روی سرور وجود ندارد.')
  if (!status.keyBackup.backupKeyOnDevice) {
    throw new Error('کلید پشتیبان روی این دستگاه نیست؛ ابتدا با کلید بازیابی وارد شوید.')
  }
  onProgress({ stage: 'backup-fetch' })
  const result = await crypto.restoreKeyBackup({
    progressCallback: (progress: ImportRoomKeyProgressData) => {
      if (progress.stage === ImportRoomKeyStage.Fetch) {
        onProgress({ stage: 'backup-fetch' })
      } else {
        onProgress({
          stage: 'backup',
          imported: progress.successes,
          total: progress.total,
          failures: progress.failures,
        })
      }
    },
  })
  onProgress({ stage: 'done' })
  return {
    crossSigningImported: false,
    backupKeyLoaded: true,
    backupRestored: true,
    imported: result.imported,
    total: result.total,
    warnings: [],
  }
}

/**
 * Rotate the secret-storage key (the "recovery key") while keeping the same
 * cross-signing identity and backup. The old recovery key stops being the
 * default; the new key is returned once and must be saved.
 */
export async function changeRecoveryKey(): Promise<SetupRecoveryResult> {
  const client = requireClient()
  const crypto = requireCrypto()
  const status = await getSecurityStatus()
  if (!status.secretStorage.defaultKeyId) {
    throw new Error('این حساب کلید بازیابی ندارد؛ ابتدا یک کلید بسازید.')
  }
  if (!status.crossSigning.cached.masterKey || !status.crossSigning.cached.selfSigningKey) {
    throw new Error('کلیدهای امضای متقابل روی این دستگاه نیست. ابتدا با کلید فعلی قفل را باز کنید.')
  }

  const key = await crypto.createRecoveryKeyFromPassphrase()
  setSecretStorageKey(key.privateKey)
  const warnings: string[] = []
  let keyId: string | null = null
  let secretStorageReady = false
  let partial = false
  try {
    await crypto.bootstrapSecretStorage({
      createSecretStorageKey: async () => key,
      setupNewSecretStorage: true,
      setupNewKeyBackup: false,
    })
    keyId = await client.secretStorage.getDefaultKeyId()
    if (keyId) setSecretStorageKey(key.privateKey, keyId)
    secretStorageReady = await safe(() => crypto.isSecretStorageReady(), false)
    if (!status.keyBackup.backupKeyOnDevice) {
      warnings.push('کلید پشتیبان روی این دستگاه نبود؛ کلید بازیابی جدید کلید پشتیبان را در خود ندارد.')
    }
  } catch (error) {
    partial = true
    keyId = await safe<string | null>(() => client.secretStorage.getDefaultKeyId(), null)
    if (!keyId) {
      clearSecretStorageKey()
      throw new Error(matrixErrorMessage(error, 'تغییر کلید بازیابی ناموفق بود.'))
    }
    setSecretStorageKey(key.privateKey, keyId)
    warnings.push(matrixErrorMessage(error, 'کلید بازیابی جدید ساخته شد اما برخی مراحل کامل نشد.'))
  }

  return {
    recoveryKey: key.encodedPrivateKey ?? encodeRecoveryKey(key.privateKey) ?? '',
    keyId,
    backupVersion: status.keyBackup.activeVersion,
    secretStorageReady,
    partial,
    warnings,
  }
}

/** Delete the current server-side key backup version. */
export async function deleteKeyBackup(): Promise<void> {
  const crypto = requireCrypto()
  const info = await crypto.getKeyBackupInfo()
  if (!info?.version) throw new Error('پشتیبانی برای حذف وجود ندارد.')
  try {
    await crypto.deleteKeyBackupVersion(info.version)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'حذف پشتیبان ناموفق بود.'))
  }
}

export async function crossSignCurrentDevice(): Promise<void> {
  const client = requireClient()
  const crypto = requireCrypto()
  const deviceId = client.getDeviceId()
  if (!deviceId) throw new Error('شناسه‌ی دستگاه پیدا نشد.')
  const status = await crypto.getCrossSigningStatus()
  if (!status.privateKeysCachedLocally.selfSigningKey) {
    throw new Error('کلید خصوصی امضای دستگاه روی این دستگاه نیست. ابتدا با کلید بازیابی یا ایموجی تأیید کنید.')
  }
  try {
    await crypto.crossSignDevice(deviceId)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'امضای این دستگاه ناموفق بود.'))
  }
}

// ---------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------

export async function getDevices(): Promise<DeviceInfo[]> {
  const client = requireClient()
  const crypto = requireCrypto()
  const userId = client.getUserId() ?? ''
  const currentDeviceId = client.getDeviceId()
  const map = await crypto.getUserDeviceInfo([userId], true)
  const devices = [...(map.get(userId)?.values() ?? [])]
  const result = await Promise.all(
    devices.map(async (device) => {
      const trust = await safe(
        () => crypto.getDeviceVerificationStatus(userId, device.deviceId),
        null,
      )
      return {
        deviceId: device.deviceId,
        displayName: device.displayName || device.deviceId,
        verified: trust?.isVerified() ?? false,
        signedByOwner: trust?.signedByOwner ?? false,
        current: device.deviceId === currentDeviceId,
        dehydrated: device.dehydrated,
        ed25519: device.getFingerprint() ?? null,
        curve25519: device.getIdentityKey() ?? null,
        algorithms: device.algorithms,
      }
    }),
  )
  return result.sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1
    return a.displayName.localeCompare(b.displayName, 'fa')
  })
}

export async function renameDevice(deviceId: string, displayName: string): Promise<void> {
  const name = displayName.trim()
  if (!name) throw new Error('نام دستگاه خالی است.')
  try {
    await requireClient().setDeviceDetails(deviceId, { display_name: name })
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'تغییر نام دستگاه ناموفق بود.'))
  }
}

/**
 * Delete a device from the account. Synapse asks for the account password via
 * user-interactive auth. SSO accounts should manage devices in the server UI.
 */
export async function deleteDevice(deviceId: string, password: string): Promise<void> {
  const client = requireClient()
  const userId = client.getUserId() ?? ''
  try {
    await client.deleteDevice(deviceId, {
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: userId },
      password,
    })
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'حذف دستگاه ناموفق بود. گذرواژه و نوع ورود حساب را بررسی کنید.'))
  }
}

// ---------------------------------------------------------------------------
// Advanced / destructive
// ---------------------------------------------------------------------------

/**
 * Reset cross-signing, 4S and key backup. The old backup is deleted by the SDK;
 * this is the recovery path when the recovery key is lost. It is destructive:
 * the UI requires typing RESET and the account password.
 */
export async function resetEncryption(password: string, confirmation: string): Promise<void> {
  if (confirmation !== 'RESET') {
    throw new Error('برای تأیید، عبارت RESET را دقیقاً وارد کنید.')
  }
  if (!password) throw new Error('گذرواژه‌ی حساب را وارد کنید.')
  const crypto = requireCrypto()
  clearSecretStorageKey()
  try {
    await crypto.resetEncryption(passwordAuth(password) as never)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'بازنشانی رمزنگاری ناموفق بود.'))
  }
  await safe(() => crypto.checkKeyBackupAndEnable(), null)
  resetVerification()
}

/** Diagnostics for the UI. Public IDs/fingerprints only; never key material. */
export async function getSecurityDiagnostics(): Promise<Record<string, unknown>> {
  const client = requireClient()
  const crypto = requireCrypto()
  const userId = client.getUserId() ?? ''
  const deviceId = client.getDeviceId() ?? ''
  const out: Record<string, unknown> = {
    cryptoVersion: crypto.getVersion(),
    userId,
    deviceId,
  }
  const probe = async (name: string, fn: () => Promise<unknown> | unknown) => {
    try {
      out[name] = await fn()
    } catch (error) {
      out[name] = 'ERROR: ' + (error instanceof Error ? error.message : String(error))
    }
  }
  await probe('secretStorageStatus', () => crypto.getSecretStorageStatus())
  await probe('defaultKeyId', () => client.secretStorage.getDefaultKeyId())
  await probe('secretStorageUnlocked', () => hasSecretStorageKey())
  await probe('crossSigningStatus', () => crypto.getCrossSigningStatus())
  await probe('crossSigningReady', () => crypto.isCrossSigningReady())
  await probe('serverBackup', async () => {
    const info = await crypto.getKeyBackupInfo()
    return info ? { version: info.version, count: info.count } : null
  })
  await probe('activeBackupVersion', () => crypto.getActiveSessionBackupVersion())
  await probe('backupKeyOnDevice', async () => (await crypto.getSessionBackupPrivateKey()) !== null)
  await probe('deviceVerification', () => crypto.getDeviceVerificationStatus(userId, deviceId))
  await probe('ownDeviceKeys', () => crypto.getOwnDeviceKeys())
  await probe('masterKeyId', () => crypto.getCrossSigningKeyId(CrossSigningKey.Master))
  return out
}

/** Used by logout to wipe in-memory key material and crypto secrets. */
export async function destroyCryptoSecrets(): Promise<void> {
  clearSecretStorageKey()
  resetVerification()
  await Promise.allSettled([deleteSecret('pickle_key')])
}

// ---------------------------------------------------------------------------
// Room-key export / import
// ---------------------------------------------------------------------------

export interface KeyExportResult {
  filename: string
  content: string
  count: number
}

/**
 * Export all Megolm session keys as a passphrase-encrypted JSON file. The SDK
 * returns plaintext JSON; it is encrypted here before it ever reaches disk.
 */
export async function exportRoomKeysEncrypted(passphrase: string): Promise<KeyExportResult> {
  const crypto = requireCrypto()
  let plaintext: string
  let count = 0
  try {
    plaintext = await crypto.exportRoomKeysAsJson()
    try {
      count = (JSON.parse(plaintext) as unknown[]).length
    } catch {
      count = 0
    }
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'خروجی گرفتن از کلیدهای پیام ناموفق بود.'))
  }
  const content = await encryptStandardKeyExport(plaintext, passphrase)
  const date = new Date().toISOString().slice(0, 10)
  return {
    filename: `matrix-room-keys-${date}.txt`,
    content,
    count,
  }
}

/**
 * Import a passphrase-encrypted key export. Returns the number of keys found.
 */
export async function importRoomKeysEncrypted(
  content: string,
  passphrase: string,
): Promise<number> {
  const crypto = requireCrypto()
  let plaintext: string
  if (content.includes('-----BEGIN MEGOLM SESSION DATA-----')) {
    plaintext = await decryptStandardKeyExport(content, passphrase)
  } else {
    try {
      const envelope = parseKeyExport(content)
      plaintext = await decryptKeyExport(envelope, passphrase)
    } catch (error) {
      // A plain JSON export is intentionally accepted as a last-resort
      // migration path; the UI warns that it is not passphrase-protected.
      if (content.trimStart().startsWith('[')) {
        plaintext = content
      } else {
        throw error
      }
    }
  }
  let keys: unknown[]
  try {
    keys = JSON.parse(plaintext) as unknown[]
  } catch {
    throw new Error('محتوای فایل کلید معتبر نیست.')
  }
  if (!Array.isArray(keys)) throw new Error('محتوای فایل کلید معتبر نیست.')
  try {
    await crypto.importRoomKeys(keys as never)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'وارد کردن کلیدهای پیام ناموفق بود.'))
  }
  return keys.length
}
