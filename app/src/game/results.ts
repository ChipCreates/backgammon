import type { StorageAdapter } from '../platform/bridge';
import { parseFixture } from './fixtures';
import { sanitizeStoredName } from './names';
import type { GameMode, Player } from './types';

/**
 * Local results ledger — Phase 1 (docs/phase1-sovereign.md §2).
 *
 * Completed games are recorded here so the Local Leaderboards survive table
 * termination, the 8-table cap and reloads. The ledger is separate from saved
 * tables and from the engine; it stores only the outcome facts and the
 * identities captured when the table started.
 *
 * Undo safety: the App reconciles the live table against this store. A game-over
 * table ensures its record exists; leaving game-over (undo) removes the record
 * for that game; replaying the ending re-adds the same canonical id, so there
 * is never a duplicate or a double count. `resultIdFor(tableId, gameKey)` is
 * that canonical id. QA fixtures are never recorded (and are filtered out of
 * leaderboards/recent results defensively).
 *
 * Stats definitions (computeLeaderboards):
 * - Only games involving a CURRENT local profile / computer opponent are
 *   ranked. Guest-only games, deleted identities and fixtures are not rows.
 * - games/wins/losses; winPct = wins / games (0..1); gammons/backgammons = wins
 *   by that result kind; points = total points won (cube × gammon/backgammon
 *   already included in `points`); matches/matchesWon from match-over records;
 *   currentStreak/bestStreak over consecutive games that identity played
 *   (games not involving them neither extend nor break the streak).
 * - Rows only exist for identities with >= 1 game. Sort: wins desc, winPct
 *   desc, games desc, name asc, id asc. Bots are shown from the bot's
 *   perspective.
 * - Leaderboards use current names (profile/opponent renames are reflected);
 *   recent results keep the names captured at game time.
 */

export const RESULTS_KEY = 'tabula.results.v1';
export const RESULTS_VERSION = 1 as const;
/** Number of recent results returned by `recentResults` by default. */
export const RECENT_RESULT_LIMIT = 12;

export type ResultKind = 'single' | 'gammon' | 'backgammon';
export type ResultSideKind = 'local' | 'bot' | 'guest';

export interface ResultSide {
  /** Display name captured at game time. */
  name: string;
  kind: ResultSideKind;
  /** Local profile id when kind === 'local' (null for legacy/unattributed). */
  profileId: string | null;
  /** Computer opponent id when kind === 'bot'; otherwise null. */
  botId: string | null;
}

export interface GameResultRecord {
  /** Canonical `${tableId}:${gameKey}`. */
  id: string;
  tableId: string;
  gameKey: string;
  gameNumber: number;
  /** Wall-clock completion timestamp (ms). */
  at: number;
  mode: GameMode;
  target: number;
  fixture: string | null;
  white: ResultSide;
  black: ResultSide;
  winner: Player;
  /** Game points exactly as awarded (includes cube and gammon multiplier). */
  points: number;
  cubeValue: number;
  kind: ResultKind;
  /** Match score [white, black] after this game was applied. */
  scoreAfter: [number, number];
  matchOver: boolean;
  matchWinner: Player | null;
  /** Match rule options in force (legacy records omit => false). */
  crawford_enabled?: boolean;
  jacoby?: boolean;
  /** True when this game was played as the Crawford game. */
  crawford_game?: boolean;
}

export interface ResultsStore {
  version: typeof RESULTS_VERSION;
  results: GameResultRecord[];
}

export interface LeaderRow {
  id: string;
  name: string;
  kind: 'player' | 'bot';
  games: number;
  wins: number;
  losses: number;
  /** wins / games, 0..1. */
  winPct: number;
  gammons: number;
  backgammons: number;
  points: number;
  matches: number;
  matchesWon: number;
  currentStreak: number;
  bestStreak: number;
}

export interface Leaderboards {
  players: LeaderRow[];
  bots: LeaderRow[];
}

export interface MakeResultInput {
  tableId: string;
  gameKey: string;
  gameNumber: number;
  at: number;
  mode: GameMode;
  target: number;
  fixture?: string | null;
  white: ResultSide;
  black: ResultSide;
  winner: Player;
  points: number;
  cubeValue: number;
  kind: ResultKind;
  scoreAfter: [number, number];
  matchOver: boolean;
  matchWinner: Player | null;
  crawford_enabled?: boolean;
  jacoby?: boolean;
  crawford_game?: boolean;
}

export function emptyResultsStore(): ResultsStore {
  return { version: RESULTS_VERSION, results: [] };
}

/** Canonical result id: one live game maps to exactly one ledger record. */
export function resultIdFor(tableId: string, gameKey: string): string {
  return `${String(tableId).trim()}:${String(gameKey).trim()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripControls(value: string): string {
  // Char-code loop instead of a control-character regex (lint-friendly).
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f) {
      out += ch;
    }
  }
  return out;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const cleaned = stripControls(value).trim();
  return cleaned.length > 0 ? cleaned.slice(0, 200) : null;
}

function finiteInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function nonNegInt(value: unknown, fallback: number): number {
  return Math.max(0, finiteInt(value, fallback));
}

function positiveInt(value: unknown, fallback: number): number {
  return Math.max(1, finiteInt(value, fallback));
}

function normalizeSide(raw: unknown, fallbackName: string): ResultSide | null {
  if (!isRecord(raw)) {
    return null;
  }
  const kind: ResultSideKind = raw.kind === 'local' || raw.kind === 'bot' || raw.kind === 'guest' ? raw.kind : 'guest';
  const name = sanitizeStoredName(
    raw.name,
    kind === 'guest' ? 'Guest' : kind === 'bot' ? 'Computer' : fallbackName,
  );
  const rawProfileId = nonEmptyString(raw.profileId);
  const rawBotId = nonEmptyString(raw.botId);
  return {
    name,
    kind,
    profileId: kind === 'local' ? rawProfileId : null,
    botId: kind === 'bot' ? rawBotId : null,
  };
}

function normalizeKind(value: unknown): ResultKind {
  return value === 'gammon' || value === 'backgammon' ? value : 'single';
}

function normalizeMode(value: unknown): GameMode {
  return value === 'computer' ? 'computer' : 'hotseat';
}

function normalizePlayer(value: unknown): Player | null {
  return value === 'white' || value === 'black' ? value : null;
}

function normalizeScore(value: unknown): [number, number] {
  if (Array.isArray(value) && value.length === 2) {
    return [nonNegInt(value[0], 0), nonNegInt(value[1], 0)];
  }
  return [0, 0];
}

/**
 * Sanitize one untrusted result record. The canonical id is derived from
 * tableId/gameKey so duplicates/old ids cannot fork one game into two rows.
 * Returns null when the record cannot be trusted enough to be a result.
 */
export function sanitizeGameResultRecord(raw: unknown): GameResultRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  const tableId = nonEmptyString(raw.tableId);
  const gameKey = nonEmptyString(raw.gameKey);
  const winner = normalizePlayer(raw.winner);
  if (tableId === null || gameKey === null || winner === null) {
    return null;
  }
  const white = normalizeSide(raw.white, 'White');
  const black = normalizeSide(raw.black, 'Black');
  if (white === null || black === null) {
    return null;
  }
  const matchOver = raw.matchOver === true;
  const matchWinner = matchOver ? normalizePlayer(raw.matchWinner) : null;
  return {
    id: resultIdFor(tableId, gameKey),
    tableId,
    gameKey,
    gameNumber: positiveInt(raw.gameNumber, 1),
    at: nonNegInt(raw.at, 0),
    mode: normalizeMode(raw.mode),
    target: positiveInt(raw.target, 1),
    fixture: parseFixture(typeof raw.fixture === 'string' ? raw.fixture : null),
    white,
    black,
    winner,
    points: Math.min(10_000, positiveInt(raw.points, 1)),
    cubeValue: Math.min(10_000, positiveInt(raw.cubeValue, 1)),
    kind: normalizeKind(raw.kind),
    scoreAfter: normalizeScore(raw.scoreAfter),
    matchOver,
    matchWinner,
    crawford_enabled: raw.crawford_enabled === true,
    jacoby: raw.jacoby === true,
    crawford_game: raw.crawford_game === true,
  };
}

/**
 * Build a record for a freshly completed game. The caller (App) supplies
 * captured names + identities from the table, the engine result, and the
 * stable gameKey. Names/identities are normalized here; ids are canonical.
 * Throws if the core facts are unusable (winner/side names are caller bugs).
 */
export function makeResultRecord(input: MakeResultInput): GameResultRecord {
  const white = normalizeSide(input.white, 'White');
  const black = normalizeSide(input.black, 'Black');
  const winner = normalizePlayer(input.winner);
  if (white === null || black === null || winner === null) {
    throw new Error('makeResultRecord: invalid side, winner or name');
  }
  const record: GameResultRecord = {
    id: resultIdFor(input.tableId, input.gameKey),
    tableId: String(input.tableId).trim(),
    gameKey: String(input.gameKey).trim(),
    gameNumber: Math.max(1, finiteInt(input.gameNumber, 1)),
    at: Math.max(0, finiteInt(input.at, 0)),
    mode: input.mode === 'computer' ? 'computer' : 'hotseat',
    target: Math.max(1, finiteInt(input.target, 1)),
    fixture: parseFixture(input.fixture ?? null),
    white,
    black,
    winner,
    points: Math.max(1, finiteInt(input.points, 1)),
    cubeValue: Math.max(1, finiteInt(input.cubeValue, 1)),
    kind: input.kind === 'gammon' || input.kind === 'backgammon' ? input.kind : 'single',
    scoreAfter: [Math.max(0, finiteInt(input.scoreAfter[0], 0)), Math.max(0, finiteInt(input.scoreAfter[1], 0))],
    matchOver: input.matchOver === true,
    matchWinner: input.matchOver === true ? normalizePlayer(input.matchWinner) : null,
    crawford_enabled: input.crawford_enabled === true,
    jacoby: input.jacoby === true,
    crawford_game: input.crawford_game === true,
  };
  if (record.tableId.length === 0 || record.gameKey.length === 0) {
    throw new Error('makeResultRecord: tableId and gameKey are required');
  }
  return record;
}

function sortChronological(results: readonly GameResultRecord[]): GameResultRecord[] {
  return [...results].sort((a, b) => a.at - b.at || a.gameKey.localeCompare(b.gameKey) || a.id.localeCompare(b.id));
}

/**
 * Validate/coerce an untrusted results payload. Returns null when the root is
 * unusable (not an object, wrong version, results not an array). Individually
 * invalid records are dropped and duplicate ids collapse; the rest are kept,
 * sorted chronologically, and `repaired` is reported for a notice.
 */
export function sanitizeResultsStore(raw: unknown): { store: ResultsStore; repaired: boolean } | null {
  if (!isRecord(raw) || raw.version !== RESULTS_VERSION || !Array.isArray(raw.results)) {
    return null;
  }
  let repaired = false;
  const byId = new Map<string, GameResultRecord>();
  let seen = 0;
  for (const item of raw.results) {
    const record = sanitizeGameResultRecord(item);
    if (record === null) {
      repaired = true;
      continue;
    }
    seen += 1;
    const previous = byId.get(record.id);
    if (previous !== undefined) {
      repaired = true;
      // Duplicate canonical id (same table + game): keep the more recently
      // completed copy; on a timestamp tie the later array entry wins.
      if (previous.at > record.at) {
        continue;
      }
    }
    byId.set(record.id, record);
  }
  if (seen !== raw.results.length || byId.size !== seen) {
    repaired = true;
  }
  return {
    store: { version: RESULTS_VERSION, results: sortChronological([...byId.values()]) },
    repaired,
  };
}

export interface LoadResultsResult {
  store: ResultsStore;
  /** True when a payload existed but was unreadable/repaired. */
  corrupt: boolean;
  /** False on first run (no results payload existed). */
  exists: boolean;
}

export function loadResults(storage: StorageAdapter): LoadResultsResult {
  let text: string | null;
  try {
    text = storage.get(RESULTS_KEY);
  } catch {
    return { store: emptyResultsStore(), corrupt: false, exists: false };
  }
  if (text === null) {
    return { store: emptyResultsStore(), corrupt: false, exists: false };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    const sanitized = sanitizeResultsStore(parsed);
    if (sanitized === null) {
      return { store: emptyResultsStore(), corrupt: true, exists: true };
    }
    return { store: sanitized.store, corrupt: sanitized.repaired, exists: true };
  } catch {
    return { store: emptyResultsStore(), corrupt: true, exists: true };
  }
}

export function saveResults(storage: StorageAdapter, store: ResultsStore): void {
  try {
    storage.set(RESULTS_KEY, JSON.stringify(store));
  } catch {
    // Storage unavailable/full: the in-memory results keep working.
  }
}

export function clearResults(storage: StorageAdapter): void {
  try {
    storage.remove(RESULTS_KEY);
  } catch {
    // Nothing to clear.
  }
}

export function getResult(store: ResultsStore, id: string): GameResultRecord | undefined {
  return store.results.find((record) => record.id === id);
}

/** Insert/replace one result by id; keeps the store chronologically ordered. */
export function upsertResult(store: ResultsStore, record: GameResultRecord): ResultsStore {
  const next = store.results.filter((item) => item.id !== record.id);
  next.push(record);
  return { ...store, results: sortChronological(next) };
}

/** Remove a result by id. Returns the same store when nothing matched. */
export function removeResult(store: ResultsStore, id: string): ResultsStore {
  const results = store.results.filter((item) => item.id !== id);
  return results.length === store.results.length ? store : { ...store, results };
}

interface IdentityRow {
  id: string;
  name: string;
  kind: 'player' | 'bot';
  games: number;
  wins: number;
  losses: number;
  gammons: number;
  backgammons: number;
  points: number;
  matches: number;
  matchesWon: number;
  currentStreak: number;
  bestStreak: number;
}

function freshRow(id: string, name: string, kind: 'player' | 'bot'): IdentityRow {
  return {
    id,
    name,
    kind,
    games: 0,
    wins: 0,
    losses: 0,
    gammons: 0,
    backgammons: 0,
    points: 0,
    matches: 0,
    matchesWon: 0,
    currentStreak: 0,
    bestStreak: 0,
  };
}

function compareRows(a: IdentityRow, b: IdentityRow): number {
  return (
    b.wins - a.wins ||
    b.wins / Math.max(1, b.games) - a.wins / Math.max(1, a.games) ||
    b.games - a.games ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id)
  );
}

function toPublicRow(row: IdentityRow): LeaderRow {
  return { ...row, winPct: row.games > 0 ? row.wins / row.games : 0 };
}

/**
 * Aggregate the ledger into Local players + Computer opponents leaderboards.
 * `profiles`/`opponents` must be the CURRENT local profile/opponent lists;
 * names come from there so renames are reflected. Deleted identities are not
 * ranked. Fixtures are ignored. Bots are ranked from their own perspective.
 */
export function computeLeaderboards(
  results: readonly GameResultRecord[],
  profiles: readonly { id: string; name: string }[],
  opponents: readonly { id: string; name: string }[],
): Leaderboards {
  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
  const opponentMap = new Map(opponents.map((opponent) => [opponent.id, opponent]));
  const rows = new Map<string, IdentityRow>();

  const rowFor = (side: ResultSide): IdentityRow | null => {
    if (side.kind === 'local' && side.profileId !== null) {
      const profile = profileMap.get(side.profileId);
      if (profile === undefined) return null;
      const key = `profile:${profile.id}`;
      let row = rows.get(key);
      if (row === undefined) {
        row = freshRow(profile.id, profile.name, 'player');
        rows.set(key, row);
      }
      return row;
    }
    if (side.kind === 'bot' && side.botId !== null) {
      const opponent = opponentMap.get(side.botId);
      if (opponent === undefined) return null;
      const key = `bot:${opponent.id}`;
      let row = rows.get(key);
      if (row === undefined) {
        row = freshRow(opponent.id, opponent.name, 'bot');
        rows.set(key, row);
      }
      return row;
    }
    return null;
  };

  for (const result of sortChronological(results)) {
    if (result.fixture !== null) continue;
    for (const sideName of ['white', 'black'] as const) {
      const side = sideName === 'white' ? result.white : result.black;
      const row = rowFor(side);
      if (row === null) continue;
      const won = result.winner === sideName;
      row.games += 1;
      if (won) {
        row.wins += 1;
        row.points += result.points;
        row.currentStreak += 1;
        if (row.currentStreak > row.bestStreak) row.bestStreak = row.currentStreak;
        if (result.kind === 'gammon') row.gammons += 1;
        if (result.kind === 'backgammon') row.backgammons += 1;
      } else {
        row.losses += 1;
        row.currentStreak = 0;
      }
      if (result.matchOver) {
        row.matches += 1;
        if (result.matchWinner === sideName) row.matchesWon += 1;
      }
    }
  }

  const players: LeaderRow[] = [];
  const bots: LeaderRow[] = [];
  for (const row of rows.values()) {
    if (row.kind === 'player') players.push(toPublicRow(row));
    else bots.push(toPublicRow(row));
  }
  players.sort(compareRows);
  bots.sort(compareRows);
  return { players, bots };
}

/**
 * Newest non-fixture results for the Lobby/Leaderboard "Recent results" list
 * (default 12; pass a limit explicitly to override). Returns new array order,
 * never mutates the store.
 */
export function recentResults(
  results: readonly GameResultRecord[],
  limit: number = RECENT_RESULT_LIMIT,
): GameResultRecord[] {
  const n = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : RECENT_RESULT_LIMIT;
  return [...results]
    .filter((record) => record.fixture === null)
    .sort((a, b) => b.at - a.at || b.gameKey.localeCompare(a.gameKey) || b.id.localeCompare(a.id))
    .slice(0, n);
}
