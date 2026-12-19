import type { StorageAdapter } from '../platform/bridge';
import { PROFILES_KEY } from './profiles';
import { RESULTS_KEY } from './results';
import { SAVE_KEY } from './save';
import { SETTINGS_KEY } from './settings';
import { TABLES_KEY } from './tables';

/**
 * Pre-rename storage compatibility (docs/rebrand-tabula.md §2).
 *
 * The game was formerly shipped as "Tavla 3D" and stored its local data under
 * `tavla3d.*`. The canonical keys are now `tabula.*`. This module moves an
 * existing pre-rename payload to its new key once at boot, so local players,
 * tables, leaderboard results, settings and a legacy single save survive the
 * rename. It is the ONLY place in app code (besides tests) that knows the old
 * key names.
 *
 * Semantics per current/legacy pair:
 * - current missing + legacy present -> copy legacy value to the current key,
 *   then remove the legacy key;
 * - current present + legacy present -> remove the legacy duplicate (the
 *   current store wins);
 * - neither -> no-op.
 *
 * Errors are swallowed so a read-only/full storage cannot crash boot; a legacy
 * key is only removed after its value has been copied (or the current key was
 * already present).
 */

export const LEGACY_STORAGE_KEYS = {
  profiles: 'tavla3d.profiles.v1',
  tables: 'tavla3d.tables.v1',
  results: 'tavla3d.results.v1',
  settings: 'tavla3d.settings.v1',
  save: 'tavla3d.save.v1',
} as const;

/** All pre-rename keys, including the legacy single save. */
export const LEGACY_DATA_KEYS: readonly string[] = [
  LEGACY_STORAGE_KEYS.profiles,
  LEGACY_STORAGE_KEYS.tables,
  LEGACY_STORAGE_KEYS.results,
  LEGACY_STORAGE_KEYS.settings,
  LEGACY_STORAGE_KEYS.save,
];

export interface StorageKeyPair {
  current: string;
  legacy: string;
}

/** Canonical key <-> pre-rename key pairs (exported for tests/diagnostics). */
export const STORAGE_KEY_PAIRS: readonly StorageKeyPair[] = [
  { current: PROFILES_KEY, legacy: LEGACY_STORAGE_KEYS.profiles },
  { current: TABLES_KEY, legacy: LEGACY_STORAGE_KEYS.tables },
  { current: RESULTS_KEY, legacy: LEGACY_STORAGE_KEYS.results },
  { current: SETTINGS_KEY, legacy: LEGACY_STORAGE_KEYS.settings },
  { current: SAVE_KEY, legacy: LEGACY_STORAGE_KEYS.save },
];

export interface StorageMigrationResult {
  /** Current keys that were populated from a legacy value. */
  migrated: string[];
  /** Legacy keys that were removed. */
  removed: string[];
}

/**
 * Move pre-rename local data to the current keys. Safe to call repeatedly and
 * on a fresh install; never throws unless the StorageAdapter itself throws
 * unexpectedly while constructing, which is not possible for the bridge.
 */
export function migrateLegacyStorage(storage: StorageAdapter): StorageMigrationResult {
  const migrated: string[] = [];
  const removed: string[] = [];
  for (const pair of STORAGE_KEY_PAIRS) {
    try {
      const legacyValue = storage.get(pair.legacy);
      if (legacyValue === null) {
        continue;
      }
      const currentValue = storage.get(pair.current);
      if (currentValue === null) {
        storage.set(pair.current, legacyValue);
        migrated.push(pair.current);
      }
      // Only reached when the current key now exists (copied above or already
      // present), so dropping the old key cannot lose the only copy.
      storage.remove(pair.legacy);
      removed.push(pair.legacy);
    } catch {
      // Storage read/write failed: keep the legacy key for a later attempt.
    }
  }
  return { migrated, removed };
}
