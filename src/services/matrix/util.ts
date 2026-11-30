// Small, UI-agnostic helpers shared by the Matrix service and the views.
// This module must stay free of Tauri and matrix-js-sdk imports so it can be
// unit-tested in plain Node.

export function isLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost')
}

/**
 * Validate and canonicalise a homeserver URL.
 *
 * Remote homeservers must use HTTPS. Plain HTTP is accepted only for loopback
 * addresses, which is what a local Synapse development server uses.
 */
export function normalizeHomeserverUrl(input: string): string {
  const raw = input.trim()
  if (!raw) throw new Error('آدرس هوم‌سرور را وارد کنید.')

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new Error('آدرس هوم‌سرور معتبر نیست.')
  }

  if (url.username || url.password) {
    throw new Error('آدرس هوم‌سرور نباید نام کاربری یا گذرواژه داشته باشد.')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalHost(url.hostname))) {
    throw new Error('فقط HTTPS مجاز است (HTTP تنها برای localhost).')
  }
  return url.origin
}

/**
 * Resolve a user-entered homeserver through `/.well-known/matrix/client`.
 * Falls back to the entered URL when discovery is unavailable. Synapse serves
 * this file by default; it is what lets users type `example.org` instead of
 * `https://matrix.example.org`.
 */
export async function discoverHomeserver(input: string): Promise<string> {
  const base = normalizeHomeserverUrl(input)
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    const response = await fetch(`${base}/.well-known/matrix/client`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer))
    if (!response.ok) return base
    const data = (await response.json()) as { 'm.homeserver'?: { base_url?: unknown } }
    const discovered = data['m.homeserver']?.base_url
    if (typeof discovered !== 'string') return base
    return normalizeHomeserverUrl(discovered)
  } catch {
    return base
  }
}

export interface MatrixLikeError {
  errcode?: string
  error?: string
  message?: string
  httpStatus?: number
}

/** Map homeserver errors to short Persian messages without leaking raw details. */
export function matrixErrorMessage(error: unknown, fallback: string): string {
  const err = (error ?? {}) as MatrixLikeError
  switch (err.errcode) {
    case 'M_FORBIDDEN':
      return 'نام کاربری یا گذرواژه نادرست است.'
    case 'M_USER_DEACTIVATED':
      return 'این حساب غیرفعال شده است.'
    case 'M_UNKNOWN_TOKEN':
    case 'M_MISSING_TOKEN':
      return 'نشست شما منقضی شده است. دوباره وارد شوید.'
    case 'M_LIMIT_EXCEEDED':
      return 'درخواست‌ها زیاد بود. کمی صبر کنید و دوباره تلاش کنید.'
    case 'M_NOT_FOUND':
      return 'موردی با این شناسه پیدا نشد.'
    case 'M_UNRECOGNIZED':
    case 'M_UNKNOWN':
      return 'سرور این درخواست را پشتیبانی نمی‌کند.'
    case 'M_INVALID_PARAM':
    case 'M_MISSING_PARAM':
    case 'M_BAD_JSON':
      return 'داده‌های ارسالی معتبر نیستند.'
    case 'M_RESOURCE_LIMIT_EXCEEDED':
      return 'محدودیت منابع سرور مانع انجام عملیات شد.'
    case 'M_CONSENT_NOT_GIVEN':
      return 'ابتدا باید قوانین سرور را بپذیرید.'
    case 'M_UNKNOWN_POS':
      return 'نقطه‌ی همگام‌سازی نامعتبر است. برنامه را دوباره باز کنید.'
  }

  if (err.httpStatus === 401) return 'نشست شما منقضی شده است. دوباره وارد شوید.'
  if (err.httpStatus === 403) return 'اجازه‌ی انجام این عملیات را ندارید.'
  if (err.httpStatus === 404) return 'سرور یا منبع درخواستی پیدا نشد.'
  if (err.httpStatus === 429) return 'درخواست‌ها زیاد بود. کمی صبر کنید.'
  if (typeof err.httpStatus === 'number' && err.httpStatus >= 500) {
    return 'سرور با خطا مواجه شد. بعداً دوباره تلاش کنید.'
  }

  const message = err.message ?? err.error
  if (message && /failed to fetch|network|load failed|networkerror/i.test(message)) {
    return 'اتصال به هوم‌سرور برقرار نشد. آدرس و شبکه را بررسی کنید.'
  }
  return message || fallback
}

export function isAuthError(error: unknown): boolean {
  const err = (error ?? {}) as MatrixLikeError
  return err.errcode === 'M_UNKNOWN_TOKEN' || err.errcode === 'M_MISSING_TOKEN' || err.httpStatus === 401
}

export function formatTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts))
  } catch {
    return new Date(ts).toLocaleTimeString()
  }
}

export function formatDateTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(ts))
  } catch {
    return new Date(ts).toLocaleString()
  }
}

export function formatDay(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'full' }).format(new Date(ts))
  } catch {
    return new Date(ts).toLocaleDateString()
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '۰'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(value)} ${units[unit]}`
}

export function truncate(text: string, max = 90): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

export function initials(name: string, fallback = '?'): string {
  const clean = name.replace(/^@/, '').split(':')[0].trim()
  if (!clean) return fallback
  const parts = clean.split(/[\s._-]+/).filter(Boolean)
  const first = parts[0]?.[0] ?? ''
  const second = parts.length > 1 ? parts[parts.length - 1][0] : ''
  return `${first}${second}`.toUpperCase() || fallback
}

/** Deterministic avatar colour, so the same room/user keeps the same colour. */
export function colorForName(name: string): string {
  // Muted emerald/graphite/bronze palette so fallback avatars belong to the
  // obsidian theme instead of introducing random saturated colors.
  const palette = ['#244a3c', '#315247', '#1f3a32', '#3d5a4b', '#5a4a2f', '#6b5b3a', '#4a3c2a', '#7a6540']
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return palette[hash % palette.length]
}

/** Only http(s) links and mailto are opened. `javascript:` and data URLs are rejected. */
export function isSafeLink(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:'
  } catch {
    return false
  }
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Parse the `<mark>…</mark>` markers produced by SQLite's snippet(). */
export function parseHighlightedSnippet(snippet: string): { text: string; marked: boolean }[] {
  const parts: { text: string; marked: boolean }[] = []
  let index = 0
  while (index < snippet.length) {
    const open = snippet.indexOf('<mark>', index)
    if (open === -1) {
      if (index < snippet.length) parts.push({ text: snippet.slice(index), marked: false })
      break
    }
    if (open > index) parts.push({ text: snippet.slice(index, open), marked: false })
    const close = snippet.indexOf('</mark>', open + 6)
    if (close === -1) {
      parts.push({ text: snippet.slice(open + 6), marked: true })
      break
    }
    parts.push({ text: snippet.slice(open + 6, close), marked: true })
    index = close + 7
  }
  return parts
}
