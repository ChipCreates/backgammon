import { describe, expect, it } from 'vitest';
import { createWebBridge, type StorageAdapter } from '../src/platform/bridge';
import { PROFILES_KEY } from '../src/game/profiles';
import { RESULTS_KEY } from '../src/game/results';
import { SAVE_KEY } from '../src/game/save';
import { SETTINGS_KEY } from '../src/game/settings';
import {
  LEGACY_DATA_KEYS,
  LEGACY_STORAGE_KEYS,
  STORAGE_KEY_PAIRS,
  migrateLegacyStorage,
  type StorageKeyPair,
} from '../src/game/storageMigration';
import { TABLES_KEY } from '../src/game/tables';

/** Independent expected values so a bad constant edit cannot hide behind itself. */
const EXPECTED_PAIRS: StorageKeyPair[] = [
  { current: 'tabula.profiles.v1', legacy: 'tavla3d.profiles.v1' },
  { current: 'tabula.tables.v1', legacy: 'tavla3d.tables.v1' },
  { current: 'tabula.results.v1', legacy: 'tavla3d.results.v1' },
  { current: 'tabula.settings.v1', legacy: 'tavla3d.settings.v1' },
  { current: 'tabula.save.v1', legacy: 'tavla3d.save.v1' },
];

function memoryStorage(): { adapter: StorageAdapter; map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    adapter: {
      available: true,
      get: (key) => map.get(key) ?? null,
      set: (key, value) => {
        map.set(key, value);
      },
      remove: (key) => {
        map.delete(key);
      },
    },
  };
}

describe('storage migration — brand rename compatibility', () => {
  it('canonical store constants, legacy constants and migration pairs agree', () => {
    expect(STORAGE_KEY_PAIRS).toEqual(EXPECTED_PAIRS);
    expect([
      PROFILES_KEY,
      TABLES_KEY,
      RESULTS_KEY,
      SETTINGS_KEY,
      SAVE_KEY,
    ]).toEqual(EXPECTED_PAIRS.map((pair) => pair.current));
    expect(LEGACY_DATA_KEYS).toEqual(EXPECTED_PAIRS.map((pair) => pair.legacy));
    expect(LEGACY_STORAGE_KEYS).toEqual({
      profiles: 'tavla3d.profiles.v1',
      tables: 'tavla3d.tables.v1',
      results: 'tavla3d.results.v1',
      settings: 'tavla3d.settings.v1',
      save: 'tavla3d.save.v1',
    });
    expect(new Set(STORAGE_KEY_PAIRS.map((pair) => pair.current)).size).toBe(5);
  });

  it('moves each legacy store to the new key, then removes the old key', () => {
    const { adapter, map } = memoryStorage();
    for (const pair of EXPECTED_PAIRS) {
      map.set(pair.legacy, `value-of-${pair.current}`);
    }
    const result = migrateLegacyStorage(adapter);
    expect(result.migrated).toEqual(EXPECTED_PAIRS.map((pair) => pair.current));
    expect(result.removed).toEqual(EXPECTED_PAIRS.map((pair) => pair.legacy));
    for (const pair of EXPECTED_PAIRS) {
      expect(map.get(pair.current)).toBe(`value-of-${pair.current}`);
      expect(map.has(pair.legacy)).toBe(false);
    }
    expect(map.size).toBe(5);
  });

  it('keeps the current payload when both current and legacy keys exist and drops the duplicate', () => {
    const { adapter, map } = memoryStorage();
    map.set('tabula.profiles.v1', 'new-profiles');
    map.set('tavla3d.profiles.v1', 'old-profiles');
    map.set('tabula.save.v1', 'new-save');
    map.set('tavla3d.save.v1', 'old-save');
    const result = migrateLegacyStorage(adapter);
    expect(result.migrated).toEqual([]);
    expect(result.removed).toEqual(['tavla3d.profiles.v1', 'tavla3d.save.v1']);
    expect(map.get('tabula.profiles.v1')).toBe('new-profiles');
    expect(map.get('tabula.save.v1')).toBe('new-save');
    expect(map.has('tavla3d.profiles.v1')).toBe(false);
    expect(map.has('tavla3d.save.v1')).toBe(false);
  });

  it('is a no-op on a fresh install and idempotent on repeat calls', () => {
    const { adapter, map } = memoryStorage();
    expect(migrateLegacyStorage(adapter)).toEqual({ migrated: [], removed: [] });
    expect(map.size).toBe(0);

    map.set('tavla3d.results.v1', '{"version":1,"results":[]}');
    const first = migrateLegacyStorage(adapter);
    expect(first).toEqual({ migrated: ['tabula.results.v1'], removed: ['tavla3d.results.v1'] });
    const after = new Map(map);
    expect(migrateLegacyStorage(adapter)).toEqual({ migrated: [], removed: [] });
    expect([...map.entries()]).toEqual([...after.entries()]);
    expect([...map.keys()]).toEqual(['tabula.results.v1']);
  });

  it('moves a legacy single save so the existing one-time table migration can consume it', () => {
    const { adapter, map } = memoryStorage();
    map.set('tavla3d.save.v1', '{"version":1,"legacy":true}');
    migrateLegacyStorage(adapter);
    expect(map.get('tabula.save.v1')).toBe('{"version":1,"legacy":true}');
    expect(map.has('tavla3d.save.v1')).toBe(false);
    expect(map.has('tavla3d.tables.v1')).toBe(false);
  });

  it('leaves the legacy key in place when copying fails and never throws', () => {
    const { adapter, map } = memoryStorage();
    map.set('tavla3d.tables.v1', 'legacy-tables');
    const failingWrite: StorageAdapter = {
      available: true,
      get: (key) => adapter.get(key),
      set: () => {
        throw new Error('quota');
      },
      remove: (key) => adapter.remove(key),
    };
    expect(() => migrateLegacyStorage(failingWrite)).not.toThrow();
    const result = migrateLegacyStorage(failingWrite);
    expect(result).toEqual({ migrated: [], removed: [] });
    expect(map.get('tavla3d.tables.v1')).toBe('legacy-tables');
    expect(map.has('tabula.tables.v1')).toBe(false);
  });

  it('ignores storage read failures without touching other pairs', () => {
    const { adapter, map } = memoryStorage();
    map.set('tavla3d.tables.v1', 'legacy-tables');
    let calls = 0;
    const flakyRead: StorageAdapter = {
      available: true,
      get: (key) => {
        calls += 1;
        if (calls === 1) throw new Error('unavailable');
        return adapter.get(key);
      },
      set: (key, value) => adapter.set(key, value),
      remove: (key) => adapter.remove(key),
    };
    const result = migrateLegacyStorage(flakyRead);
    // First pair's read fails => skipped; remaining pairs (with no legacy
    // values) succeed as no-ops. The one legacy value belongs to pair 2.
    expect(result.migrated).toEqual(['tabula.tables.v1']);
    expect(map.get('tabula.tables.v1')).toBe('legacy-tables');
  });

  it('works through the real web bridge storage', () => {
    const storage = createWebBridge().storage;
    for (const key of LEGACY_DATA_KEYS) {
      storage.set(key, `legacy:${key}`);
    }
    const result = migrateLegacyStorage(storage);
    expect(result.migrated).toHaveLength(5);
    for (const pair of EXPECTED_PAIRS) {
      expect(storage.get(pair.current)).toBe(`legacy:${pair.legacy}`);
      expect(storage.get(pair.legacy)).toBeNull();
    }
  });
});
