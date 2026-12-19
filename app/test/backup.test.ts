import { describe, expect, it } from 'vitest';
import { createWebBridge } from '../src/platform/bridge';
import {
  BACKUP_APP_NAME,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  LEGACY_BACKUP_FORMAT,
  LOCAL_DATA_KEYS,
  applyBackup,
  backupFileName,
  buildBackup,
  clearAllLocalData,
  parseBackup,
  serializeBackup,
  type BackupBuildInput,
  type BackupFile,
  type BackupPayload,
} from '../src/game/backup';
import { PROFILES_KEY, defaultProfilesStore, loadProfiles, saveProfiles } from '../src/game/profiles';
import { RESULTS_KEY, emptyResultsStore, loadResults, makeResultRecord } from '../src/game/results';
import { SAVE_KEY } from '../src/game/save';
import { LEGACY_STORAGE_KEYS } from '../src/game/storageMigration';
import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings } from '../src/game/settings';
import { TABLES_KEY, emptyTablesStore, loadTables, type TableRecord } from '../src/game/tables';

function sampleBackup(overrides: Partial<BackupBuildInput> = {}): BackupFile {
  return buildBackup({
    appVersion: '0.1.0',
    profiles: defaultProfilesStore(),
    tables: emptyTablesStore(),
    results: emptyResultsStore(),
    settings: { ...DEFAULT_SETTINGS, camera: 'top' },
    now: Date.UTC(2026, 11, 19, 16, 0, 0),
    ...overrides,
  });
}

function samplePayload(): BackupPayload {
  return {
    profiles: defaultProfilesStore(),
    tables: emptyTablesStore(),
    results: emptyResultsStore(),
    settings: { ...DEFAULT_SETTINGS, sound: false },
  };
}

function validResult() {
  return makeResultRecord({
    tableId: 'table-1',
    gameKey: '20261219-0',
    gameNumber: 1,
    at: 100,
    mode: 'hotseat',
    target: 7,
    white: { name: 'Elena V.', kind: 'local', profileId: 'profile-elena', botId: null },
    black: { name: 'Marcus K.', kind: 'local', profileId: 'profile-marcus', botId: null },
    winner: 'white',
    points: 2,
    cubeValue: 2,
    kind: 'gammon',
    scoreAfter: [2, 0],
    matchOver: false,
    matchWinner: null,
  });
}

describe('backup — build / serialize', () => {
  it('builds a canonical, versioned backup with the four stores and app metadata', () => {
    const backup = sampleBackup();
    expect(backup.format).toBe(BACKUP_FORMAT);
    expect(backup.version).toBe(BACKUP_VERSION);
    expect(backup.app).toEqual({ name: BACKUP_APP_NAME, version: '0.1.0' });
    expect(backup.exportedAt).toBe('2026-12-19T16:00:00.000Z');
    expect(backup.profiles.activeProfileId).toBe('profile-elena');
    expect(backup.settings.camera).toBe('top');
  });

  it('serializes to readable pretty JSON ending in a newline and round-trips', () => {
    const text = serializeBackup(sampleBackup());
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('\n  "format": "tabula-backup"');
    expect(JSON.parse(text)).toMatchObject({ format: BACKUP_FORMAT, version: 1 });
  });

  it('falls back to safe app metadata when version is empty and timestamps are invalid', () => {
    const backup = sampleBackup({ appVersion: '  ', now: 'not-a-date' });
    expect(backup.app.version).toBe('0.1.0');
    expect(Number.isFinite(Date.parse(backup.exportedAt))).toBe(true);
  });

  it('builds the local-date backup filename YYYY-MM-DD.json', () => {
    expect(backupFileName(new Date(2026, 11, 19, 12, 0, 0))).toBe('tabula-backup-2026-12-19.json');
    expect(backupFileName(new Date(2027, 0, 2, 12, 0, 0))).toBe('tabula-backup-2027-01-02.json');
    expect(backupFileName('invalid')).toMatch(/^tabula-backup-\d{4}-\d{2}-\d{2}\.json$/);
  });
});

describe('backup — parsing and validation', () => {
  it('accepts an exported backup string and returns canonical payload + no warnings', () => {
    const original = sampleBackup({
      results: {
        version: 1,
        results: [validResult()],
      },
    });
    const parsed = parseBackup(serializeBackup(original));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.warnings).toEqual([]);
    expect(parsed.payload.profiles).toEqual(original.profiles);
    expect(parsed.payload.tables).toEqual(original.tables);
    expect(parsed.payload.results).toEqual(original.results);
    expect(parsed.payload.settings).toEqual(original.settings);
    expect(parsed.backup.format).toBe(BACKUP_FORMAT);
    expect(parsed.backup.app.version).toBe('0.1.0');
  });

  it('accepts an already-parsed object too and ignores unknown extra fields', () => {
    const original = sampleBackup();
    const raw = { ...JSON.parse(JSON.stringify(original)), extra: { ignored: true } };
    const parsed = parseBackup(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.warnings).toEqual([]);
    expect(parsed.payload.profiles.activeProfileId).toBe('profile-elena');
  });

  it('rejects empty files, invalid JSON and non-object roots with user-facing errors', () => {
    for (const input of ['', '   ', '{not json', '[]', '"text"', '42', 'null']) {
      const parsed = parseBackup(input);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error.length).toBeGreaterThan(6);
    }
    const nonObject = parseBackup(42 as unknown);
    expect(nonObject.ok).toBe(false);
  });

  it('rejects foreign files and unsupported versions before touching anything', () => {
    const wrongFormat = parseBackup({ ...JSON.parse(serializeBackup(sampleBackup())), format: 'something-else' });
    expect(wrongFormat.ok).toBe(false);
    if (!wrongFormat.ok) expect(wrongFormat.error).toMatch(/not a Tabula backup/i);

    const wrongVersion = parseBackup({ ...JSON.parse(serializeBackup(sampleBackup())), version: 2 });
    expect(wrongVersion.ok).toBe(false);
    if (!wrongVersion.ok) expect(wrongVersion.error).toMatch(/version 2/i);
  });

  it('accepts a pre-rename backup as legacy input and imports it under the new format', () => {
    const original = sampleBackup({ results: { version: 1, results: [validResult()] } });
    const legacyRaw = {
      ...JSON.parse(JSON.stringify(original)),
      format: LEGACY_BACKUP_FORMAT,
      app: { name: 'Tavla 3D', version: '0.1.0' },
    };
    const parsed = parseBackup(legacyRaw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.format).toBe(BACKUP_FORMAT);
    expect(parsed.warnings).toEqual([
      'This backup was exported before the Tabula rename; its data is imported under the new name.',
    ]);
    expect(parsed.payload.profiles).toEqual(original.profiles);
    expect(parsed.payload.tables).toEqual(original.tables);
    expect(parsed.payload.results).toEqual(original.results);
    expect(parsed.payload.settings).toEqual(original.settings);
  });

  it('rejects a backup missing any of the four stores', () => {
    const base = JSON.parse(serializeBackup(sampleBackup())) as Record<string, unknown>;
    for (const key of ['profiles', 'tables', 'results', 'settings']) {
      const copy = { ...base };
      delete copy[key];
      const parsed = parseBackup(copy);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error).toMatch(/players, tables, results and settings/i);
    }
  });

  it('rejects backups with unreadable profiles/tables/results roots', () => {
    const base = JSON.parse(serializeBackup(sampleBackup())) as Record<string, unknown>;
    const cases: [string, unknown, RegExp][] = [
      ['profiles', { version: 99, profiles: [] }, /players\/opponents data is unreadable/i],
      ['tables', { version: 1, tables: 'nope' }, /saved-tables data is unreadable/i],
      ['results', { version: 1, results: 'nope' }, /results data is unreadable/i],
    ];
    for (const [key, value, message] of cases) {
      const parsed = parseBackup({ ...base, [key]: value });
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error).toMatch(message);
    }
  });

  it('repairs individually broken records and reports a warning, keeping valid data', () => {
    const raw = JSON.parse(serializeBackup(sampleBackup())) as Record<string, unknown>;
    const results = raw.results as { version: number; results: unknown[] };
    results.results = [validResult(), { broken: true }];
    // add a 9th profile (cap is 8) so the profiles sanitizer reports a repair
    const profiles = raw.profiles as { profiles: unknown[] };
    for (let i = 0; i < 9; i += 1) {
      profiles.profiles.push({ id: `extra-${i}`, name: `Extra ${i}`, createdAt: 0 });
    }
    const parsed = parseBackup(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(2);
    expect(parsed.warnings.join(' ')).toMatch(/leaderboard records/i);
    expect(parsed.warnings.join(' ')).toMatch(/player or opponent data/i);
    expect(parsed.payload.results.results).toEqual([validResult()]);
    expect(parsed.payload.profiles.profiles).toHaveLength(8);
  });


  it('round-trips a saved table record (snapshot, identities, summary) through export/import', () => {
    const table: TableRecord = {
      id: 'table-backup-1',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_100_000,
      mode: 'hotseat',
      target: 7,
      whiteName: 'Elena V.',
      blackName: 'Marcus K.',
      whiteProfileId: 'profile-elena',
      blackProfileId: 'profile-marcus',
      blackBotId: null,
      summary: {
        score: [0, 0],
        phase: 'openingroll',
        toMove: 'white',
        gameNumber: 1,
        matchOver: false,
        matchWinner: null,
        fixture: null,
        savedAt: 1_700_000_100_000,
      },
      save: {
        version: 1,
        savedAt: 1_700_000_100_000,
        gameSnapshot: '{"version":1,"state":"snapshot"}',
        matchSnapshot: '{"version":1,"score":[0,0],"target":7}',
        target: 7,
        mode: 'hotseat',
        history: [],
        settings: { ...DEFAULT_SETTINGS },
        extras: {
          turnNo: 0,
          moveCount: 0,
          gameNumber: 1,
          seedBase: '20261219',
          seedCursor: 1,
          lastRoll: null,
          diceNonce: 0,
          gameOverReason: null,
          fixture: null,
          whiteName: 'Elena V.',
          blackName: 'Marcus K.',
          whiteProfileId: 'profile-elena',
          blackProfileId: 'profile-marcus',
          blackBotId: null,
        },
      },
    };
    const tables = { version: 1 as const, activeTableId: table.id, tables: [table] };
    const backup = sampleBackup({ tables });
    const parsed = parseBackup(serializeBackup(backup));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.warnings).toEqual([]);
    expect(parsed.payload.tables.activeTableId).toBe('table-backup-1');
    expect(parsed.payload.tables.tables).toHaveLength(1);
    expect(parsed.payload.tables.tables[0].id).toBe('table-backup-1');
    expect(parsed.payload.tables.tables[0].save.gameSnapshot).toBe('{"version":1,"state":"snapshot"}');
    expect(parsed.payload.tables.tables[0].whiteProfileId).toBe('profile-elena');
    expect(parsed.payload.tables.tables[0].blackProfileId).toBe('profile-marcus');
    expect(parsed.payload.tables.tables[0].blackBotId).toBeNull();
  });

  it('tolerates missing optional app/export metadata', () => {
    const base = JSON.parse(serializeBackup(sampleBackup())) as Record<string, unknown>;
    delete base.app;
    delete base.exportedAt;
    const parsed = parseBackup(base);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.app.name).toBe(BACKUP_APP_NAME);
    expect(parsed.backup.app.version).toBe('');
    expect(parsed.backup.exportedAt).toBe('');
  });
});

describe('backup — apply / clear and storage keys', () => {
  it('applyBackup replaces all four stores and removes the legacy save key', () => {
    const storage = createWebBridge().storage;
    storage.set(SAVE_KEY, '{"legacy":true}');
    for (const key of Object.values(LEGACY_STORAGE_KEYS)) storage.set(key, 'pre-rename-value');
    const payload = samplePayload();
    const backupPayload: BackupPayload = {
      ...payload,
      results: { version: 1, results: [validResult()] },
    };
    applyBackup(storage, backupPayload);

    expect(loadProfiles(storage).store).toEqual(backupPayload.profiles);
    expect(loadTables(storage).store).toEqual(backupPayload.tables);
    expect(loadResults(storage).store).toEqual(backupPayload.results);
    expect(loadSettings(storage)).toEqual(backupPayload.settings);
    expect(storage.get(SAVE_KEY)).toBeNull();
    for (const key of Object.values(LEGACY_STORAGE_KEYS)) expect(storage.get(key)).toBeNull();
    expect(storage.get(PROFILES_KEY)).not.toBeNull();
    expect(storage.get(TABLES_KEY)).not.toBeNull();
    expect(storage.get(RESULTS_KEY)).not.toBeNull();
    expect(storage.get(SETTINGS_KEY)).not.toBeNull();
  });

  it('clearAllLocalData removes every local data key and restores defaults on next load', () => {
    const storage = createWebBridge().storage;
    const payload = samplePayload();
    applyBackup(storage, { ...payload, results: { version: 1, results: [validResult()] } });
    storage.set(SAVE_KEY, 'legacy');
    for (const key of Object.values(LEGACY_STORAGE_KEYS)) storage.set(key, 'pre-rename-value');
    for (const key of LOCAL_DATA_KEYS) expect(storage.get(key)).not.toBeNull();

    clearAllLocalData(storage);

    for (const key of LOCAL_DATA_KEYS) expect(storage.get(key)).toBeNull();
    for (const key of Object.values(LEGACY_STORAGE_KEYS)) expect(storage.get(key)).toBeNull();
    expect(loadProfiles(storage).store).toEqual(defaultProfilesStore());
    expect(loadTables(storage).store).toEqual(emptyTablesStore());
    expect(loadResults(storage).store).toEqual(emptyResultsStore());
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
  });

  it('writes settings through applyBackup so imported preferences apply', () => {
    const storage = createWebBridge().storage;
    saveProfiles(storage, defaultProfilesStore());
    applyBackup(storage, { ...samplePayload(), settings: { ...DEFAULT_SETTINGS, camera: 'low', sound: false } });
    expect(loadSettings(storage)).toMatchObject({ camera: 'low', sound: false });
  });
});
