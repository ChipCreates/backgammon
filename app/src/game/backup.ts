import type { StorageAdapter } from '../platform/bridge';
import { LEGACY_DATA_KEYS } from './storageMigration';
import { PROFILES_KEY, clearProfiles, sanitizeProfilesStore, saveProfiles, type ProfilesStore } from './profiles';
import {
  RESULTS_KEY,
  clearResults,
  sanitizeResultsStore,
  saveResults,
  type ResultsStore,
} from './results';
import { SAVE_KEY, clearSave } from './save';
import { SETTINGS_KEY, sanitizeSettings, saveSettings, type Settings } from './settings';
import {
  TABLES_KEY,
  clearTables,
  saveTables,
  sanitizeTablesStore,
  type TablesStore,
} from './tables';

/**
 * Sovereign data backup — Phase 1 (docs/phase1-sovereign.md §4).
 *
 * A backup is plain, pretty-printed JSON containing the four local stores:
 * profiles/opponents, saved tables, results ledger and settings. Exporting is
 * a file download; importing REPLACES all local data and settings. Nothing is
 * uploaded, and no network is involved.
 *
 * Import validation is strict about the envelope (format + version + the four
 * roots) and reuses each store's own sanitizer, so a corrupt/foreign file is
 * rejected before anything is written and individually damaged records are
 * dropped with a warning rather than crashing the app.
 */

export const BACKUP_FORMAT = 'tabula-backup';
/** Pre-rename backups remain importable (data is written under the new keys). */
export const LEGACY_BACKUP_FORMAT = 'tavla3d-backup';
export const BACKUP_VERSION = 1 as const;
export const BACKUP_APP_NAME = 'Tabula';

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  app: { name: string; version: string };
  profiles: ProfilesStore;
  tables: TablesStore;
  results: ResultsStore;
  settings: Settings;
}

export interface BackupPayload {
  profiles: ProfilesStore;
  tables: TablesStore;
  results: ResultsStore;
  settings: Settings;
}

export interface BackupBuildInput extends BackupPayload {
  /** App version shown in the file (e.g. "0.1.0"). */
  appVersion: string;
  /** Override the export timestamp (tests). */
  now?: number | string | Date;
}

export type ParseBackupResult =
  | {
      ok: true;
      backup: BackupFile;
      payload: BackupPayload;
      /** Non-fatal repairs/drops that the UI should surface. */
      warnings: string[];
    }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isoNow(now: number | string | Date | undefined): string {
  const date = now === undefined ? new Date() : new Date(now);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

/** Local-date filename: `tabula-backup-YYYY-MM-DD.json`. */
export function backupFileName(now: number | string | Date = new Date()): string {
  const date = now instanceof Date ? now : new Date(now);
  const valid = Number.isFinite(date.getTime()) ? date : new Date();
  const y = valid.getFullYear();
  const m = String(valid.getMonth() + 1).padStart(2, '0');
  const d = String(valid.getDate()).padStart(2, '0');
  return `tabula-backup-${String(y).padStart(4, '0')}-${m}-${d}.json`;
}

/** Build the backup object from the current local stores. */
export function buildBackup(input: BackupBuildInput): BackupFile {
  const appVersion =
    typeof input.appVersion === 'string' && input.appVersion.trim().length > 0
      ? input.appVersion.trim().slice(0, 40)
      : '0.1.0';
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: isoNow(input.now),
    app: { name: BACKUP_APP_NAME, version: appVersion },
    profiles: input.profiles,
    tables: input.tables,
    results: input.results,
    settings: input.settings,
  };
}

/** Pretty JSON with a trailing newline — human-readable/archivable. */
export function serializeBackup(backup: BackupFile): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

const UNREADABLE_APP = 'The backup does not contain readable app data.';

/**
 * Validate and sanitize untrusted backup text/object. Never throws. Returns the
 * canonical backup + payload + warnings, or a user-facing error. Import must
 * be rejected on `!ok`; nothing should be written in that case.
 */
export function parseBackup(input: string | unknown): ParseBackupResult {
  let raw: unknown = input;
  if (typeof input === 'string') {
    if (input.trim().length === 0) {
      return { ok: false, error: 'This backup file is empty.' };
    }
    try {
      raw = JSON.parse(input) as unknown;
    } catch {
      return { ok: false, error: 'This file is not valid JSON, so it cannot be imported as a Tabula backup.' };
    }
  }
  if (!isRecord(raw)) {
    return { ok: false, error: 'This file is not a Tabula backup (expected a JSON object).' };
  }
  const legacyFormat = raw.format === LEGACY_BACKUP_FORMAT;
  if (raw.format !== BACKUP_FORMAT && !legacyFormat) {
    return {
      ok: false,
      error: 'This file is not a Tabula backup. Choose a file exported with “Export backup” on this device.',
    };
  }
  if (raw.version !== BACKUP_VERSION) {
    const found = typeof raw.version === 'number' || typeof raw.version === 'string' ? String(raw.version) : 'unknown';
    return {
      ok: false,
      error: `This backup uses format version ${found}; this build supports version ${BACKUP_VERSION}.`,
    };
  }
  if (!isRecord(raw.profiles) || !isRecord(raw.tables) || !isRecord(raw.results) || !isRecord(raw.settings)) {
    return { ok: false, error: `${UNREADABLE_APP} It must include players, tables, results and settings.` };
  }

  const warnings: string[] = [];
  if (legacyFormat) {
    warnings.push('This backup was exported before the Tabula rename; its data is imported under the new name.');
  }
  const profiles = sanitizeProfilesStore(raw.profiles);
  if (profiles === null) {
    return { ok: false, error: 'The backup’s players/opponents data is unreadable, so nothing was imported.' };
  }
  if (profiles.repaired) {
    warnings.push('Some player or opponent data could not be read and was repaired.');
  }
  const tables = sanitizeTablesStore(raw.tables);
  if (tables === null) {
    return { ok: false, error: 'The backup’s saved-tables data is unreadable, so nothing was imported.' };
  }
  if (tables.repaired) {
    warnings.push('Some saved-table data could not be read and was repaired or removed.');
  }
  const results = sanitizeResultsStore(raw.results);
  if (results === null) {
    return { ok: false, error: 'The backup’s results data is unreadable, so nothing was imported.' };
  }
  if (results.repaired) {
    warnings.push('Some leaderboard records could not be read and were repaired or removed.');
  }
  const settings = sanitizeSettings(raw.settings);

  const appRaw = isRecord(raw.app) ? raw.app : {};
  const appName =
    typeof appRaw.name === 'string' && appRaw.name.trim().length > 0
      ? appRaw.name.trim().slice(0, 80)
      : BACKUP_APP_NAME;
  const appVersion =
    typeof appRaw.version === 'string' && appRaw.version.trim().length > 0
      ? appRaw.version.trim().slice(0, 40)
      : '';
  const exportedAt = typeof raw.exportedAt === 'string' ? raw.exportedAt.slice(0, 80) : '';

  const payload: BackupPayload = {
    profiles: profiles.store,
    tables: tables.store,
    results: results.store,
    settings,
  };
  const backup: BackupFile = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    app: { name: appName, version: appVersion },
    ...payload,
  };
  return { ok: true, backup, payload, warnings };
}

/**
 * Replace all local stores with a validated backup payload. Removes the legacy
 * legacy save key so it cannot later re-migrate stale data, and removes all
 * pre-rename store keys. The caller should reload the app afterwards so every
 * in-memory store/controller resets.
 */
export function applyBackup(storage: StorageAdapter, payload: BackupPayload): void {
  saveProfiles(storage, payload.profiles);
  saveTables(storage, payload.tables);
  saveResults(storage, payload.results);
  saveSettings(storage, payload.settings);
  clearSave(storage);
  for (const key of LEGACY_DATA_KEYS) {
    try {
      storage.remove(key);
    } catch {
      // Legacy cleanup is best-effort; the new stores are already written.
    }
  }
}

/** Keys that hold local user data (included in backup or cleared by reset). */
export const LOCAL_DATA_KEYS: readonly string[] = [
  PROFILES_KEY,
  TABLES_KEY,
  RESULTS_KEY,
  SETTINGS_KEY,
  SAVE_KEY,
];

/**
 * Clear every local store: profiles/opponents, tables, results, settings and
 * the legacy save, plus any pre-rename store keys still on disk. The caller
 * should reload afterwards (defaults will be recreated on next load). Storage
 * failures are swallowed; the keys are best-effort removed.
 */
export function clearAllLocalData(storage: StorageAdapter): void {
  clearProfiles(storage);
  clearTables(storage);
  clearResults(storage);
  clearSave(storage);
  try {
    storage.remove(SETTINGS_KEY);
  } catch {
    // Ignore storage failures; the reset remains best-effort.
  }
  for (const key of LEGACY_DATA_KEYS) {
    try {
      storage.remove(key);
    } catch {
      // Legacy cleanup is best-effort; the current stores are already cleared.
    }
  }
}
