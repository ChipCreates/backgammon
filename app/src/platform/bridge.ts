/**
 * Platform capability seam.
 *
 * The UI talks to platform features only through this interface. The web
 * implementation lives here (localStorage); the Tauri implementation replaces
 * only the storage adapter with SQLite and reuses the browser capabilities.
 */

/** Fired when a background native write fails, so the UI can warn the user. */
export const STORAGE_ERROR_EVENT = 'tabula:storage-error';

export interface StorageAdapter {
  /** False when no persistent backing exists (e.g. node test env). */
  readonly available: boolean;
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  /** Resolve once queued writes have reached the backing store (async adapters). */
  flush?(): Promise<void>;
}

export interface HapticsAdapter {
  readonly supported: boolean;
  /** Returns false when unsupported or refused. */
  vibrate(pattern: number | number[]): boolean;
}

export interface SharePayload {
  title?: string;
  text?: string;
  url?: string;
}

export interface ShareAdapter {
  readonly supported: boolean;
  /** Resolves false on user dismissal or failure. */
  share(payload: SharePayload): Promise<boolean>;
}

export type DeepLinkHandler = (url: string) => void;

export interface DeepLinkAdapter {
  readonly supported: boolean;
  /** Subscribe; returns an unsubscribe function. */
  onDeepLink(handler: DeepLinkHandler): () => void;
}

export interface NotificationsAdapter {
  readonly supported: boolean;
  requestPermission(): Promise<boolean>;
  show(title: string, body?: string): Promise<boolean>;
}

export interface PlatformBridge {
  readonly storage: StorageAdapter;
  readonly haptics: HapticsAdapter;
  readonly share: ShareAdapter;
  readonly deepLinks: DeepLinkAdapter;
  readonly notifications: NotificationsAdapter;
}

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

/**
 * Web implementation. Storage falls back to an in-memory map when
 * localStorage is unavailable (e.g. node-based tests); capability flags stay
 * honest — nothing reports support the platform does not have.
 */
export function createWebBridge(): PlatformBridge {
  const memory = new Map<string, string>();
  const useLocal = hasLocalStorage();
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;

  const storage: StorageAdapter = {
    available: useLocal,
    get(key) {
      return useLocal ? localStorage.getItem(key) : (memory.get(key) ?? null);
    },
    set(key, value) {
      if (useLocal) {
        localStorage.setItem(key, value);
      } else {
        memory.set(key, value);
      }
    },
    remove(key) {
      if (useLocal) {
        localStorage.removeItem(key);
      } else {
        memory.delete(key);
      }
    },
  };

  const haptics: HapticsAdapter = {
    supported: typeof nav?.vibrate === 'function',
    vibrate(pattern) {
      return nav?.vibrate ? nav.vibrate(pattern) : false;
    },
  };

  const share: ShareAdapter = {
    supported: typeof nav?.share === 'function',
    async share(payload) {
      if (!nav?.share) {
        return false;
      }
      try {
        await nav.share(payload);
        return true;
      } catch {
        return false;
      }
    },
  };

  // Minimal deep-link surface: a ?deep_link= query param at startup and on
  // popstate. Real scheme/intent handling belongs to the native adapters.
  const handlers = new Set<DeepLinkHandler>();
  const readParam = () => {
    if (typeof window === 'undefined') {
      return;
    }
    const link = new URL(window.location.href).searchParams.get('deep_link');
    if (link !== null) {
      for (const handler of handlers) {
        handler(link);
      }
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('popstate', readParam);
    queueMicrotask(readParam);
  }

  const deepLinks: DeepLinkAdapter = {
    supported: typeof window !== 'undefined',
    onDeepLink(handler) {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
  };

  const notifications: NotificationsAdapter = {
    supported:
      typeof window !== 'undefined' && typeof Notification !== 'undefined',
    async requestPermission() {
      if (typeof Notification === 'undefined') {
        return false;
      }
      const result = await Notification.requestPermission();
      return result === 'granted';
    },
    async show(title, body) {
      if (
        typeof Notification === 'undefined' ||
        Notification.permission !== 'granted'
      ) {
        return false;
      }
      new Notification(title, body !== undefined ? { body } : undefined);
      return true;
    },
  };

  return { storage, haptics, share, deepLinks, notifications };
}
