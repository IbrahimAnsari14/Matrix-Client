import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  discoverHomeserver,
  initials,
  isSafeLink,
  matrixErrorMessage,
  normalizeHomeserverUrl,
  parseHighlightedSnippet,
  truncate,
} from './util'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('normalizeHomeserverUrl', () => {
  it('adds https, keeps only the origin and drops paths', () => {
    expect(normalizeHomeserverUrl('matrix.example.org')).toBe('https://matrix.example.org')
    expect(normalizeHomeserverUrl('https://matrix.example.org/client/')).toBe(
      'https://matrix.example.org',
    )
    expect(normalizeHomeserverUrl('  https://matrix.example.org:8448  ')).toBe(
      'https://matrix.example.org:8448',
    )
  })

  it('allows http only for loopback', () => {
    expect(normalizeHomeserverUrl('http://localhost:8008')).toBe('http://localhost:8008')
    expect(normalizeHomeserverUrl('http://127.0.0.1:8008')).toBe('http://127.0.0.1:8008')
    expect(() => normalizeHomeserverUrl('http://matrix.example.org')).toThrow()
    expect(() => normalizeHomeserverUrl('ftp://matrix.example.org')).toThrow()
  })

  it('rejects empty values and embedded credentials', () => {
    expect(() => normalizeHomeserverUrl('   ')).toThrow()
    expect(() => normalizeHomeserverUrl('https://user:pass@example.org')).toThrow()
  })
})

describe('matrixErrorMessage', () => {
  it('maps common Matrix error codes', () => {
    expect(matrixErrorMessage({ errcode: 'M_FORBIDDEN' }, 'fallback')).toContain('نادرست')
    expect(matrixErrorMessage({ errcode: 'M_UNKNOWN_TOKEN' }, 'fallback')).toContain('منقضی')
    expect(matrixErrorMessage({ errcode: 'M_LIMIT_EXCEEDED' }, 'fallback')).toContain('زیاد')
    expect(matrixErrorMessage({ httpStatus: 500 }, 'fallback')).toContain('سرور')
    expect(matrixErrorMessage({}, 'fallback')).toBe('fallback')
  })
})

describe('discoverHomeserver', () => {
  it('uses the base_url from well-known', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ 'm.homeserver': { base_url: 'https://matrix.example.org' } }),
      })),
    )
    await expect(discoverHomeserver('example.org')).resolves.toBe('https://matrix.example.org')
  })

  it('falls back to the entered server when well-known is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down')
      }),
    )
    await expect(discoverHomeserver('https://matrix.example.org')).resolves.toBe(
      'https://matrix.example.org',
    )
  })
})

describe('snippet parser', () => {
  it('splits marker segments without interpreting HTML', () => {
    expect(parseHighlightedSnippet('سلام <mark>دنیا</mark>!')).toEqual([
      { text: 'سلام ', marked: false },
      { text: 'دنیا', marked: true },
      { text: '!', marked: false },
    ])
  })

  it('handles plain and unclosed snippets', () => {
    expect(parseHighlightedSnippet('plain')).toEqual([{ text: 'plain', marked: false }])
    expect(parseHighlightedSnippet('x <mark>y')).toEqual([
      { text: 'x ', marked: false },
      { text: 'y', marked: true },
    ])
  })
})

describe('small formatting helpers', () => {
  it('makes initials and truncates', () => {
    expect(initials('@alice:example.org')).toBe('A')
    expect(initials('John Doe')).toBe('JD')
    expect(truncate('a'.repeat(20), 10)).toHaveLength(10)
  })

  it('only allows safe link protocols', () => {
    expect(isSafeLink('https://example.org')).toBe(true)
    expect(isSafeLink('mailto:a@example.org')).toBe(true)
    expect(isSafeLink('javascript:alert(1)')).toBe(false)
    expect(isSafeLink('data:text/html,<script>alert(1)</script>')).toBe(false)
  })
})
