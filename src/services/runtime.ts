// Runtime detection for the Tauri desktop shell.
//
// The Vite dev server can also be opened in a normal browser for UI work. In
// that mode there is no keychain/search IPC, so the service bridges fall back to
// an in-memory/dev no-op. Production builds always run inside Tauri and never
// use these fallbacks.

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export function isBrowserDev(): boolean {
  return !isTauriRuntime() && import.meta.env.DEV
}
