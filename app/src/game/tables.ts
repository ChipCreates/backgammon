import type { StorageAdapter } from '../platform/bridge';
import type { TableView } from './controller';
import { parseFixture } from './fixtures';
import { sanitizeTableIdentity } from './identity';
import { newId } from './ids';
import { sanitizeStoredName } from './names';
import { sanitizeSave, type SaveFile } from './save';
import type { GameMode, Player } from './types';

/**
 * Multi-table persistence: up to 8 local tables in `tavla3d.tables.v1`.
 *
 * Each record keeps a lightweight summary (enough to render the Lobby list
 * without restoring wasm) plus the controller's SaveFile (op-log snapshots,
 * history, extras, captured names). `activeTableId` is the table the app opens
 * when `#/table` is visited without a live session or a `?seed=`.
 */

export const TABLES_KEY = 'tavla3d.tables.v1';
export const TABLES_VERSION = 1 as const;
/** Implementation limit (docs/tables-profiles-hardware.md §3.1). */
export const MAX_TABLES = 8;

export type TablePhaseKind = 'openingroll' | 'preroll' | 'cubeoffered' | 'moving' | 'gameover';

export interface TableSummary {
  /** [white, black] match points. */
  score: [number, number];
  phase: TablePhaseKind;
  toMove: Player;
  gameNumber: number;
  matchOver: boolean;
  matchWinner: Player | null;
  fixture: string | null;
  savedAt: number;
}

export interface TableRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  mode: GameMode;
  target: number;
  /** Names captured into this table when it started (not live lookups). */
  whiteName: string;
  blackName: string;
  /** Stable identities captured at start; null for Guest/legacy records. */
  whiteProfileId: string | null;
  blackProfileId: string | null;
  blackBotId: string | null;
  summary: TableSummary;
  save: SaveFile;
}

export interface TablesStore {
  version: typeof TABLES_VERSION;
  activeTableId: string | null;
  tables: TableRecord[];
}

export function emptyTablesStore(): TablesStore {
  return { version: TABLES_VERSION, activeTableId: null, tables: [] };
}

export function newTableId(): string {
  return newId('table');
}

// ---------------------------------------------------------------- summaries

export function summarizeView(view: TableView, savedAt: number): TableSummary {
  return {
    score: [view.match.score[0], view.match.score[1]],
    phase: view.phase.kind,
    toMove: view.position.to_move,
    gameNumber: view.gameNumber,
    matchOver: view.matchOver,
    matchWinner: view.matchWinner,
    fixture: view.fixture,
    savedAt,
  };
}

/**
 * Build the persisted record for a live controller/view. `existing` (the
 * record currently in the store, if any) supplies the original createdAt.
 */
export function makeTableRecord(input: {
  id: string;
  view: TableView;
  save: SaveFile;
  existing?: TableRecord;
  now?: number;
}): TableRecord {
  const now = input.now ?? Date.now();
  return {
    id: input.id,
    createdAt: input.existing?.createdAt ?? now,
    updatedAt: now,
    mode: input.view.mode,
    target: input.view.target,
    whiteName: input.view.whiteName,
    blackName: input.view.blackName,
    whiteProfileId: input.view.whiteProfileId,
    blackProfileId: input.view.blackProfileId,
    blackBotId: input.view.blackBotId,
    summary: summarizeView(input.view, input.save.savedAt),
    save: input.save,
  };
}

// ---------------------------------------------------------------- mutations

export function sortTables(tables: readonly TableRecord[]): TableRecord[] {
  return [...tables].sort(
    (a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || a.id.localeCompare(b.id),
  );
}

export function isTablesFull(store: TablesStore): boolean {
  return store.tables.length >= MAX_TABLES;
}

/**
 * Insert or replace a record. Refuses to add a NEW record when the store is
 * full (returns the store unchanged) so callers can show the capacity notice;
 * replacing an existing record is always allowed.
 */
export function upsertTable(store: TablesStore, record: TableRecord): TablesStore {
  const exists = store.tables.some((table) => table.id === record.id);
  if (!exists && store.tables.length >= MAX_TABLES) {
    return store;
  }
  const tables = sortTables([...store.tables.filter((table) => table.id !== record.id), record]);
  return { ...store, tables };
}

export function removeTable(store: TablesStore, id: string): TablesStore {
  const tables = store.tables.filter((table) => table.id !== id);
  if (tables.length === store.tables.length) {
    return store;
  }
  const activeTableId =
    store.activeTableId === id || !tables.some((table) => table.id === store.activeTableId) ? null : store.activeTableId;
  return { ...store, activeTableId, tables };
}

/** Set the preferred table for `#/table`; only ids present in the store stick. */
export function setActiveTable(store: TablesStore, id: string | null): TablesStore {
  if (id === null || !store.tables.some((table) => table.id === id)) {
    return store.activeTableId === null ? store : { ...store, activeTableId: null };
  }
  return store.activeTableId === id ? store : { ...store, activeTableId: id };
}

export function findTable(store: TablesStore, id: string | null): TableRecord | undefined {
  return id === null ? undefined : store.tables.find((table) => table.id === id);
}

/**
 * The table `#/table` should open when there is no live session: the
 * persisted active table if valid, else the most recently updated saved table.
 */
export function pickTableToOpen(store: TablesStore): TableRecord | null {
  return findTable(store, store.activeTableId) ?? store.tables[0] ?? null;
}

// ------------------------------------------------------------ display helpers

function nameFor(record: TableRecord, player: Player): string {
  return player === 'white' ? record.whiteName : record.blackName;
}

/** "Elena V. vs Computer" — the captured names of a table. */
export function tableTitle(record: TableRecord): string {
  return `${record.whiteName} vs ${record.blackName}`;
}

export function tableModeLabel(record: TableRecord): string {
  return record.mode === 'computer' ? 'Casual bot' : 'Two players';
}

/** Short phase/turn line for the Lobby table list. */
export function describeTablePhase(record: TableRecord): string {
  const { summary } = record;
  if (summary.matchOver && summary.matchWinner !== null) {
    return `${nameFor(record, summary.matchWinner)} won the match`;
  }
  switch (summary.phase) {
    case 'openingroll':
      return 'Opening roll';
    case 'preroll':
      return `${nameFor(record, summary.toMove)} to roll`;
    case 'moving':
      return `${nameFor(record, summary.toMove)} mid-turn`;
    case 'cubeoffered':
      return 'Double on the table';
    case 'gameover':
      return 'Game over';
    default:
      return 'In progress';
  }
}

/** "2–1" match score. */
export function tableScore(record: TableRecord): string {
  return `${record.summary.score[0]}–${record.summary.score[1]}`;
}

// -------------------------------------------------------------- persistence

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNonNeg(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

const PHASES: readonly TablePhaseKind[] = ['openingroll', 'preroll', 'cubeoffered', 'moving', 'gameover'];

function sanitizeSummary(raw: unknown, fallbackFixture: string | null, fallbackSavedAt: number): TableSummary | null {
  if (!isRecord(raw)) {
    return null;
  }
  const scoreRaw = raw.score;
  if (
    !Array.isArray(scoreRaw) ||
    scoreRaw.length !== 2 ||
    !scoreRaw.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  ) {
    return null;
  }
  const phase = raw.phase;
  if (typeof phase !== 'string' || !PHASES.includes(phase as TablePhaseKind)) {
    return null;
  }
  const toMove = raw.toMove === 'white' || raw.toMove === 'black' ? raw.toMove : null;
  if (toMove === null) {
    return null;
  }
  const matchOver = raw.matchOver === true;
  const matchWinner = raw.matchWinner === 'white' || raw.matchWinner === 'black' ? raw.matchWinner : null;
  return {
    score: [Math.floor(scoreRaw[0] as number), Math.floor(scoreRaw[1] as number)],
    phase: phase as TablePhaseKind,
    toMove,
    gameNumber: Math.max(1, finiteNonNeg(raw.gameNumber, 1)),
    matchOver,
    matchWinner: matchOver ? matchWinner : null,
    fixture: parseFixture(typeof raw.fixture === 'string' ? raw.fixture : null) ?? fallbackFixture,
    savedAt: finiteNonNeg(raw.savedAt, fallbackSavedAt),
  };
}

function sanitizeRecord(raw: unknown, fallbackNow: number): TableRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = typeof raw.id === 'string' && raw.id.length > 0 && raw.id.length <= 120 ? raw.id : '';
  if (id === '') {
    return null;
  }
  const save = sanitizeSave(raw.save);
  if (save === null) {
    return null;
  }
  const whiteName = sanitizeStoredName(raw.whiteName, save.extras.whiteName);
  const blackName = sanitizeStoredName(raw.blackName, save.extras.blackName);
  const summary = sanitizeSummary(raw.summary, save.extras.fixture, save.savedAt);
  if (summary === null) {
    return null;
  }
  // Identity ids: the record is authoritative, the save extras are the
  // fallback; irrelevant ids are cleared for the mode.
  const rawIds = sanitizeTableIdentity(raw as { whiteProfileId?: unknown; blackProfileId?: unknown; blackBotId?: unknown }, save.mode);
  const saveIds = sanitizeTableIdentity(save.extras, save.mode);
  const identity = {
    whiteProfileId: rawIds.whiteProfileId ?? saveIds.whiteProfileId,
    blackProfileId: rawIds.blackProfileId ?? saveIds.blackProfileId,
    blackBotId: rawIds.blackBotId ?? saveIds.blackBotId,
  };
  // The captured names/ids in the record are authoritative for display and
  // for the restored controller; keep save extras in lock-step.
  const saveWithNames: SaveFile = {
    ...save,
    extras: { ...save.extras, whiteName, blackName, ...identity },
  };
  const createdAt = finiteNonNeg(raw.createdAt, fallbackNow);
  const updatedAt = finiteNonNeg(raw.updatedAt, Math.max(createdAt, summary.savedAt));
  return {
    id,
    createdAt,
    updatedAt,
    mode: save.mode,
    target: save.target,
    whiteName,
    blackName,
    ...identity,
    summary,
    save: saveWithNames,
  };
}

export interface SanitizedTables {
  store: TablesStore;
  repaired: boolean;
}

/**
 * Sanitize an untrusted tables payload. Returns null when the root shape is
 * unusable (wrong version / not an object / tables not an array) — the caller
 * discards the store with a notice. Individually invalid records are dropped
 * and reported as `repaired`; the rest are kept.
 */
export function sanitizeTablesStore(raw: unknown, now: number = Date.now()): SanitizedTables | null {
  if (!isRecord(raw) || raw.version !== TABLES_VERSION || !Array.isArray(raw.tables)) {
    return null;
  }
  let repaired = false;
  const seen = new Set<string>();
  const records: TableRecord[] = [];
  for (const item of raw.tables) {
    const record = sanitizeRecord(item, now);
    if (record === null || seen.has(record.id)) {
      repaired = true;
      continue;
    }
    seen.add(record.id);
    records.push(record);
  }
  if (records.length > MAX_TABLES) {
    repaired = true;
  }
  const tables = sortTables(records).slice(0, MAX_TABLES);
  let activeTableId: string | null = null;
  if (typeof raw.activeTableId === 'string' && tables.some((table) => table.id === raw.activeTableId)) {
    activeTableId = raw.activeTableId;
  } else if (raw.activeTableId !== null && raw.activeTableId !== undefined) {
    repaired = true;
  }
  return {
    store: { version: TABLES_VERSION, activeTableId, tables },
    repaired,
  };
}

export interface LoadTablesResult {
  store: TablesStore;
  /** True when the stored payload was unusable and the whole store was discarded. */
  corrupt: boolean;
  /** True when individual records were dropped but the valid ones were kept. */
  repaired: boolean;
  /** True when a tables payload existed at all (false = first run). */
  exists: boolean;
}

export function loadTables(storage: StorageAdapter, now: number = Date.now()): LoadTablesResult {
  let text: string | null;
  try {
    text = storage.get(TABLES_KEY);
  } catch {
    return { store: emptyTablesStore(), corrupt: false, repaired: false, exists: false };
  }
  if (text === null) {
    return { store: emptyTablesStore(), corrupt: false, repaired: false, exists: false };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    const sanitized = sanitizeTablesStore(parsed, now);
    if (sanitized === null) {
      return { store: emptyTablesStore(), corrupt: true, repaired: false, exists: true };
    }
    // A partly unreadable store keeps its valid tables; the caller shows a
    // notice and rewrites the sanitized store.
    return { store: sanitized.store, corrupt: false, repaired: sanitized.repaired, exists: true };
  } catch {
    return { store: emptyTablesStore(), corrupt: true, repaired: false, exists: true };
  }
}

export function saveTables(storage: StorageAdapter, store: TablesStore): void {
  try {
    storage.set(TABLES_KEY, JSON.stringify(store));
  } catch {
    // Storage may be unavailable or full; the live session still works.
  }
}

export function clearTables(storage: StorageAdapter): void {
  try {
    storage.remove(TABLES_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** "just now" / "3 min ago" / "2 h ago" for the table list's saved timestamp. */
export function relativeTimeLabel(timestamp: number, now: number = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return '';
  }
  const diff = Math.max(0, now - timestamp);
  if (diff < 45_000) {
    return 'just now';
  }
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} h ago`;
  }
  return `${Math.floor(hours / 24)} d ago`;
}
