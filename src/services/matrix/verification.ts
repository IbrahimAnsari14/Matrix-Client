// Interactive device verification (SAS / emoji) and cross-signing trust.
//
// Only SAS is advertised (see client.ts): QR verification needs a camera and a
// QR scanner, and advertising a method the app cannot complete would make other
// clients pick it and hang. SAS is the same trust mechanism Element uses.

import { ClientEvent, type MatrixClient } from 'matrix-js-sdk'
import {
  CryptoEvent,
  VerificationPhase,
  VerificationRequestEvent,
  VerifierEvent,
  type ShowSasCallbacks,
  type VerificationRequest,
  type Verifier,
} from 'matrix-js-sdk/lib/crypto-api'
import { VerificationMethod } from 'matrix-js-sdk/lib/types'
import { requireClient } from './client'

export interface VerificationState {
  stage: 'incoming' | 'waiting' | 'ready' | 'started' | 'sas' | 'done' | 'cancelled'
  emoji: { symbol: string; name: string }[]
  decimal: [number, number, number] | null
  otherDeviceId: string | null
  methods: string[]
  cancellationCode: string | null
  error: string
}

let currentRequest: VerificationRequest | null = null
let currentVerifier: Verifier | null = null
let sasCallbacks: ShowSasCallbacks | null = null
let lastError = ''
let attachedClient: MatrixClient | null = null
const listeners = new Set<(state: VerificationState | null) => void>()

function isActive(request: VerificationRequest | null): boolean {
  return (
    !!request &&
    request.phase !== VerificationPhase.Done &&
    request.phase !== VerificationPhase.Cancelled
  )
}

function snapshot(): VerificationState | null {
  const request = currentRequest
  if (!request) return null
  let stage: VerificationState['stage'] = 'waiting'
  if (request.phase === VerificationPhase.Done) stage = 'done'
  else if (request.phase === VerificationPhase.Cancelled) stage = 'cancelled'
  else if (sasCallbacks) stage = 'sas'
  else if (request.phase === VerificationPhase.Ready) stage = 'ready'
  else if (request.phase === VerificationPhase.Started) stage = 'started'
  else if (request.phase === VerificationPhase.Requested && !request.initiatedByMe) stage = 'incoming'

  // matrix-js-sdk 44's Rust crypto backend leaves `VerificationRequest.methods`
  // unimplemented and throws "not implemented" when read. Reading it here used
  // to abort every verification request while building the state snapshot.
  let methods: string[] = []
  try {
    methods = request.methods ?? []
  } catch {
    methods = []
  }

  return {
    stage,
    emoji: (sasCallbacks?.sas.emoji ?? []).map(([symbol, name]) => ({ symbol, name })),
    decimal: sasCallbacks?.sas.decimal ?? null,
    otherDeviceId: request.otherDeviceId ?? null,
    methods,
    cancellationCode: request.cancellationCode ?? null,
    error: lastError,
  }
}

function notify(): void {
  const state = snapshot()
  for (const listener of listeners) {
    try {
      listener(state)
    } catch {
      // Ignore broken views.
    }
  }
}

const onVerifierCancel = (reason: unknown) => {
  lastError =
    reason instanceof Error
      ? reason.message
      : 'تأیید از طرف دستگاه دیگر یا به‌دلیل انقضا لغو شد.'
  notify()
}

const onShowSas = (callbacks: ShowSasCallbacks) => {
  sasCallbacks = callbacks
  notify()
}

function attachVerifier(verifier: Verifier): void {
  if (currentVerifier === verifier) return
  currentVerifier = verifier
  verifier.on(VerifierEvent.ShowSas, onShowSas)
  verifier.on(VerifierEvent.Cancel, onVerifierCancel)
  sasCallbacks = verifier.getShowSasCallbacks() ?? null
  notify()
  // verify() drives the SAS exchange. It rejects on cancel, which the Cancel
  // event already reports; swallow the rejection here.
  verifier.verify().catch((error: unknown) => {
    if (!lastError) {
      lastError = error instanceof Error ? error.message : 'تأیید ناموفق بود.'
    }
    notify()
  })
}

function onRequestChange(): void {
  const request = currentRequest
  if (!request) return
  if (request.verifier) attachVerifier(request.verifier)
  notify()
}

function detachVerifier(): void {
  if (currentVerifier) {
    currentVerifier.off(VerifierEvent.ShowSas, onShowSas)
    currentVerifier.off(VerifierEvent.Cancel, onVerifierCancel)
  }
  currentVerifier = null
  sasCallbacks = null
}

function setRequest(request: VerificationRequest): void {
  if (currentRequest) currentRequest.off(VerificationRequestEvent.Change, onRequestChange)
  detachVerifier()
  currentRequest = request
  lastError = ''
  request.on(VerificationRequestEvent.Change, onRequestChange)
  onRequestChange()
}

/** Called once after the crypto stack starts. */
export function attachVerificationListener(client: MatrixClient): void {
  if (attachedClient === client) return
  if (attachedClient) {
    attachedClient.off(CryptoEvent.VerificationRequestReceived, onIncomingRequest)
  }
  attachedClient = client
  client.on(CryptoEvent.VerificationRequestReceived, onIncomingRequest)
  // A stopped client should not leave a stale verification UI behind.
  client.on(ClientEvent.Sync, (state: string) => {
    if (state === 'STOPPED') resetVerification()
  })
}

function onIncomingRequest(request: VerificationRequest): void {
  if (!request.isSelfVerification) return
  if (isActive(currentRequest)) {
    request.cancel().catch(() => undefined)
    return
  }
  setRequest(request)
}

export function onVerificationChange(
  listener: (state: VerificationState | null) => void,
): () => void {
  listeners.add(listener)
  listener(snapshot())
  return () => listeners.delete(listener)
}

export function getVerificationState(): VerificationState | null {
  return snapshot()
}

function requireCrypto() {
  const crypto = requireClient().getCrypto()
  if (!crypto) throw new Error('رمزنگاری آماده نیست.')
  return crypto
}

/**
 * Ask another session of this account to verify this device. When deviceId is
 * omitted the SDK sends a verification request to all of the user's devices.
 */
export async function requestVerification(deviceId?: string): Promise<void> {
  if (isActive(currentRequest)) return
  const client = requireClient()
  const crypto = requireCrypto()
  const userId = client.getUserId()
  try {
    const request = deviceId
      ? await crypto.requestDeviceVerification(userId ?? '', deviceId)
      : await crypto.requestOwnUserVerification()
    setRequest(request)
  } catch {
    throw new Error('ارسال درخواست تأیید ناموفق بود.')
  }
}

export async function acceptVerification(): Promise<void> {
  if (!currentRequest) return
  try {
    await currentRequest.accept()
  } catch {
    throw new Error('پذیرفتن درخواست تأیید ناموفق بود.')
  }
}

export async function startEmojiVerification(): Promise<void> {
  if (!currentRequest) return
  try {
    const verifier = await currentRequest.startVerification(VerificationMethod.Sas)
    attachVerifier(verifier)
  } catch {
    throw new Error('شروع تأیید با ایموجی ناموفق بود.')
  }
}

export async function confirmEmoji(): Promise<void> {
  if (!sasCallbacks) return
  try {
    await sasCallbacks.confirm()
  } catch {
    throw new Error('تأیید ایموجی ناموفق بود.')
  }
}

/** The emoji did not match. This may indicate an attack; the UI warns loudly. */
export function rejectEmoji(): void {
  sasCallbacks?.mismatch()
}

export async function cancelVerification(): Promise<void> {
  await currentRequest?.cancel().catch(() => undefined)
  notify()
}

/** Hide a finished/cancelled verification. */
export function dismissVerification(): void {
  if (isActive(currentRequest)) return
  if (currentRequest) currentRequest.off(VerificationRequestEvent.Change, onRequestChange)
  detachVerifier()
  currentRequest = null
  lastError = ''
  notify()
}

/** Logout must not keep request listeners (or emoji data) alive. */
export function resetVerification(): void {
  if (currentRequest) currentRequest.off(VerificationRequestEvent.Change, onRequestChange)
  detachVerifier()
  currentRequest = null
  lastError = ''
  notify()
}

export function disposeVerification(): void {
  resetVerification()
  if (attachedClient) {
    attachedClient.off(CryptoEvent.VerificationRequestReceived, onIncomingRequest)
  }
  attachedClient = null
  listeners.clear()
}
