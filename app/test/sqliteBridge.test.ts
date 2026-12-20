import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSqliteStorage,
  installCloseFlush,
  type CloseableWindow,
  type SqliteBackend,
} from '../src/platform/tauriBridge';

class FakeBackend implements SqliteBackend {
  rows = new Map<string, string>();
  writes: string[] = [];
  failSet = false;

  async snapshot(): Promise<Record<string, string>> {
    return Object.fromEntries(this.rows);
  }

  async set(key: string, value: string): Promise<void> {
    if (this.failSet) {
      throw new Error('disk full');
    }
    this.rows.set(key, value);
    this.writes.push(`set:${key}`);
  }

  async remove(key: string): Promise<void> {
    this.rows.delete(key);
    this.writes.push(`remove:${key}`);
  }
}

function fakeLocalStorage(initial: Record<string, string>): Storage {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.get(key) ?? null;
    },
    key(index) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, value);
    },
  };
}

class FakeWindow implements CloseableWindow {
  handlers: Array<(event: { preventDefault(): void }) => void | Promise<void>> = [];
  destroyed = false;

  async onCloseRequested(
    handler: (event: { preventDefault(): void }) => void | Promise<void>,
  ): Promise<unknown> {
    this.handlers.push(handler);
    return () => undefined;
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
  }

  async requestClose(): Promise<{ preventDefault: ReturnType<typeof vi.fn> }> {
    const event = { preventDefault: vi.fn() };
    for (const handler of this.handlers) {
      await handler(event);
    }
    return event;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SQLite StorageAdapter', () => {
  it('reads the startup snapshot and writes through synchronously in memory', async () => {
    const backend = new FakeBackend();
    backend.rows.set('tabula.settings.v1', '{"sound":true}');
    const storage = await createSqliteStorage(backend);

    expect(storage.available).toBe(true);
    expect(storage.get('tabula.settings.v1')).toBe('{"sound":true}');
    expect(storage.get('missing')).toBeNull();

    storage.set('tabula.profiles.v1', '{"profiles":[]}');
    // The UI reads synchronously; IPC persistence can finish later.
    expect(storage.get('tabula.profiles.v1')).toBe('{"profiles":[]}');
    await storage.flush?.();
    expect(backend.rows.get('tabula.profiles.v1')).toBe('{"profiles":[]}');

    storage.remove('tabula.profiles.v1');
    expect(storage.get('tabula.profiles.v1')).toBeNull();
    await storage.flush?.();
    expect(backend.rows.has('tabula.profiles.v1')).toBe(false);
  });

  it('keeps queued writes in call order', async () => {
    const backend = new FakeBackend();
    const storage = await createSqliteStorage(backend);
    storage.set('tabula.tables.v1', 'first');
    storage.set('tabula.tables.v1', 'second');
    storage.remove('tabula.tables.v1');
    storage.set('tabula.tables.v1', 'third');
    await storage.flush?.();

    expect(backend.rows.get('tabula.tables.v1')).toBe('third');
    expect(backend.writes).toEqual([
      'set:tabula.tables.v1',
      'set:tabula.tables.v1',
      'remove:tabula.tables.v1',
      'set:tabula.tables.v1',
    ]);
  });

  it('reports a failed background write and keeps later writes flowing', async () => {
    const backend = new FakeBackend();
    const errors: unknown[] = [];
    const storage = await createSqliteStorage(backend, {
      onWriteError: (error) => errors.push(error),
    });

    backend.failSet = true;
    storage.set('tabula.settings.v1', '{"sound":true}');
    await storage.flush?.();
    expect(errors).toHaveLength(1);
    // The in-memory view still reflects the user's change.
    expect(storage.get('tabula.settings.v1')).toBe('{"sound":true}');
    expect(backend.rows.has('tabula.settings.v1')).toBe(false);

    backend.failSet = false;
    storage.set('tabula.profiles.v1', '{}');
    await storage.flush?.();
    expect(errors).toHaveLength(1);
    expect(backend.rows.get('tabula.profiles.v1')).toBe('{}');
  });

  it('imports WebView localStorage on the first native run, then clears it', async () => {
    const backend = new FakeBackend();
    vi.stubGlobal(
      'localStorage',
      fakeLocalStorage({
        'tabula.settings.v1': '{"sound":false}',
        'tavla3d.save.v1': '{"seed":"1"}',
        'some.other.key': 'keep',
      }),
    );
    const storage = await createSqliteStorage(backend, { importWebviewLocalStorage: true });

    expect(storage.get('tabula.settings.v1')).toBe('{"sound":false}');
    expect(storage.get('tavla3d.save.v1')).toBe('{"seed":"1"}');
    expect(backend.rows.has('some.other.key')).toBe(false);
    const local = localStorage;
    expect(local.getItem('tabula.settings.v1')).toBeNull();
    expect(local.getItem('tavla3d.save.v1')).toBeNull();
    expect(local.getItem('some.other.key')).toBe('keep');
  });

  it('does not import WebView data when SQLite already has rows', async () => {
    const backend = new FakeBackend();
    backend.rows.set('tabula.settings.v1', '{"sound":true}');
    vi.stubGlobal('localStorage', fakeLocalStorage({ 'tabula.settings.v1': '{"sound":false}' }));
    const storage = await createSqliteStorage(backend, { importWebviewLocalStorage: true });

    expect(storage.get('tabula.settings.v1')).toBe('{"sound":true}');
    expect(localStorage.getItem('tabula.settings.v1')).toBe('{"sound":false}');
  });
});

describe('close-time flush', () => {
  it('waits for queued writes, prevents the native close, then destroys the window', async () => {
    const backend = new FakeBackend();
    const storage = await createSqliteStorage(backend);
    const window = new FakeWindow();
    await installCloseFlush(storage, window);
    expect(window.handlers).toHaveLength(1);

    storage.set('tabula.settings.v1', '{"sound":true}');
    const closing = window.requestClose();
    expect(window.destroyed).toBe(false);
    const event = await closing;

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(backend.rows.get('tabula.settings.v1')).toBe('{"sound":true}');
    expect(window.destroyed).toBe(true);
  });
});
