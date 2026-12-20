import type { StorageAdapter } from '../platform/bridge';
import { parseFixture } from './fixtures';
import { sanitizeTableIdentity } from './identity';
import { DEFAULT_WHITE_NAME, defaultBlackName, sanitizeStoredName } from './names';
import { isGameOverReason, sanitizeHistory, type HistoryRecord } from './history';
import { sanitizeSettings, type Settings } from './settings';
import { isDecimalU64 } from './seed';
import type { BotDifficulty, GameMode, GameOverReason, TurnReview } from './types';

export const SAVE_KEY = 'tabula.save.v1';
export const SAVE_VERSION = 1 as const;

/**
 * Everything about the live session that is not inside the wasm snapshots:
 * undo is deliberately NOT persisted (a reload leaves a clean flow), but dice
 * display, turn numbering and seed sequencing are, so a resumed table looks
 * and continues exactly like the one that was saved.
 */
export interface SaveExtras {
  turnNo: number;
  moveCount: number;
  gameNumber: number;
  /** Decimal u64 seed the match was started from. */
  seedBase: string;
  /** Number of games already created in this match (feeds seedForGame). */
  seedCursor: number;
  lastRoll: [number, number] | null;
  diceNonce: number;
  gameOverReason: GameOverReason | null;
  /** QA fixture id when the match was started with `?fixture=`; else null. */
  fixture: string | null;
  /** Names captured when the table started; old saves get the persona defaults. */
  whiteName: string;
  blackName: string;
  /** Stable identities captured at table start (null for legacy saves/Guest). */
  whiteProfileId: string | null;
  blackProfileId: string | null;
  blackBotId: string | null;
  /** Computer strength; old saves omit it and restore as Easy. */
  botLevel?: BotDifficulty;
  /** Completed-turn move-review entries for the current game (session-local before B3 saves). */
  reviews?: TurnReview[];
}

export interface SaveFile {
  version: typeof SAVE_VERSION;
  savedAt: number;
  gameSnapshot: string;
  matchSnapshot: string;
  target: number;
  mode: GameMode;
  history: HistoryRecord[];
  settings: Settings;
  extras: SaveExtras;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonNegInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

function sanitizeReviews(value: unknown): TurnReview[] {
  if (!Array.isArray(value)) return [];
  const out: TurnReview[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    if (raw.player !== 'white' && raw.player !== 'black') continue;
    const turnNo = Number(raw.turnNo);
    const loss = Number(raw.loss);
    if (!Number.isFinite(turnNo) || !Number.isFinite(loss)) continue;
    out.push({
      turnNo: Math.max(1, Math.floor(turnNo)),
      player: raw.player,
      actual: typeof raw.actual === 'string' ? raw.actual.slice(0, 120) : '',
      best: typeof raw.best === 'string' ? raw.best.slice(0, 120) : '',
      loss: Math.max(0, Math.round(loss * 10) / 10),
      blunder: raw.blunder === true,
    });
  }
  return out.slice(-180);
}

function sanitizeLastRoll(value: unknown): [number, number] | null {
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 6)
  ) {
    return [value[0] as number, value[1] as number];
  }
  return null;
}

/**
 * Validate + coerce an untrusted save payload. Returns null when the payload is
 * structurally unusable (missing wasm snapshots, wrong version, bad mode).
 * The wasm `restore_game`/`restore_match` calls are the second gate and are
 * done by the controller; any error there is handled by the caller.
 */
export function sanitizeSave(raw: unknown): SaveFile | null {
  if (!isRecord(raw) || raw.version !== SAVE_VERSION) {
    return null;
  }
  if (typeof raw.gameSnapshot !== 'string' || raw.gameSnapshot.length === 0) {
    return null;
  }
  if (typeof raw.matchSnapshot !== 'string' || raw.matchSnapshot.length === 0) {
    return null;
  }
  const mode: GameMode = raw.mode === 'computer' ? 'computer' : raw.mode === 'hotseat' ? 'hotseat' : (null as never);
  if (mode === null) {
    return null;
  }
  const target = nonNegInt(raw.target, 0);
  if (target < 1) {
    return null;
  }
  const extrasRaw = isRecord(raw.extras) ? raw.extras : {};
  const seedBase =
    typeof extrasRaw.seedBase === 'string' && isDecimalU64(extrasRaw.seedBase)
      ? extrasRaw.seedBase
      : '0';
  return {
    version: SAVE_VERSION,
    savedAt: nonNegInt(raw.savedAt, 0),
    gameSnapshot: raw.gameSnapshot,
    matchSnapshot: raw.matchSnapshot,
    target,
    mode,
    history: sanitizeHistory(raw.history),
    settings: sanitizeSettings(raw.settings),
    extras: {
      turnNo: nonNegInt(extrasRaw.turnNo, 0),
      moveCount: nonNegInt(extrasRaw.moveCount, 0),
      gameNumber: Math.max(1, nonNegInt(extrasRaw.gameNumber, 1)),
      seedBase,
      seedCursor: nonNegInt(extrasRaw.seedCursor, 0),
      lastRoll: sanitizeLastRoll(extrasRaw.lastRoll),
      diceNonce: nonNegInt(extrasRaw.diceNonce, 0),
      gameOverReason: isGameOverReason(extrasRaw.gameOverReason) ? extrasRaw.gameOverReason : null,
      fixture: parseFixture(typeof extrasRaw.fixture === 'string' ? extrasRaw.fixture : null),
      whiteName: sanitizeStoredName(extrasRaw.whiteName, DEFAULT_WHITE_NAME),
      blackName: sanitizeStoredName(extrasRaw.blackName, defaultBlackName(mode)),
      ...sanitizeTableIdentity(extrasRaw, mode),
      ...(extrasRaw.botLevel === 'medium' || extrasRaw.botLevel === 'hard'
        ? { botLevel: extrasRaw.botLevel }
        : {}),
      ...(Array.isArray(extrasRaw.reviews) ? { reviews: sanitizeReviews(extrasRaw.reviews) } : {}),
    },
  };
}

export interface LoadSaveResult {
  save: SaveFile | null;
  /** True when a payload existed but could not be parsed/validated. */
  corrupt: boolean;
}

export function loadSave(storage: StorageAdapter): LoadSaveResult {
  let text: string | null;
  try {
    text = storage.get(SAVE_KEY);
  } catch {
    return { save: null, corrupt: false };
  }
  if (text === null) {
    return { save: null, corrupt: false };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    const save = sanitizeSave(parsed);
    return save === null ? { save: null, corrupt: true } : { save, corrupt: false };
  } catch {
    return { save: null, corrupt: true };
  }
}

export function writeSave(storage: StorageAdapter, save: SaveFile): void {
  try {
    storage.set(SAVE_KEY, JSON.stringify(save));
  } catch {
    // Storage may be unavailable or full; the in-memory match still works.
  }
}

export function clearSave(storage: StorageAdapter): void {
  try {
    storage.remove(SAVE_KEY);
  } catch {
    // Nothing to clear.
  }
}
