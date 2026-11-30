// Matrix session, rooms and timeline.
//
// This is one of only two modules allowed to import matrix-js-sdk (the other is
// crypto.ts / verification.ts, all inside services/matrix). Views and stores
// use the small, protocol-agnostic API exported here.

import {
  ClientEvent,
  createClient,
  EventTimeline,
  MatrixEventEvent,
  NotificationCountType,
  Preset,
  RoomEvent,
  RoomMemberEvent,
  SyncState,
  type ICreateRoomOpts,
  type MatrixClient,
  type MatrixEvent,
  type Room,
  type RoomMember,
} from 'matrix-js-sdk'
import { VerificationMethod } from 'matrix-js-sdk/lib/types'
import { deleteSecret, loadSecret, saveSecret } from '../secrets'
import { isEncryptedFile, type EncryptedFile } from './attachmentCrypto'
import { cryptoCallbacks } from './cryptoCallbacks'
import {
  discoverHomeserver,
  isAuthError,
  matrixErrorMessage,
  normalizeHomeserverUrl,
  truncate,
} from './util'

export interface LoginResult {
  userId: string
  deviceId: string
  homeserver: string
}

export interface RoomSummary {
  roomId: string
  name: string
  topic: string
  avatarMxc: string | null
  membership: string
  encrypted: boolean
  unread: number
  highlight: number
  lastTs: number
  lastMessage: string
  lastSender: string
  memberCount: number
  isDirect: boolean
  isInvite: boolean
  canonicalAlias: string | null
  isPublic: boolean
}

export interface RoomMemberInfo {
  userId: string
  name: string
  avatarMxc: string | null
  membership: string
}

export interface RoomDetails {
  roomId: string
  name: string
  topic: string
  avatarMxc: string | null
  membership: string
  encrypted: boolean
  memberCount: number
  isDirect: boolean
  canonicalAlias: string | null
  isPublic: boolean
  members: RoomMemberInfo[]
}

export interface ChatFile {
  url: string
  name: string
  mimetype?: string
  size?: number
  width?: number
  height?: number
  duration?: number
  voice?: boolean
  encryptedFile?: EncryptedFile | null
}

export interface ChatMessage {
  id: string
  eventId: string
  roomId: string
  sender: string
  senderName: string
  senderAvatarMxc: string | null
  ts: number
  body: string
  msgtype: string
  own: boolean
  encrypted: boolean
  decryptionFailed: boolean
  decryptionReason: string | null
  /** Raw SDK failure code (e.g. MEGOLM_KEY_WITHHELD); useful for support. */
  decryptionCode: string | null
  redacted: boolean
  edited: boolean
  pending: boolean
  file: ChatFile | null
}

export interface CreateRoomOptions {
  name?: string
  topic?: string
  encrypted?: boolean
  isDirect?: boolean
  invite?: string[]
  public?: boolean
  /** Localpart for a public room alias, without the # and :server. */
  alias?: string
}

let activeClient: MatrixClient | null = null
let listenersClient: MatrixClient | null = null
// Event IDs sent by this device. Matrix sync echoes them back, and a server
// echo can arrive with an empty/partial sender in edge cases; never notify for
// an event this device itself just sent.
const ownEventIds = new Set<string>()

export function rememberOwnEvent(eventId: string | null | undefined): void {
  if (!eventId) return
  ownEventIds.add(eventId)
  if (ownEventIds.size > 500) {
    const oldest = ownEventIds.values().next().value
    if (oldest) ownEventIds.delete(oldest)
  }
}

export function isOwnEvent(eventId: string | null | undefined): boolean {
  return !!eventId && ownEventIds.has(eventId)
}
let syncPromise: Promise<void> | null = null
let syncStarted = false
const roomListeners = new Set<() => void>()
let notifyTimer: ReturnType<typeof setTimeout> | null = null

function createMatrixClient(
  baseUrl: string,
  accessToken: string,
  userId: string,
  deviceId: string,
): MatrixClient {
  const client = createClient({
    baseUrl,
    accessToken,
    userId,
    deviceId,
    cryptoCallbacks,
    // QR verification needs a camera/scanner. Advertise only SAS so another
    // client cannot pick a method this client cannot complete.
    verificationMethods: [VerificationMethod.Sas],
  })
  activeClient = client
  attachClientListeners(client)
  return client
}

function scheduleRoomsNotify(): void {
  if (notifyTimer) return
  notifyTimer = setTimeout(() => {
    notifyTimer = null
    for (const listener of roomListeners) {
      try {
        listener()
      } catch {
        // A broken view must not stop other listeners.
      }
    }
  }, 60)
}

function attachClientListeners(client: MatrixClient): void {
  if (listenersClient === client) return
  listenersClient = client

  const onRoomChange = () => scheduleRoomsNotify()
  client.on(RoomEvent.Timeline, (_event: MatrixEvent, room?: Room) => {
    if (room) scheduleRoomsNotify()
  })
  client.on(RoomEvent.Name, onRoomChange)
  client.on(RoomEvent.MyMembership, onRoomChange)
  client.on(RoomEvent.Receipt, onRoomChange)
  client.on(RoomEvent.Redaction, onRoomChange)
  client.on(MatrixEventEvent.Decrypted, onRoomChange)
  client.on(RoomMemberEvent.Typing, onRoomChange)
  client.on(ClientEvent.Sync, () => scheduleRoomsNotify())
}

/** Subscribe to any change that can affect the room list. */
export function onRoomsChange(listener: () => void): () => void {
  roomListeners.add(listener)
  return () => roomListeners.delete(listener)
}

export function getClient(): MatrixClient | null {
  return activeClient
}

export function requireClient(): MatrixClient {
  if (!activeClient) throw new Error('کلاینت آماده نیست. دوباره وارد شوید.')
  return activeClient
}

export function isLoggedIn(): boolean {
  return activeClient !== null
}

export function getUserId(): string | null {
  return activeClient?.getUserId() ?? null
}

export function getDeviceId(): string | null {
  return activeClient?.getDeviceId() ?? null
}

export function getHomeserverUrl(): string | null {
  return activeClient?.getHomeserverUrl() ?? null
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

export async function loginWithPassword(
  homeserver: string,
  username: string,
  password: string,
): Promise<LoginResult> {
  let baseUrl: string
  try {
    baseUrl = await discoverHomeserver(homeserver)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'آدرس هوم‌سرور معتبر نیست.'))
  }

  const tempClient = createClient({ baseUrl })
  let response: Awaited<ReturnType<MatrixClient['login']>>
  try {
    response = await tempClient.login('m.login.password', {
      identifier: { type: 'm.id.user', user: username.trim() },
      password,
      initial_device_display_name: 'Matrix Desktop (Tauri)',
    })
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'ورود ناموفق بود.'))
  } finally {
    // The temporary client never starts syncing and holds no usable session.
    tempClient.stopClient()
  }

  // A homeserver may redirect to a different base URL via well-known data.
  const advertised = response.well_known?.['m.homeserver']?.base_url
  if (typeof advertised === 'string') {
    try {
      baseUrl = normalizeHomeserverUrl(advertised)
    } catch {
      // Keep the URL that actually worked.
    }
  }

  await Promise.all([
    saveSecret('access_token', response.access_token),
    saveSecret('user_id', response.user_id),
    saveSecret('device_id', response.device_id),
    saveSecret('homeserver', baseUrl),
  ])

  createMatrixClient(baseUrl, response.access_token, response.user_id, response.device_id)
  return { userId: response.user_id, deviceId: response.device_id, homeserver: baseUrl }
}

export async function restoreSession(): Promise<LoginResult | null> {
  if (activeClient) {
    return {
      userId: activeClient.getUserId() ?? '',
      deviceId: activeClient.getDeviceId() ?? '',
      homeserver: activeClient.getHomeserverUrl(),
    }
  }
  const [token, userId, deviceId, baseUrl] = await Promise.all([
    loadSecret('access_token'),
    loadSecret('user_id'),
    loadSecret('device_id'),
    loadSecret('homeserver'),
  ])
  if (!token || !userId || !deviceId || !baseUrl) return null
  createMatrixClient(normalizeHomeserverUrl(baseUrl), token, userId, deviceId)
  return { userId, deviceId, homeserver: normalizeHomeserverUrl(baseUrl) }
}

/** Start sync once. Resolves after the initial sync reached PREPARED. */
export async function startClientSync(): Promise<void> {
  const client = requireClient()
  if (syncStarted && client.isInitialSyncComplete()) return
  if (syncPromise) return syncPromise

  syncPromise = new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: unknown) => {
      if (settled) return
      settled = true
      client.off(ClientEvent.Sync, onSync)
      if (error) reject(error)
      else resolve()
    }
    const onSync = (state: SyncState, _prev: SyncState | null, data?: { error?: unknown }) => {
      if (state === SyncState.Prepared || state === SyncState.Syncing) {
        if (client.isInitialSyncComplete()) {
          syncStarted = true
          finish()
        }
      } else if (state === SyncState.Error) {
        finish(data?.error ?? new Error('همگام‌سازی با سرور ناموفق بود.'))
      }
    }
    client.on(ClientEvent.Sync, onSync)
    if (client.isInitialSyncComplete()) {
      syncStarted = true
      finish()
      return
    }
    client.startClient({ initialSyncLimit: 40, lazyLoadMembers: false })
    // If the sync stalls before emitting ERROR, surface a useful error instead
    // of leaving the room list spinning forever.
    setTimeout(() => {
      if (!settled && !client.isInitialSyncComplete()) {
        finish(new Error('همگام‌سازی بیش از حد طول کشید. اتصال را بررسی کنید.'))
      }
    }, 60_000)
  })

  try {
    await syncPromise
  } catch (error) {
    syncPromise = null
    throw error
  }
}

/** Stops sync and clears local secrets, stores and media cache. */
export async function logoutLocal(): Promise<void> {
  const client = activeClient
  activeClient = null
  listenersClient = null
  syncStarted = false
  syncPromise = null
  ownEventIds.clear()
  roomListeners.clear()
  if (notifyTimer) {
    clearTimeout(notifyTimer)
    notifyTimer = null
  }

  // Stop sync first, then clear the encrypted crypto store while its key is
  // still available. Secrets are deleted afterwards even if cleanup times out.
  if (client) {
    client.stopClient()
    await Promise.race([
      client.clearStores().catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 4000)),
    ])
  }

  await Promise.allSettled([
    deleteSecret('access_token'),
    deleteSecret('user_id'),
    deleteSecret('device_id'),
    deleteSecret('homeserver'),
    deleteSecret('pickle_key'),
  ])
}

export function isSessionAuthError(error: unknown): boolean {
  return isAuthError(error)
}

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------

function directRoomIds(client: MatrixClient): Set<string> {
  const rooms = new Set<string>()
  try {
    const accountData = client.getAccountData('m.direct' as never)
    const content = accountData?.getContent() as Record<string, unknown> | undefined
    if (content) {
      for (const value of Object.values(content)) {
        if (Array.isArray(value)) {
          for (const roomId of value) if (typeof roomId === 'string') rooms.add(roomId)
        }
      }
    }
  } catch {
    // Account data is not required for the room list.
  }
  return rooms
}

function previewText(event: MatrixEvent): string {
  if (event.isRedacted()) return 'پیام حذف شد'
  if (event.isEncrypted() && event.isDecryptionFailure()) return 'پیام رمزنگاری‌شده (رمزگشایی نشد)'
  const content = event.getContent() as Record<string, unknown>
  const msgtype = typeof content.msgtype === 'string' ? content.msgtype : ''
  const body = typeof content.body === 'string' ? content.body : ''
  switch (msgtype) {
    case 'm.image':
      return body ? `📷 ${body}` : '📷 تصویر'
    case 'm.file':
      return body ? `📎 ${body}` : '📎 فایل'
    case 'm.audio':
      return body ? `🎵 ${body}` : '🎵 صدا'
    case 'm.video':
      return body ? `🎬 ${body}` : '🎬 ویدیو'
    case 'm.emote':
      return body ? `* ${body}` : ''
    default:
      return body
  }
}

function lastMeaningfulEvent(room: Room): MatrixEvent | null {
  const events = room.getLiveTimeline().getEvents()
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    // An edit is represented by a separate m.replace event; the original event
    // already carries the new content, so do not show the edit twice.
    if (event.getRelation?.()?.rel_type === 'm.replace') continue
    if (event.getType() === 'm.room.message' || event.isEncrypted() || event.isRedacted()) {
      return event
    }
  }
  return null
}

export function roomSummary(room: Room, client: MatrixClient): RoomSummary {
  const last = lastMeaningfulEvent(room)
  const preview = last ? truncate(previewText(last), 100) : ''
  const sender = last?.getSender() ?? ''
  const dm = directRoomIds(client)
  return {
    roomId: room.roomId,
    name: room.name || room.getCanonicalAlias() || room.roomId,
    topic: room.currentState.getStateEvents('m.room.topic', '')?.getContent().topic ?? '',
    avatarMxc: room.getMxcAvatarUrl(),
    membership: room.getMyMembership(),
    encrypted: room.hasEncryptionStateEvent(),
    unread: room.getUnreadNotificationCount(NotificationCountType.Total),
    highlight: room.getUnreadNotificationCount(NotificationCountType.Highlight),
    lastTs: last?.getTs() ?? 0,
    lastMessage: preview,
    lastSender: sender,
    memberCount: room.getJoinedMemberCount(),
    isDirect: dm.has(room.roomId),
    isInvite: room.getMyMembership() === 'invite',
    canonicalAlias: room.getCanonicalAlias() ?? null,
    isPublic: room.getJoinRule() === 'public',
  }
}

export function listRooms(): RoomSummary[] {
  const client = requireClient()
  return client
    .getRooms()
    .map((room) => roomSummary(room, client))
    .sort((a, b) => {
      if (a.isInvite !== b.isInvite) return a.isInvite ? -1 : 1
      if (a.highlight !== b.highlight) return b.highlight - a.highlight
      if (a.unread !== b.unread) return b.unread - a.unread
      return b.lastTs - a.lastTs
    })
}

export function getRoomName(roomId: string): string {
  const room = requireClient().getRoom(roomId)
  return room?.name || room?.getCanonicalAlias() || roomId
}

export function getRoomDetails(roomId: string): RoomDetails {
  const client = requireClient()
  const room = client.getRoom(roomId)
  if (!room) throw new Error('اتاق پیدا نشد.')
  const members = room
    .getJoinedMembers()
    .slice(0, 200)
    .map((member) => ({
      userId: member.userId,
      name: member.name || member.userId,
      avatarMxc: member.getMxcAvatarUrl() ?? null,
      membership: member.membership ?? 'join',
    }))
  return {
    roomId: room.roomId,
    name: room.name || room.getCanonicalAlias() || room.roomId,
    topic: room.currentState.getStateEvents('m.room.topic', '')?.getContent().topic ?? '',
    avatarMxc: room.getMxcAvatarUrl(),
    membership: room.getMyMembership(),
    encrypted: room.hasEncryptionStateEvent(),
    memberCount: room.getJoinedMemberCount(),
    isDirect: directRoomIds(client).has(room.roomId),
    canonicalAlias: room.getCanonicalAlias() ?? null,
    isPublic: room.getJoinRule() === 'public',
    members,
  }
}

export function getTypingUsers(roomId: string): string[] {
  const client = requireClient()
  const room = client.getRoom(roomId)
  if (!room) return []
  const me = client.getUserId()
  return room
    .getMembers()
    .filter((member) => member.typing && member.userId !== me)
    .map((member) => member.name || member.userId)
}

/**
 * Wait until sync has delivered a room (and optionally its encryption state)
 * to the client. This closes the race where a room is created or joined and a
 * message is sent before the client knows the room exists; in that window the
 * SDK cannot tell the room is encrypted and would send plaintext.
 */
async function waitForRoom(
  roomId: string,
  options: { requireEncryption?: boolean; timeoutMs?: number } = {},
): Promise<Room | null> {
  const client = requireClient()
  const deadline = Date.now() + (options.timeoutMs ?? 10_000)
  for (;;) {
    const room = client.getRoom(roomId)
    if (room && (!options.requireEncryption || room.hasEncryptionStateEvent())) return room
    if (Date.now() >= deadline) return room
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

function roomAliasLocalpart(name?: string): string {
  const base = (name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._=-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  const suffix = Math.random().toString(36).slice(2, 7)
  return `${base || 'room'}-${suffix}`
}

/** Build a shareable Matrix.to link and room alias information. */
export interface RoomShareInfo {
  roomId: string
  canonicalAlias: string | null
  link: string
  isPublic: boolean
}

export function getRoomShareInfo(roomId: string): RoomShareInfo {
  const room = requireClient().getRoom(roomId)
  if (!room) throw new Error('اتاق پیدا نشد.')
  const canonicalAlias = room.getCanonicalAlias() ?? null
  const target = canonicalAlias || roomId
  return {
    roomId,
    canonicalAlias,
    link: `https://matrix.to/#/${target}`,
    isPublic: room.getJoinRule() === 'public',
  }
}

/** Parse a matrix.to link, matrix: URI, room ID or alias into a join target. */
export function parseRoomTarget(input: string): string {
  let target = input.trim()
  const matrixTo = target.match(/^https?:\/\/matrix\.to\/#\/(.+)$/i)
  if (matrixTo) target = decodeURIComponent(matrixTo[1])
  if (target.startsWith('matrix:r/')) target = target.slice('matrix:r/'.length)
  else if (target.startsWith('matrix:roomid/')) {
    const roomId = target.slice('matrix:roomid/'.length)
    target = roomId.startsWith('!') ? roomId : `!${roomId}`
  }
  // Drop matrix.to via parameters; the homeserver can resolve the alias/id.
  target = target.split('?')[0]
  try {
    target = decodeURIComponent(target)
  } catch {
    // Keep the original if it is not percent-encoded.
  }
  return target
}

export async function createRoom(options: CreateRoomOptions): Promise<string> {
  const client = requireClient()
  const opts: ICreateRoomOpts = {
    name: options.name?.trim() || undefined,
    topic: options.topic?.trim() || undefined,
    invite: options.invite?.map((id) => id.trim()).filter(Boolean),
    is_direct: options.isDirect,
    preset: options.public ? Preset.PublicChat : Preset.PrivateChat,
    room_alias_name: options.public
      ? (options.alias?.trim() || roomAliasLocalpart(options.name))
      : undefined,
    initial_state: options.encrypted
      ? [
          {
            type: 'm.room.encryption',
            state_key: '',
            content: { algorithm: 'm.megolm.v1.aes-sha2' },
          },
        ]
      : undefined,
  }
  try {
    const result = await client.createRoom(opts)
    // Wait for the room (and, for public rooms, its canonical alias) to reach
    // sync before the room page offers a share link. This also closes the
    // encryption race for the first send.
    const room = await waitForRoom(result.room_id, { requireEncryption: options.encrypted })
    if (options.encrypted && !room?.hasEncryptionStateEvent()) {
      throw new Error(
        'اتاق ساخته شد اما وضعیت رمزنگاری آن هنوز از سرور دریافت نشده است. چند لحظه صبر کنید و دوباره تلاش کنید.',
      )
    }
    return result.room_id
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'ساخت اتاق ناموفق بود.'))
  }
}

export async function joinRoom(roomIdOrAlias: string): Promise<string> {
  const target = parseRoomTarget(roomIdOrAlias)
  if (!target) throw new Error('لینک، شناسه یا نام مستعار اتاق را وارد کنید.')
  try {
    const room = await requireClient().joinRoom(target)
    // Give sync a moment to deliver the room state so the first send is
    // encrypted when the joined room is encrypted.
    await waitForRoom(room.roomId)
    return room.roomId
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'ورود به اتاق ناموفق بود.'))
  }
}

export async function leaveRoom(roomId: string): Promise<void> {
  try {
    await requireClient().leave(roomId)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'خروج از اتاق ناموفق بود.'))
  }
}

export async function forgetRoom(roomId: string): Promise<void> {
  try {
    await requireClient().forget(roomId, true)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'فراموش کردن اتاق ناموفق بود.'))
  }
}

export async function inviteUser(roomId: string, userId: string): Promise<void> {
  try {
    await requireClient().invite(roomId, userId.trim())
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'دعوت کاربر ناموفق بود.'))
  }
}

export function isInvite(roomId: string): boolean {
  return requireClient().getRoom(roomId)?.getMyMembership() === 'invite'
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

function fileFromContent(content: Record<string, unknown>): ChatFile | null {
  const encryptedFile = isEncryptedFile(content.file) ? content.file : null
  const url =
    encryptedFile?.url ??
    (typeof content.url === 'string' ? content.url : '')
  if (!url.startsWith('mxc://')) return null
  const info = (content.info ?? {}) as Record<string, unknown>
  const msc1767 = content['org.matrix.msc1767.audio'] as { duration?: unknown } | undefined
  const duration =
    typeof info.duration === 'number'
      ? info.duration
      : typeof msc1767?.duration === 'number'
        ? msc1767.duration
        : undefined
  return {
    url,
    name: typeof content.body === 'string' ? content.body : 'فایل',
    mimetype: typeof info.mimetype === 'string' ? info.mimetype : undefined,
    size: typeof info.size === 'number' ? info.size : undefined,
    width: typeof info.w === 'number' ? info.w : undefined,
    height: typeof info.h === 'number' ? info.h : undefined,
    duration,
    voice:
      'org.matrix.msc3245.voice' in content ||
      'org.matrix.msc1767.audio' in content,
    encryptedFile,
  }
}

/**
 * Persian explanation for a decryption failure. The SDK reports machine codes;
 * showing those (or its English fallback body) to the user is not acceptable.
 */
function decryptionFailureText(code: string | null): string {
  switch (code) {
    case 'MEGOLM_KEY_WITHHELD':
    case 'MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE':
      return 'دستگاه فرستنده کلید این پیام را به اشتراک نگذاشته است. اگر دستگاه شما تأیید نشده، آن را در «امنیت و رمزنگاری» تأیید کنید.'
    case 'UNSIGNED_SENDER_DEVICE':
    case 'SENDER_IDENTITY_PREVIOUSLY_VERIFIED':
      return 'هویت دستگاه فرستنده تأیید نشده است، بنابراین کلید پیام ارسال نشد.'
    case 'HISTORICAL_MESSAGE_USER_NOT_JOINED':
      return 'این پیام پیش از عضویت شما در این اتاق فرستاده شده است، بنابراین کلید آن برای شما ارسال نشده.'
    case 'HISTORICAL_MESSAGE_NO_KEY_BACKUP':
    case 'HISTORICAL_MESSAGE_BACKUP_UNCONFIGURED':
    case 'HISTORICAL_MESSAGE_WORKING_BACKUP':
    case 'HISTORICAL_MESSAGE_WITHOUT_CLIENT':
      return 'این پیام پیش از ورود این دستگاه فرستاده شده و کلید آن روی این دستگاه نیست. با کلید بازیابی می‌توانید آن را بخوانید.'
    case 'OLM_UNKNOWN_MESSAGE_INDEX':
      return 'نسخه‌ی کلید این پیام روی دستگاه شما با پیام هم‌خوان نیست.'
    default:
      return 'کلید رمزگشایی این پیام روی این دستگاه نیست.'
  }
}

/** Convert a timeline event to the UI model. Returns null for non-message events. */
export function toChatMessage(event: MatrixEvent, room: Room): ChatMessage | null {
  const client = activeClient
  if (!client) return null
  // Replacement (edit) events are not messages of their own. The original
  // event's getContent() already returns the replacement content.
  if (event.getRelation?.()?.rel_type === 'm.replace') return null
  const sender = event.getSender() ?? ''
  const member: RoomMember | null = room.getMember(sender)
  const own = sender === client.getUserId()
  const id = event.getId() ?? event.getTxnId() ?? `local-${event.getTs()}`
  const base: ChatMessage = {
    id,
    eventId: event.getId() ?? '',
    roomId: room.roomId,
    sender,
    senderName: member?.name || sender,
    senderAvatarMxc: member?.getMxcAvatarUrl() ?? null,
    ts: event.getTs(),
    body: '',
    msgtype: 'm.text',
    own,
    encrypted: event.isEncrypted(),
    decryptionFailed: false,
    decryptionReason: null,
    decryptionCode: null,
    redacted: event.isRedacted(),
    edited: !!event.replacingEvent(),
    pending: event.status !== null,
    file: null,
  }

  if (event.isRedacted()) {
    base.body = 'پیام حذف شد'
    return base
  }

  // A failed decryption still has "clear" content: the SDK fills in an
  // English "** Unable to decrypt: ... **" body. Check the failure flag first,
  // otherwise that raw text is rendered as if it were the message.
  if (event.isEncrypted() && (event.isDecryptionFailure() || !event.getClearContent())) {
    base.decryptionFailed = true
    base.decryptionCode = event.decryptionFailureReason
    base.decryptionReason = decryptionFailureText(event.decryptionFailureReason)
    return base
  }

  const type = event.getType()
  if (type !== 'm.room.message' && type !== 'm.sticker') return null

  const content = event.getContent() as Record<string, unknown>
  base.msgtype = typeof content.msgtype === 'string' ? content.msgtype : 'm.text'
  base.body = typeof content.body === 'string' ? content.body : ''
  if (base.msgtype === 'm.image' || base.msgtype === 'm.file' || base.msgtype === 'm.audio' || base.msgtype === 'm.video') {
    base.file = fileFromContent(content)
  }
  return base
}

/** All message events currently loaded in the live timeline. */
export function getMessages(roomId: string): ChatMessage[] {
  const client = requireClient()
  const room = client.getRoom(roomId)
  if (!room) return []
  const messages: ChatMessage[] = []
  for (const event of room.getLiveTimeline().getEvents()) {
    const message = toChatMessage(event, room)
    if (message) messages.push(message)
  }
  return messages
}

export function getEventMessage(roomId: string, eventId: string): ChatMessage | null {
  const client = requireClient()
  const room = client.getRoom(roomId)
  if (!room) return null
  const event = room.findEventById(eventId)
  return event ? toChatMessage(event, room) : null
}

export async function sendMessage(roomId: string, text: string): Promise<string> {
  const body = text.trim()
  if (!body) throw new Error('پیام خالی است.')
  try {
    // Never let the SDK fall back to a plaintext send just because the room has
    // not reached the local store yet.
    if (!(await waitForRoom(roomId))) {
      throw new Error('اتاق هنوز آماده نیست. دوباره تلاش کنید.')
    }
    const result = await requireClient().sendTextMessage(roomId, text)
    rememberOwnEvent(result.event_id)
    return result.event_id
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'ارسال پیام ناموفق بود.'))
  }
}

export async function editMessage(roomId: string, eventId: string, newText: string): Promise<void> {
  const body = newText.trim()
  if (!body) throw new Error('متن جدید خالی است.')
  const content = {
    msgtype: 'm.text',
    body: `* ${body}`,
    'm.new_content': { msgtype: 'm.text', body },
    'm.relates_to': { rel_type: 'm.replace', event_id: eventId },
  }
  try {
    if (!(await waitForRoom(roomId))) {
      throw new Error('اتاق هنوز آماده نیست. دوباره تلاش کنید.')
    }
    await requireClient().sendEvent(roomId, 'm.room.message' as never, content as never)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'ویرایش پیام ناموفق بود.'))
  }
}

export async function redactMessage(roomId: string, eventId: string, reason?: string): Promise<void> {
  try {
    await requireClient().redactEvent(roomId, eventId, undefined, reason ? { reason } : undefined)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'حذف پیام ناموفق بود.'))
  }
}

export function subscribeToRoom(roomId: string, onChange: () => void): () => void {
  const client = requireClient()
  const onTimeline = (_event: MatrixEvent, room?: Room) => {
    if (room?.roomId === roomId) onChange()
  }
  const onDecrypted = (event: MatrixEvent) => {
    if (event.getRoomId() === roomId) onChange()
  }
  const onRedaction = (event: MatrixEvent, room?: Room) => {
    if (room?.roomId === roomId) onChange()
  }
  const onTyping = (_event: MatrixEvent, member: RoomMember) => {
    if (member.roomId === roomId) onChange()
  }
  client.on(RoomEvent.Timeline, onTimeline)
  client.on(MatrixEventEvent.Decrypted, onDecrypted)
  client.on(RoomEvent.Redaction, onRedaction)
  client.on(RoomMemberEvent.Typing, onTyping)
  return () => {
    client.off(RoomEvent.Timeline, onTimeline)
    client.off(MatrixEventEvent.Decrypted, onDecrypted)
    client.off(RoomEvent.Redaction, onRedaction)
    client.off(RoomMemberEvent.Typing, onTyping)
  }
}

/** Loads older messages. Returns true when more history may be available. */
export async function loadOlderMessages(roomId: string, limit = 30): Promise<boolean> {
  const client = requireClient()
  const room = client.getRoom(roomId)
  if (!room) return false
  const timeline = room.getLiveTimeline()
  if (!timeline.getPaginationToken(EventTimeline.BACKWARDS)) return false
  try {
    return await client.paginateEventTimeline(timeline, { backwards: true, limit })
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'بارگذاری پیام‌های قدیمی ناموفق بود.'))
  }
}

/** Retry decryption after a recovery-key restore or a new room key arrives. */
export async function retryMessageDecryption(roomId: string, eventId: string): Promise<boolean> {
  const client = requireClient()
  const room = client.getRoom(roomId)
  const event = room?.findEventById(eventId)
  if (!event) return false
  if (!client.getCrypto()) throw new Error('رمزنگاری آماده نیست.')
  try {
    await client.decryptEventIfNeeded(event, { isRetry: true })
  } catch {
    return false
  }
  return !event.isDecryptionFailure() && !!event.getClearContent()
}

export async function markRoomRead(roomId: string): Promise<void> {
  const client = requireClient()
  const room = client.getRoom(roomId)
  if (!room) return
  const events = room.getLiveTimeline().getEvents()
  // Receipts on the latest message event are more meaningful than receipts on
  // membership/state events that may arrive after it.
  let last: MatrixEvent | undefined
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.getType() === 'm.room.message' || event.isEncrypted()) {
      last = event
      break
    }
  }
  if (!last) return
  try {
    await client.sendReadReceipt(last)
    room.setUnreadNotificationCount(NotificationCountType.Total, 0)
    room.setUnreadNotificationCount(NotificationCountType.Highlight, 0)
  } catch {
    // Receipts are best-effort and must not break the timeline.
  }
}

export async function setTyping(roomId: string, typing: boolean): Promise<void> {
  try {
    await requireClient().sendTyping(roomId, typing, 5000)
  } catch {
    // Server may reject typing for large rooms; ignore.
  }
}

export function isRoomEncrypted(roomId: string): boolean {
  return requireClient().getRoom(roomId)?.hasEncryptionStateEvent() ?? false
}

export function getOwnUserId(): string {
  return requireClient().getUserId() ?? ''
}

/** Wait for the room to exist locally and return its encryption state. */
export async function roomEncryptionState(roomId: string): Promise<boolean> {
  const room = await waitForRoom(roomId)
  if (!room) throw new Error('اتاق هنوز آماده نیست. دوباره تلاش کنید.')
  return room.hasEncryptionStateEvent()
}

// ---------------------------------------------------------------------------
// Own profile (display name / avatar)
// ---------------------------------------------------------------------------

export interface OwnProfile {
  displayName: string
  avatarMxc: string | null
}

export async function getOwnProfile(): Promise<OwnProfile> {
  const client = requireClient()
  const userId = client.getUserId()
  if (!userId) throw new Error('ابتدا وارد شوید.')
  try {
    const info = await client.getProfileInfo(userId)
    return {
      displayName: info.displayname ?? '',
      avatarMxc: info.avatar_url ?? null,
    }
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'خواندن پروفایل ناموفق بود.'))
  }
}

export async function updateDisplayName(displayName: string): Promise<void> {
  const name = displayName.trim()
  if (name.length > 100) throw new Error('نام نمایشی نباید بیشتر از ۱۰۰ نویسه باشد.')
  try {
    await requireClient().setDisplayName(name)
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'ذخیره‌ی نام نمایشی ناموفق بود.'))
  }
}

export async function uploadOwnAvatar(file: File): Promise<string> {
  const client = requireClient()
  if (!file.type.startsWith('image/')) throw new Error('فایل تصویر انتخاب کنید.')
  if (file.size > 5 * 1024 * 1024) throw new Error('حجم تصویر نباید بیشتر از ۵ مگابایت باشد.')
  try {
    const uploaded = await client.uploadContent(file, {
      name: file.name || 'avatar',
      type: file.type || 'image/png',
      includeFilename: false,
    })
    await client.setAvatarUrl(uploaded.content_uri)
    return uploaded.content_uri
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'بارگذاری تصویر پروفایل ناموفق بود.'))
  }
}

export async function removeOwnAvatar(): Promise<void> {
  try {
    await requireClient().setAvatarUrl('')
  } catch (error) {
    throw new Error(matrixErrorMessage(error, 'حذف تصویر پروفایل ناموفق بود.'))
  }
}
