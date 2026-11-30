import { invoke } from '@tauri-apps/api/core'
import { isTauriRuntime } from './runtime'

/**
 * Save an encrypted export through the Rust command so it ends up in the
 * user's Downloads directory even when WebKit does not handle blob downloads.
 * Returns the saved path, or null in a normal browser (the caller falls back to
 * an anchor download).
 */
export async function saveExportFile(filename: string, content: string): Promise<string | null> {
  if (!isTauriRuntime()) return null
  return invoke<string>('save_export_file', { filename, content })
}
