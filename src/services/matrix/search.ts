// Glue between the Matrix timeline and the Rust local-search index.
//
// Only decrypted message bodies are indexed. The index lives in an encrypted
// SQLCipher database (see src-tauri/src/search.rs) and is wiped on logout.
// Messages that arrive while the app is open are indexed as they are decrypted;
// loaded history is indexed in batches.

import type { MatrixClient } from 'matrix-js-sdk'
import { MatrixEventEvent, RoomEvent, type MatrixEvent, type Room } from 'matrix-js-sdk'
import {
  clearSearchRoom,
  getSearchStats,
  indexSearchMessages,
  initSearch,
  resetSearch,
  searchLocal,
  type SearchableMessage,
  type SearchQueryOptions,
  type SearchResponse,
  type SearchStats,
} from '../localSearch'

export type {
  SearchableMessage,
  SearchHit,
  SearchQueryOptions,
  SearchResponse,
  SearchStats,
} from '../localSearch'
import {
  getEventMessage,
  getMessages,
  getClient,
  loadOlderMessages,
  type ChatMessage,
} from './client'

const indexed = new Map<string, string>()
let initialisedFor: MatrixClient | null = null
let initPromise: Promise<SearchStats> | null = null
const reindexTimers = new Map<string, ReturnType<typeof setTimeout>>()

const INDEXABLE_TYPES = new Set(['m.text', 'm.notice', 'm.emote', 'm.image', 'm.file', 'm.audio', 'm.video', 'm.sticker'])

function fingerprint(message: ChatMessage): string {
  return `${message.ts}|${message.edited ? 1 : 0}|${message.redacted ? 1 : 0}|${message.body}`
}

function toSearchable(message: ChatMessage): SearchableMessage | null {
  if (!message.eventId) return null // local echo; indexed after the remote echo
  if (!message.redacted) {
    if (message.decryptionFailed) return null
    if (!message.body.trim()) return null
    if (!INDEXABLE_TYPES.has(message.msgtype)) return null
  }
  return {
    eventId: message.eventId,
    roomId: message.roomId,
    sender: message.sender,
    senderName: message.senderName,
    ts: message.ts,
    body: message.body,
    msgtype: message.msgtype,
    edited: message.edited,
    redacted: message.redacted,
  }
}

/**
 * Index messages, skipping ones whose content has not changed since the last
 * call. Safe to call on every timeline refresh.
 */
export async function indexMessages(messages: ChatMessage[]): Promise<number> {
  if (!messages.length) return 0
  if (indexed.size > 50_000) indexed.clear()

  const pending: SearchableMessage[] = []
  for (const message of messages) {
    if (!message.eventId) continue
    const print = fingerprint(message)
    if (indexed.get(message.eventId) === print) continue
    const searchable = toSearchable(message)
    if (!searchable) continue
    indexed.set(message.eventId, print)
    pending.push(searchable)
  }
  if (!pending.length) return 0
  try {
    return await indexSearchMessages(pending)
  } catch (error) {
    // Remove fingerprints so the batch is retried on the next refresh.
    for (const item of pending) indexed.delete(item.eventId)
    throw error
  }
}

/** Index one event (used by the global listener). */
export async function indexEvent(roomId: string, eventId: string): Promise<void> {
  if (!roomId || !eventId) return
  const message = getEventMessage(roomId, eventId)
  if (message) await indexMessages([message])
}

export async function indexRoomMessages(roomId: string): Promise<number> {
  return indexMessages(getMessages(roomId))
}

function scheduleRoomReindex(roomId: string): void {
  if (reindexTimers.has(roomId)) return
  const timer = setTimeout(() => {
    reindexTimers.delete(roomId)
    indexRoomMessages(roomId).catch(() => undefined)
  }, 400)
  reindexTimers.set(roomId, timer)
}

function onTimeline(event: MatrixEvent, room?: Room): void {
  if (!room) return
  const eventId = event.getId()
  if (!eventId) return
  // An edit event points at the original event, whose content the SDK already
  // replaced. Reindex the original, not the "* new text" edit event.
  const relation = event.getRelation?.()
  if (relation?.rel_type === 'm.replace' && relation.event_id) {
    indexEvent(room.roomId, relation.event_id).catch(() => undefined)
    return
  }
  if (event.getType() === 'm.room.message' || event.isEncrypted()) {
    indexEvent(room.roomId, eventId).catch(() => undefined)
  }
}

function attachIndexer(client: MatrixClient): void {
  client.on(RoomEvent.Timeline, onTimeline)
  client.on(MatrixEventEvent.Decrypted, (event: MatrixEvent) => {
    const roomId = event.getRoomId()
    const eventId = event.getId()
    if (roomId && eventId) indexEvent(roomId, eventId).catch(() => undefined)
  })
  client.on(RoomEvent.Redaction, (event: MatrixEvent, room: Room) => {
    const redactedId = event.getContent().redacts
    if (typeof redactedId === 'string') indexEvent(room.roomId, redactedId).catch(() => undefined)
  })
  client.on(RoomEvent.MyMembership, (room: Room, membership: string) => {
    // Leaving/being banned removes the room's plaintext from the local index.
    if (membership === 'leave' || membership === 'ban') {
      clearSearchRoom(room.roomId).catch(() => undefined)
    }
  })
  client.on(RoomEvent.Name, (_room: Room) => {
    // Room renames do not change message bodies; nothing to reindex.
  })
}

async function indexLoadedRooms(): Promise<void> {
  const client = getClient()
  if (!client) return
  for (const room of client.getRooms()) {
    if (room.getMyMembership() !== 'join') continue
    try {
      await indexRoomMessages(room.roomId)
    } catch {
      // A single room failure must not block the app.
    }
  }
}

/**
 * Open the encrypted index and start indexing live events. Idempotent.
 */
export async function initSearchIndex(): Promise<SearchStats> {
  const client = getClient()
  if (!client) throw new Error('ابتدا وارد شوید.')
  if (initialisedFor === client && initPromise) return initPromise

  initialisedFor = client
  initPromise = (async () => {
    const stats = await initSearch()
    attachIndexer(client)
    await indexLoadedRooms()
    return stats
  })()
  try {
    return await initPromise
  } catch (error) {
    initialisedFor = null
    initPromise = null
    throw error
  }
}

/**
 * Paginate some history and index it. Used by the room menu ("index history");
 * bounded so it cannot monopolise the UI on a huge room.
 */
export async function indexRoomHistory(
  roomId: string,
  maxMessages = 500,
  onProgress?: (count: number) => void,
): Promise<number> {
  const limit = Math.min(Math.max(maxMessages, 1), 2000)
  let indexedCount = 0
  for (let round = 0; round < 50; round++) {
    indexedCount = getMessages(roomId).length
    await indexRoomMessages(roomId)
    onProgress?.(Math.min(indexedCount, limit))
    if (indexedCount >= limit) break
    const more = await loadOlderMessages(roomId, 100)
    if (!more) break
  }
  await indexRoomMessages(roomId)
  return getMessages(roomId).length
}

export async function runLocalSearch(
  query: string,
  options: SearchQueryOptions = {},
): Promise<SearchResponse> {
  return searchLocal(query, options)
}

export async function getLocalSearchStats(): Promise<SearchStats> {
  return getSearchStats()
}

export function clearIndexedFingerprints(): void {
  indexed.clear()
  for (const timer of reindexTimers.values()) clearTimeout(timer)
  reindexTimers.clear()
}

/** Logout: wipe the database + key and in-memory bookkeeping. */
export async function resetSearchIndex(): Promise<void> {
  clearIndexedFingerprints()
  initialisedFor = null
  initPromise = null
  await resetSearch()
}
