import { createWebBridge, type PlatformBridge } from './bridge';
import { createTauriBridge } from './tauriBridge';

/** True inside the Tauri WebView; false in a regular browser or Node tests. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Choose the storage backend before the app mounts:
 * - Tauri (Linux desktop): SQLite via native commands.
 * - Web: the existing localStorage bridge, unchanged.
 */
export async function createPlatformBridge(): Promise<PlatformBridge> {
  return isTauriRuntime() ? createTauriBridge() : createWebBridge();
}
