// Background notifications.
//
// The Matrix sync loop keeps running while the Tauri window is minimized or
// hidden; when a live message arrives in a room the user is not looking at, we
// ask the OS notification service to show a toast. Clicking the toast focuses
// the window and opens the room.
//
// This is deliberately best-effort: notification daemons vary by Linux desktop,
// and a permission denial must never affect messaging.

import { ref } from 'vue'
import { ElNotification } from 'element-plus'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  isPermissionGranted,
  onAction,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification'
import { MatrixEventEvent, RoomEvent, type MatrixEvent, type Room } from 'matrix-js-sdk'
import { getClient, getUserId, isOwnEvent } from './client'

export const notificationsGranted = ref(false)
export const notificationsEnabled = ref(readPreference('matrix-notifications-enabled', true))
export const notificationsPreview = ref(readPreference('matrix-notifications-preview', true))

function readPreference(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key)
    return value === null ? fallback : value === '1'
  } catch {
    return fallback
  }
}

function writePreference(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0')
  } catch {
    // Preferences are best-effort.
  }
}

export function setNotificationsEnabled(enabled: boolean): void {
  notificationsEnabled.value = enabled
  writePreference('matrix-notifications-enabled', enabled)
  if (enabled) void startNotifications().catch(() => undefined)
}

export function setNotificationPreview(enabled: boolean): void {
  notificationsPreview.value = enabled
  writePreference('matrix-notifications-preview', enabled)
}

async function ensurePermission(): Promise<boolean> {
  try {
    let granted = await isPermissionGranted()
    if (!granted) {
      const permission = await requestPermission()
      granted = permission === 'granted'
    }
    notificationsGranted.value = granted
    return granted
  } catch {
    notificationsGranted.value = false
    return false
  }
}

/** Used by Settings → Notifications to request the OS permission on demand. */
export async function requestNotificationsPermission(): Promise<boolean> {
  return ensurePermission()
}

export function sendTestNotification(): void {
  const body = notificationsPreview.value
    ? 'اعلان آزمایشی: متن پیام در اعلان نمایش داده می‌شود.'
    : 'اعلان آزمایشی (بدون متن پیام).'
  if (focused || !notificationsGranted.value) {
    ElNotification({
      title: 'Matrix Desktop',
      message: body,
      type: 'info',
      duration: 6000,
      position: 'bottom-left',
    })
    return
  }
  try {
    sendNotification({
      title: 'Matrix Desktop',
      body,
      autoCancel: true,
    })
  } catch {
    // Ignore missing daemon.
  }
}

interface TimelineData {
  liveEvent?: boolean
}

let serviceClient: ReturnType<typeof getClient> = null
let activeRoomId = ''
let focused = true
let unlistenFocus: (() => void) | null = null
let unlistenAction: (() => void) | null = null
const unlisteners: (() => void)[] = []
const lastNotificationAt = new Map<string, number>()

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

function previewForEvent(event: MatrixEvent): string {
  if (event.isEncrypted() && event.isDecryptionFailure()) return 'پیام رمزنگاری‌شده'
  const content = event.getContent() as Record<string, unknown>
  const msgtype = typeof content.msgtype === 'string' ? content.msgtype : ''
  const body = typeof content.body === 'string' ? content.body.trim() : ''
  switch (msgtype) {
    case 'm.image':
      return 'تصویر'
    case 'm.audio':
      return 'پیام صوتی'
    case 'm.video':
      return 'ویدیو'
    case 'm.file':
      return 'فایل'
    case 'm.emote':
      return body ? `* ${body}` : 'پیام'
    default:
      return body || 'پیام جدید'
  }
}

function hasReadableMessageContent(event: MatrixEvent): boolean {
  // getClearContent() is null until decryption succeeds; getContent() may fall
  // back to the encrypted wire content or an SDK placeholder.
  const content = event.getClearContent() as Record<string, unknown> | null
  return !!content && (typeof content.msgtype === 'string' || typeof content.body === 'string')
}

function shouldNotify(event: MatrixEvent, room: Room, data?: TimelineData): boolean {
  if (data?.liveEvent === false) return false
  // Local echoes have no reliable sender until the server echo arrives; never
  // notify for an optimistic event (this is the common "notified myself" bug).
  if (event.status !== null) return false
  const me = getUserId()
  const sender = event.getSender()
  if (!me || !sender || sender === me) return false
  if (isOwnEvent(event.getId())) return false
  if (event.isRedacted()) return false
  if (event.getRelation?.()?.rel_type === 'm.replace') return false
  if (event.getType() !== 'm.room.message' && !event.isEncrypted()) return false
  // Do not send the generic "encrypted message" toast for an event that is
  // about to be decrypted: the decrypted event arrives milliseconds later and
  // the per-room throttle would suppress it, leaving the preview permanently
  // generic. Wait for the decrypted event (or a real failure).
  if (event.isEncrypted() && !event.isDecryptionFailure() && !hasReadableMessageContent(event)) {
    return false
  }
  if (room.getMyMembership() !== 'join') return false
  if (Date.now() - event.getTs() > 2 * 60 * 1000) return false
  if (room.roomId === activeRoomId && focused) return false
  return true
}

function notify(event: MatrixEvent, room: Room): void {
  if (!notificationsEnabled.value) return
  const sender = event.getSender() ?? ''
  const me = getUserId()
  if (!sender || !me || sender === me) return
  const unsigned = event.getUnsigned() as { transaction_id?: unknown } | undefined
  if (typeof unsigned?.transaction_id === 'string') return
  const now = Date.now()
  const previous = lastNotificationAt.get(room.roomId) ?? 0
  if (now - previous < 1500) return
  lastNotificationAt.set(room.roomId, now)

  const senderName = room.getMember(sender)?.name || sender
  const roomName = room.name || room.getCanonicalAlias() || 'Matrix'
  const body = notificationsPreview.value
    ? `${senderName}: ${previewForEvent(event).slice(0, 120)}`
    : `${senderName}: پیام جدید`
  const extra = {
    roomId: room.roomId,
    eventId: event.getId() ?? '',
  }

  // While the window is visible, an in-app toast is more reliable than the
  // desktop notification daemon and lets the user jump straight to the room.
  if (focused) {
    ElNotification({
      title: roomName,
      message: body,
      type: 'info',
      duration: 6000,
      position: 'bottom-left',
      onClick: () => {
        window.location.hash = `#/rooms/${encodeURIComponent(room.roomId)}`
      },
    })
    return
  }

  if (!notificationsGranted.value) return
  try {
    sendNotification({
      title: roomName,
      body,
      autoCancel: true,
      extra,
      // Linux accepts XDG theme sound names; other platforms ignore unknown names.
      sound: 'message-new-instant',
    })
  } catch {
    // A missing notification daemon must not break the app.
  }
}

function onTimeline(event: MatrixEvent, room?: Room, _toStart?: boolean, _removed?: boolean, data?: TimelineData) {
  if (!room || !shouldNotify(event, room, data)) return
  notify(event, room)
}

/**
 * Start notification delivery for the current client. Idempotent. The window
 * focus state is tracked so notifications only appear when the room is not
 * actively being read.
 */
export async function startNotifications(): Promise<void> {
  const client = getClient()
  if (!client || serviceClient === client) return
  if (!notificationsEnabled.value) return
  stopNotifications()
  serviceClient = client

  if (isTauri()) {
    await ensurePermission()
    try {
      const win = getCurrentWindow()
      focused = await win.isFocused().catch(() => document.hasFocus())
      unlistenFocus = await win.onFocusChanged(({ payload }) => {
        focused = payload
      })
    } catch {
      focused = document.hasFocus()
      addWindowFocusFallback()
    }

    try {
      const listener = await onAction(async (event) => {
        const extra = event.notification?.extra as { roomId?: unknown } | undefined
        try {
          const win = getCurrentWindow()
          await win.show()
          await win.unminimize()
          await win.setFocus()
        } catch {
          // Focus is best-effort.
        }
        if (typeof extra?.roomId === 'string' && extra.roomId) {
          window.location.hash = `#/rooms/${encodeURIComponent(extra.roomId)}`
        }
      })
      unlistenAction = () => listener.unregister()
    } catch {
      unlistenAction = null
    }
  } else {
    // Browser dev: in-app toasts still work; there is no OS notification IPC.
    focused = document.hasFocus()
    addWindowFocusFallback()
  }

  client.on(RoomEvent.Timeline, onTimeline)
  const onDecrypted = (event: MatrixEvent) => {
    const roomId = event.getRoomId()
    const room = roomId ? client.getRoom(roomId) : null
    if (room && shouldNotify(event, room, { liveEvent: true })) notify(event, room)
  }
  client.on(MatrixEventEvent.Decrypted, onDecrypted)
  unlisteners.push(() => client.off(RoomEvent.Timeline, onTimeline))
  unlisteners.push(() => client.off(MatrixEventEvent.Decrypted, onDecrypted))
}

function addWindowFocusFallback(): void {
  window.addEventListener('focus', onWindowFocus)
  window.addEventListener('blur', onWindowBlur)
  unlisteners.push(() => window.removeEventListener('focus', onWindowFocus))
  unlisteners.push(() => window.removeEventListener('blur', onWindowBlur))
}

export function stopNotifications(): void {
  unlistenFocus?.()
  unlistenFocus = null
  unlistenAction?.()
  unlistenAction = null
  for (const unlisten of unlisteners.splice(0)) {
    try {
      unlisten()
    } catch {
      // Ignore.
    }
  }
  serviceClient = null
  activeRoomId = ''
  lastNotificationAt.clear()
}

/** Called by the room timeline when opening/closing a room. */
export function setActiveRoom(roomId: string): void {
  activeRoomId = roomId
}

function onWindowFocus() {
  focused = true
}

function onWindowBlur() {
  focused = false
}
