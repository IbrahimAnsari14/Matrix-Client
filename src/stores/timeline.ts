import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  editMessage,
  getMessages,
  getRoomDetails,
  getTypingUsers,
  indexRoomMessages,
  loadOlderMessages,
  markRoomRead,
  redactMessage,
  sendMessage,
  setActiveRoom,
  setTyping,
  subscribeToRoom,
  type ChatMessage,
  type RoomDetails,
} from '../services/matrix'

export const useTimelineStore = defineStore('timeline', () => {
  const roomId = ref('')
  const details = ref<RoomDetails | null>(null)
  const messages = ref<ChatMessage[]>([])
  const typingUsers = ref<string[]>([])
  const error = ref('')
  const loading = ref(false)
  const sending = ref(false)
  const loadingOlder = ref(false)
  const canLoadOlder = ref(true)
  const focusEventId = ref('')
  let unsubscribe: (() => void) | null = null
  let typingTimer: ReturnType<typeof setTimeout> | null = null
  let typingActive = false

  const roomName = () => details.value?.name || roomId.value

  function refresh() {
    if (!roomId.value) return
    try {
      messages.value = getMessages(roomId.value)
      typingUsers.value = getTypingUsers(roomId.value)
      error.value = ''
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'خواندن پیام‌های اتاق ناموفق بود.'
    }
    // Index in the background; search must never delay rendering.
    indexRoomMessages(roomId.value).catch(() => undefined)
  }

  function open(id: string) {
    if (roomId.value === id && details.value) {
      refresh()
      return
    }
    close()
    roomId.value = id
    setActiveRoom(id)
    loading.value = true
    try {
      details.value = getRoomDetails(id)
      refresh()
      unsubscribe = subscribeToRoom(id, refresh)
      markRoomRead(id).catch(() => undefined)
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'باز کردن اتاق ناموفق بود.'
    } finally {
      loading.value = false
    }
  }

  function reloadDetails() {
    if (!roomId.value) return
    try {
      details.value = getRoomDetails(roomId.value)
    } catch {
      // Room may have been left.
    }
  }

  async function loadOlder(): Promise<void> {
    if (!roomId.value || loadingOlder.value || !canLoadOlder.value) return
    loadingOlder.value = true
    try {
      canLoadOlder.value = await loadOlderMessages(roomId.value, 30)
      refresh()
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'بارگذاری پیام‌های قدیمی ناموفق بود.'
    } finally {
      loadingOlder.value = false
    }
  }

  function close() {
    unsubscribe?.()
    unsubscribe = null
    if (typingTimer) clearTimeout(typingTimer)
    typingTimer = null
    if (typingActive && roomId.value) setTyping(roomId.value, false).catch(() => undefined)
    typingActive = false
    roomId.value = ''
    setActiveRoom('')
    details.value = null
    messages.value = []
    typingUsers.value = []
    error.value = ''
    loading.value = false
    sending.value = false
    loadingOlder.value = false
    canLoadOlder.value = true
    focusEventId.value = ''
  }

  async function send(text: string): Promise<boolean> {
    if (!roomId.value || !text.trim()) return false
    error.value = ''
    sending.value = true
    typingTimer && clearTimeout(typingTimer)
    typingTimer = null
    if (typingActive) {
      typingActive = false
      setTyping(roomId.value, false).catch(() => undefined)
    }
    try {
      await sendMessage(roomId.value, text)
      refresh()
      markRoomRead(roomId.value).catch(() => undefined)
      return true
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'ارسال پیام ناموفق بود.'
      return false
    } finally {
      sending.value = false
    }
  }

  async function edit(eventId: string, text: string): Promise<boolean> {
    if (!roomId.value) return false
    try {
      await editMessage(roomId.value, eventId, text)
      refresh()
      return true
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'ویرایش پیام ناموفق بود.'
      return false
    }
  }

  async function redact(eventId: string): Promise<boolean> {
    if (!roomId.value) return false
    try {
      await redactMessage(roomId.value, eventId)
      refresh()
      return true
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'حذف پیام ناموفق بود.'
      return false
    }
  }

  function notifyTyping() {
    if (!roomId.value) return
    if (!typingActive) {
      typingActive = true
      setTyping(roomId.value, true).catch(() => undefined)
    }
    if (typingTimer) clearTimeout(typingTimer)
    typingTimer = setTimeout(() => {
      typingActive = false
      if (roomId.value) setTyping(roomId.value, false).catch(() => undefined)
    }, 4000)
  }

  function markRead() {
    if (roomId.value) markRoomRead(roomId.value).catch(() => undefined)
  }

  function clearError() {
    error.value = ''
  }

  return {
    roomId,
    details,
    messages,
    typingUsers,
    error,
    loading,
    sending,
    loadingOlder,
    canLoadOlder,
    focusEventId,
    roomName,
    open,
    close,
    refresh,
    reloadDetails,
    loadOlder,
    send,
    edit,
    redact,
    notifyTyping,
    markRead,
    clearError,
  }
})
