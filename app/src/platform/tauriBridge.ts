/**
 * Tauri-only bridge: the same PlatformBridge as the web, with local stores
 * backed by SQLite through the shell's IPC commands. Web builds never import
 * this path at runtime and keep using localStorage.
 */
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  createWebBridge,
  STORAGE_ERROR_EVENT,
  type PlatformBridge,
  type StorageAdapter,
} from './bridge';

/** IPC surface needed by the SQLite adapter (injectable for tests). */
export interface SqliteBackend {
  snapshot(): Promise<Record<string, string>>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** The subset of a Tauri window needed to flush before closing. */
export interface CloseableWindow {
  onCloseRequested(handler: (event: { preventDefault(): void }) => void | Promise<void>): Promise<unknown>;
  destroy(): Promise<void>;
}

export interface SqliteStorageOptions {
  /**
   * Import app data left in the WebView's localStorage by pre-SQLite native
   * builds, but only when the database is empty. Web builds never set this.
   */
  importWebviewLocalStorage?: boolean;
  /** Called when a queued background write fails. */
  onWriteError?: (error: unknown) => void;
}

const WEBVIEW_DATA_PREFIXES = ['tabula.', 'tavla3d.'] as const;

function readWebviewLocalStorage(): Array<[string, string]> {
  if (typeof localStorage === 'undefined') {
    return [];
  }
  const entries: Array<[string, string]> = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key === null) {
        continue;
      }
      if (!WEBVIEW_DATA_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        continue;
      }
      const value = localStorage.getItem(key);
      if (value !== null) {
        entries.push([key, value]);
      }
    }
  } catch {
    // localStorage can be unavailable; there is nothing to migrate.
  }
  return entries;
}

async function importWebviewLocalStorage(
  backend: SqliteBackend,
  snapshot: Record<string, string>,
): Promise<Record<string, string>> {
  if (Object.keys(snapshot).length > 0) {
    return snapshot;
  }
  const entries = readWebviewLocalStorage();
  if (entries.length === 0) {
    return snapshot;
  }
  const next: Record<string, string> = { ...snapshot };
  for (const [key, value] of entries) {
    await backend.set(key, value);
    next[key] = value;
  }
  // Only remove the WebView copy after every row was written successfully.
  for (const [key] of entries) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Best-effort cleanup; the SQLite rows are already durable.
    }
  }
  return next;
}

/**
 * Build a synchronous StorageAdapter backed by asynchronous SQLite IPC.
 *
 * `get` reads the in-memory snapshot loaded at startup; `set`/`remove` update
 * that snapshot immediately and queue the IPC write in order. `flush` resolves
 * once the queue has drained (including after a failed write is reported).
 */
export async function createSqliteStorage(
  backend: SqliteBackend,
  options: SqliteStorageOptions = {},
): Promise<StorageAdapter> {
  let snapshot = await backend.snapshot();
  if (options.importWebviewLocalStorage === true) {
    snapshot = await importWebviewLocalStorage(backend, snapshot);
  }
  const memory = new Map<string, string>(Object.entries(snapshot));
  let queue: Promise<void> = Promise.resolve();

  const enqueue = (operation: () => Promise<void>): void => {
    queue = queue.then(operation).catch((error: unknown) => {
      options.onWriteError?.(error);
    });
  };

  return {
    available: true,
    get(key) {
      return memory.get(key) ?? null;
    },
    set(key, value) {
      memory.set(key, value);
      enqueue(() => backend.set(key, value));
    },
    remove(key) {
      memory.delete(key);
      enqueue(() => backend.remove(key));
    },
    flush() {
      return queue;
    },
  };
}

function tauriBackend(): SqliteBackend {
  return {
    snapshot: () => invoke<Record<string, string>>('storage_snapshot'),
    set: (key, value) => invoke<void>('storage_set', { key, value }),
    remove: (key) => invoke<void>('storage_remove', { key }),
  };
}

/**
 * Intercept the native window close, wait for every queued SQLite write to
 * finish, then destroy the window. Without this, closing immediately after a
 * move could drop the last write that was still in flight.
 */
export async function installCloseFlush(
  storage: Pick<StorageAdapter, 'flush'>,
  window: CloseableWindow,
): Promise<void> {
  await window.onCloseRequested(async (event) => {
    event.preventDefault();
    try {
      await storage.flush?.();
    } finally {
      await window.destroy();
    }
  });
}

function reportWriteError(error: unknown): void {
  if (typeof window === 'undefined') {
    return;
  }
  const detail = error instanceof Error ? error.message : String(error);
  window.dispatchEvent(new CustomEvent<string>(STORAGE_ERROR_EVENT, { detail }));
}

/** Native shell bridge: browser capabilities + SQLite-backed storage. */
export async function createTauriBridge(): Promise<PlatformBridge> {
  const web = createWebBridge();
  const storage = await createSqliteStorage(tauriBackend(), {
    importWebviewLocalStorage: true,
    onWriteError: reportWriteError,
  });
  await installCloseFlush(storage, getCurrentWindow());
  return { ...web, storage };
}
