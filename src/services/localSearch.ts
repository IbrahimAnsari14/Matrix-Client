import { invoke } from '@tauri-apps/api/core'
import { isBrowserDev, isTauriRuntime } from './runtime'

// Bridge to src-tauri/src/search.rs. The database key never leaves Rust.

export interface SearchableMessage {
  eventId: string
  roomId: string
  sender: string
  senderName?: string | null
  ts: number
  body: string
  msgtype: string
  edited: boolean
  redacted: boolean
}

export interface SearchHit {
  eventId: string
  roomId: string
  sender: string
  senderName: string | null
  ts: number
  body: string
  snippet: string
  score: number
}

export interface SearchResponse {
  hits: SearchHit[]
  total: number
  tookMs: number
}

export interface SearchStats {
  messages: number
  rooms: number
  dbBytes: number
  initialized: boolean
}

export interface SearchQueryOptions {
  limit?: number
  offset?: number
  roomId?: string | null
}

function message(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return `${fallback}: ${error.message}`
  if (typeof error === 'string' && error) return `${fallback}: ${error}`
  return fallback
}

export async function initSearch(): Promise<SearchStats> {
  if (!isTauriRuntime()) {
    if (!isBrowserDev()) throw new Error('جستجوی محلی فقط در برنامه‌ی دسکتاپ در دسترس است.')
    return { messages: 0, rooms: 0, dbBytes: 0, initialized: true }
  }
  try {
    return await invoke<SearchStats>('search_init')
  } catch (error) {
    throw new Error(message(error, 'راه‌اندازی جستجوی محلی ناموفق بود'))
  }
}

export async function indexSearchMessages(messages: SearchableMessage[]): Promise<number> {
  if (!messages.length) return 0
  if (!isTauriRuntime()) return isBrowserDev() ? messages.length : 0
  try {
    return await invoke<number>('search_index', { messages })
  } catch (error) {
    throw new Error(message(error, 'ایندکس پیام‌ها ناموفق بود'))
  }
}

export async function searchLocal(
  query: string,
  options: SearchQueryOptions = {},
): Promise<SearchResponse> {
  if (!isTauriRuntime()) {
    return { hits: [], total: 0, tookMs: 0 }
  }
  try {
    return await invoke<SearchResponse>('search_query', {
      query,
      limit: options.limit ?? 30,
      offset: options.offset ?? 0,
      roomId: options.roomId ?? null,
    })
  } catch (error) {
    throw new Error(message(error, 'جستجو ناموفق بود'))
  }
}

export async function clearSearchRoom(roomId: string): Promise<number> {
  if (!isTauriRuntime()) return 0
  try {
    return await invoke<number>('search_clear_room', { roomId })
  } catch (error) {
    throw new Error(message(error, 'پاک‌سازی ایندکس اتاق ناموفق بود'))
  }
}

export async function clearSearch(): Promise<number> {
  if (!isTauriRuntime()) return 0
  try {
    return await invoke<number>('search_clear')
  } catch (error) {
    throw new Error(message(error, 'پاک‌سازی ایندکس ناموفق بود'))
  }
}

export async function getSearchStats(): Promise<SearchStats> {
  if (!isTauriRuntime()) {
    return { messages: 0, rooms: 0, dbBytes: 0, initialized: false }
  }
  try {
    return await invoke<SearchStats>('search_stats')
  } catch (error) {
    throw new Error(message(error, 'خواندن وضعیت ایندکس ناموفق بود'))
  }
}

export async function resetSearch(): Promise<void> {
  if (!isTauriRuntime()) return
  try {
    await invoke('search_reset')
  } catch (error) {
    throw new Error(message(error, 'حذف پایگاه‌داده‌ی جستجو ناموفق بود'))
  }
}
