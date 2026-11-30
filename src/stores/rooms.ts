import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  createRoom,
  forgetRoom,
  getLastSearchError,
  isSessionAuthError,
  joinRoom,
  leaveRoom,
  listRooms,
  onRoomsChange,
  startSync,
  type CreateRoomOptions,
  type RoomSummary,
} from '../services/matrix'

export type RoomFilter = 'all' | 'unread' | 'invites'

export const useRoomsStore = defineStore('rooms', () => {
  const rooms = ref<RoomSummary[]>([])
  const syncing = ref(false)
  const loading = ref(false)
  const error = ref('')
  const authExpired = ref(false)
  const filter = ref<RoomFilter>('all')
  const searchError = ref('')
  const busyRoom = ref('')
  let unsubscribe: (() => void) | null = null
  let loadPromise: Promise<void> | null = null

  const unreadTotal = computed(() =>
    rooms.value.reduce((sum, room) => sum + (room.isInvite ? 0 : room.unread), 0),
  )
  const inviteCount = computed(() => rooms.value.filter((room) => room.isInvite).length)
  const filteredRooms = computed(() => {
    if (filter.value === 'invites') return rooms.value.filter((room) => room.isInvite)
    if (filter.value === 'unread') return rooms.value.filter((room) => room.unread > 0 && !room.isInvite)
    return rooms.value
  })

  function refresh() {
    try {
      rooms.value = listRooms()
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'خواندن فهرست اتاق‌ها ناموفق بود.'
    }
  }

  async function load(): Promise<void> {
    if (loadPromise) return loadPromise
    loadPromise = (async () => {
      loading.value = true
      syncing.value = true
      error.value = ''
      authExpired.value = false
      try {
        await startSync()
        refresh()
        searchError.value = getLastSearchError()
        if (!unsubscribe) unsubscribe = onRoomsChange(refresh)
      } catch (e) {
        if (isSessionAuthError(e)) {
          authExpired.value = true
          error.value = 'نشست شما منقضی شده است. دوباره وارد شوید.'
        } else {
          error.value = e instanceof Error ? e.message : 'خطای نامشخص در همگام‌سازی.'
        }
      } finally {
        loading.value = false
        syncing.value = false
        loadPromise = null
      }
    })()
    return loadPromise
  }

  async function reload() {
    await load()
    refresh()
  }

  async function create(options: CreateRoomOptions): Promise<string> {
    const roomId = await createRoom(options)
    refresh()
    return roomId
  }

  async function join(roomIdOrAlias: string): Promise<string> {
    const roomId = await joinRoom(roomIdOrAlias)
    refresh()
    return roomId
  }

  async function leave(roomId: string): Promise<void> {
    busyRoom.value = roomId
    try {
      await leaveRoom(roomId)
      refresh()
    } finally {
      busyRoom.value = ''
    }
  }

  async function forget(roomId: string): Promise<void> {
    busyRoom.value = roomId
    try {
      await forgetRoom(roomId)
      refresh()
    } finally {
      busyRoom.value = ''
    }
  }

  function stop() {
    unsubscribe?.()
    unsubscribe = null
  }

  function clear() {
    stop()
    rooms.value = []
    syncing.value = false
    loading.value = false
    error.value = ''
    authExpired.value = false
    filter.value = 'all'
    searchError.value = ''
    busyRoom.value = ''
    loadPromise = null
  }

  return {
    rooms,
    syncing,
    loading,
    error,
    authExpired,
    filter,
    searchError,
    busyRoom,
    unreadTotal,
    inviteCount,
    filteredRooms,
    load,
    reload,
    refresh,
    create,
    join,
    leave,
    forget,
    stop,
    clear,
    clearError: () => (error.value = ''),
  }
})
