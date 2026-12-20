/**
 * Phase 1 results integration: App-side reconciliation semantics (record at
 * gameover, remove when the ending is undone, re-add on redo, preserve `at`,
 * skip fixtures, leave other games/tables alone) and the leaderboard display
 * helpers. The ledger store itself is covered by the Lead-owned results.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { TableView } from '../src/game/controller';
import { buildResultRecordForView, reconcileResult, resultKindForPoints } from '../src/game/resultSync';
import {
  RESULTS_KEY,
  computeLeaderboards,
  emptyResultsStore,
  getResult,
  loadResults,
  makeResultRecord,
  recentResults,
  sanitizeResultsStore,
  upsertResult,
  type GameResultRecord,
  type ResultsStore,
} from '../src/game/results';
import { addProfile, defaultProfilesStore, type ProfilesMutation, type ProfilesStore } from '../src/game/profiles';
import type { Position } from '../src/game/types';
import {
  formatResultKind,
  formatResultMode,
  formatResultTime,
  formatWinPct,
  leaderRowSummary,
  resultMatchContext,
  resultMatchEnding,
  resultOutcomeLine,
  resultWinnerName,
} from '../src/ui/leaderboardUi';

function must(result: ProfilesMutation): ProfilesStore {
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.store;
}

const EMPTY_POSITION: Position = {
  points: new Array<number>(24).fill(0),
  bar: [0, 0],
  off: [0, 0],
  cube: { value: 1, owner: null },
  to_move: 'white',
};

function makeView(overrides: Partial<TableView> = {}): TableView {
  return {
    position: EMPTY_POSITION,
    phase: { kind: 'moving', dice_remaining: [6, 2] },
    legalMoves: [],
    result: null,
    canOfferDouble: false,
    hasLegalMove: true,
    match: { score: [0, 0], target: 5 },
    matchOver: false,
    matchWinner: null,
    gameOverReason: null,
    lastRoll: [6, 2],
    diceNonce: 1,
    turns: [],
    canUndo: true,
    gameNumber: 1,
    mode: 'hotseat',
    target: 5,
    turnNo: 1,
    botTurn: false,
    resultKind: null,
    fixture: null,
    whiteName: 'Ada Lovelace',
    blackName: 'Elena V.',
    gameKey: 'seed-0',
    whiteProfileId: null,
    blackProfileId: null,
    blackBotId: null,
    ...overrides,
  };
}

function gameOver(overrides: Partial<TableView> = {}): TableView {
  return makeView({
    phase: { kind: 'gameover', dice_remaining: null },
    result: { winner: 'white', points: 2 },
    resultKind: 'Gammon',
    match: { score: [2, 0], target: 5 },
    gameOverReason: 'bearoff',
    ...overrides,
  });
}

function setup(): { profiles: ProfilesStore; adaId: string; elenaId: string; computerId: string } {
  const profiles = must(addProfile(defaultProfilesStore(), 'Ada Lovelace'));
  const adaId = profiles.profiles.find((p) => p.name === 'Ada Lovelace')?.id ?? '';
  const elenaId = profiles.profiles.find((p) => p.name === 'Elena V.')?.id ?? '';
  const computerId = profiles.opponents[0]?.id ?? '';
  return { profiles, adaId, elenaId, computerId };
}

describe('reconcileResult: recording at gameover', () => {
  it('upserts one attributed record at gameover and preserves `at` on re-observation', () => {
    const { profiles, adaId, elenaId } = setup();
    const view = gameOver({
      whiteProfileId: adaId,
      blackProfileId: elenaId,
      whiteName: 'Ada Lovelace',
      blackName: 'Elena V.',
      match: { score: [2, 1], target: 7 },
      target: 7,
      gameNumber: 3,
    });
    const first = reconcileResult(emptyResultsStore(), 'table-a', view, 5000);
    expect(first.changed).toBe(true);
    expect(first.action).toBe('upserted');
    expect(first.id).toBe('table-a:seed-0');
    expect(first.store.results).toHaveLength(1);
    const record = first.store.results[0] as GameResultRecord;
    expect(record).toMatchObject({
      id: 'table-a:seed-0',
      tableId: 'table-a',
      gameKey: 'seed-0',
      gameNumber: 3,
      at: 5000,
      mode: 'hotseat',
      target: 7,
      fixture: null,
      winner: 'white',
      points: 2,
      cubeValue: 1,
      kind: 'gammon',
      scoreAfter: [2, 1],
      matchOver: false,
      matchWinner: null,
    });
    expect(record.white).toEqual({ name: 'Ada Lovelace', kind: 'local', profileId: adaId, botId: null });
    expect(record.black).toEqual({ name: 'Elena V.', kind: 'local', profileId: elenaId, botId: null });
    // side for the losing player is captured too
    expect(record.black.name).toBe('Elena V.');

    // Re-observing the same finished game (e.g. reopening the table) does not
    // re-order it and does not write a new timestamp.
    const again = reconcileResult(first.store, 'table-a', view, 9000);
    expect(again.changed).toBe(false);
    expect(again.action).toBe('none');
    expect(again.store).toBe(first.store);
    expect(getResult(again.store, 'table-a:seed-0')?.at).toBe(5000);

    // The record is a valid ledger entry for the Lead-owned sanitizer/leaderboards.
    const sanitized = sanitizeResultsStore(JSON.parse(JSON.stringify(first.store)));
    expect(sanitized?.repaired).toBe(false);
    expect(sanitized?.store.results).toHaveLength(1);
    const boards = computeLeaderboards(first.store.results, profiles.profiles, profiles.opponents);
    expect(boards.players.map((row) => row.name)).toEqual(['Ada Lovelace', 'Elena V.']);
    expect(boards.players[0]).toMatchObject({ wins: 1, losses: 0, games: 1, gammons: 1, points: 2 });
    expect(boards.players[1]).toMatchObject({ wins: 0, losses: 1, games: 1 });
    expect(boards.bots).toEqual([]);
  });

  it('uses the captured names, and bot/guest kinds', () => {
    const { adaId, computerId } = setup();
    const botView = gameOver({
      mode: 'computer',
      whiteName: 'Ada Lovelace',
      blackName: 'Rita B.',
      whiteProfileId: adaId,
      blackProfileId: null,
      blackBotId: computerId,
      result: { winner: 'black', points: 4 },
      resultKind: 'Gammon',
      position: { ...EMPTY_POSITION, cube: { value: 2, owner: 'white' } },
      match: { score: [2, 4], target: 7 },
      target: 7,
    });
    const bot = reconcileResult(emptyResultsStore(), 'table-b', botView, 100);
    const record = bot.store.results[0] as GameResultRecord;
    expect(record.white).toEqual({ name: 'Ada Lovelace', kind: 'local', profileId: adaId, botId: null });
    expect(record.black).toEqual({ name: 'Rita B.', kind: 'bot', profileId: null, botId: computerId });
    expect(record).toMatchObject({ winner: 'black', points: 4, cubeValue: 2, kind: 'gammon' });

    const guestView = gameOver({
      whiteProfileId: adaId,
      blackProfileId: null,
      whiteName: 'Ada Lovelace',
      blackName: 'Guest',
    });
    const guest = reconcileResult(emptyResultsStore(), 'table-c', guestView, 200);
    const guestRecord = guest.store.results[0] as GameResultRecord;
    expect(guestRecord.black).toEqual({ name: 'Guest', kind: 'guest', profileId: null, botId: null });

    // Unattributed legacy table: white becomes Guest, computer black stays a bot without an id.
    const legacyBot = reconcileResult(
      emptyResultsStore(),
      'table-d',
      gameOver({ mode: 'computer', whiteName: 'Old White', blackName: 'Old Bot', whiteProfileId: null, blackBotId: null }),
      300,
    );
    const legacyRecord = legacyBot.store.results[0] as GameResultRecord;
    expect(legacyRecord.white).toMatchObject({ kind: 'guest', profileId: null });
    expect(legacyRecord.black).toMatchObject({ kind: 'bot', botId: null });
  });

  it('maps the result kind from the points actually awarded (including a declined double)', () => {
    expect(resultKindForPoints(1, 1)).toBe('single');
    expect(resultKindForPoints(2, 1)).toBe('gammon');
    expect(resultKindForPoints(3, 1)).toBe('backgammon');
    expect(resultKindForPoints(4, 2)).toBe('gammon');
    expect(resultKindForPoints(6, 2)).toBe('backgammon');
    expect(resultKindForPoints(8, 4)).toBe('gammon');
    expect(resultKindForPoints(2, 2)).toBe('single'); // decline at the pre-double 2-cube
    expect(resultKindForPoints(4, 4)).toBe('single');
    expect(resultKindForPoints(0, 1)).toBe('single');

    const declined = gameOver({
      result: { winner: 'black', points: 2 },
      position: { ...EMPTY_POSITION, cube: { value: 2, owner: null } },
      gameOverReason: 'decline',
      match: { score: [0, 2], target: 5 },
    });
    const out = reconcileResult(emptyResultsStore(), 'table-e', declined, 10);
    expect(out.store.results[0]).toMatchObject({ winner: 'black', points: 2, cubeValue: 2, kind: 'single' });
  });

  it('marks match-ending games with the match winner', () => {
    const view = gameOver({
      match: { score: [5, 3], target: 5 },
      matchOver: true,
      matchWinner: 'white',
      target: 5,
    });
    const out = reconcileResult(emptyResultsStore(), 'table-m', view, 100);
    const record = out.store.results[0] as GameResultRecord;
    expect(record).toMatchObject({ matchOver: true, matchWinner: 'white', scoreAfter: [5, 3], target: 5 });
  });

  it('records the match rule options on the ledger record', () => {
    const view = gameOver({
      match: { score: [2, 0], target: 5, crawford_enabled: true, jacoby: true, crawford_game: true },
      crawfordGame: true,
    });
    const record = buildResultRecordForView('table-a', view, undefined, 7000);
    expect(record).not.toBeNull();
    expect(record?.crawford_enabled).toBe(true);
    expect(record?.jacoby).toBe(true);
    expect(record?.crawford_game).toBe(true);
  });
});

describe('reconcileResult: undo, redo, next game and fixtures', () => {
  it('removes the record when the live game leaves gameover and re-adds the same id on redo', () => {
    const tables = emptyResultsStore();
    const over = gameOver();
    const first = reconcileResult(tables, 'table-a', over, 1000);
    expect(first.action).toBe('upserted');
    const id = first.id as string;

    // Undo the winning move: still the same gameKey, but the phase is moving again.
    const undone = reconcileResult(first.store, 'table-a', makeView({ gameKey: 'seed-0', phase: { kind: 'moving', dice_remaining: [3] } }), 1500);
    expect(undone.changed).toBe(true);
    expect(undone.action).toBe('removed');
    expect(getResult(undone.store, id)).toBeUndefined();
    expect(undone.store.results).toHaveLength(0);
    // Removing again is a no-op.
    const noop = reconcileResult(undone.store, 'table-a', makeView({ gameKey: 'seed-0' }), 1600);
    expect(noop.changed).toBe(false);
    expect(noop.action).toBe('none');

    // Redo the ending: same canonical id, added once (no duplicate, no double count).
    const redone = reconcileResult(undone.store, 'table-a', gameOver(), 2000);
    expect(redone.action).toBe('upserted');
    expect(redone.id).toBe(id);
    expect(redone.store.results).toHaveLength(1);
    expect(redone.store.results[0]?.id).toBe(id);
    expect(redone.store.results[0]?.at).toBe(2000);

    // undo -> redo -> undo -> redo never duplicates
    let store: ResultsStore = redone.store;
    for (let i = 0; i < 3; i += 1) {
      const removed = reconcileResult(store, 'table-a', makeView({ gameKey: 'seed-0' }), 3000 + i);
      store = removed.store;
      const added = reconcileResult(store, 'table-a', gameOver(), 4000 + i);
      store = added.store;
    }
    expect(store.results).toHaveLength(1);
    expect(store.results[0]?.id).toBe(id);
  });

  it('keeps the previous game while Next game moves to a new gameKey', () => {
    let store: ResultsStore = emptyResultsStore();
    const g1 = reconcileResult(store, 'table-a', gameOver({ gameKey: 'seed-0', gameNumber: 1 }), 1000);
    store = g1.store;
    // Next game: pre-roll opening roll for game 2 (new gameKey), first game over.
    const g2start = reconcileResult(store, 'table-a', makeView({ gameKey: 'seed-1', gameNumber: 2, phase: { kind: 'openingroll', dice_remaining: null }, legalMoves: [], match: { score: [2, 0], target: 5 } }), 2000);
    expect(g2start.changed).toBe(false); // nothing existed for seed-1
    expect(g2start.store.results).toHaveLength(1);
    expect(g2start.store.results[0]?.gameKey).toBe('seed-0');
    // Undo Next game: back on the finished game 1 with the old key -> unchanged (still recorded).
    const back = reconcileResult(g2start.store, 'table-a', gameOver({ gameKey: 'seed-0', gameNumber: 1 }), 2500);
    expect(back.changed).toBe(false);
    expect(back.store.results[0]?.at).toBe(1000);
    // Finish game 2: a second record with its own id; game 1 remains.
    const g2 = reconcileResult(back.store, 'table-a', gameOver({ gameKey: 'seed-1', gameNumber: 2, match: { score: [4, 0], target: 5 } }), 3000);
    expect(g2.store.results).toHaveLength(2);
    expect(g2.store.results.map((r) => r.gameKey)).toEqual(['seed-0', 'seed-1']);
    expect(g2.store.results.map((r) => r.id)).toEqual(['table-a:seed-0', 'table-a:seed-1']);
  });

  it('never records fixtures (and cleans up a stray record for the current fixture key)', () => {
    const fixtureView = gameOver({ fixture: 'endgame-single' });
    const none = reconcileResult(emptyResultsStore(), 'table-a', fixtureView, 100);
    expect(none.changed).toBe(false);
    expect(none.action).toBe('none');
    expect(none.store.results).toHaveLength(0);
    expect(buildResultRecordForView('table-a', fixtureView, undefined, 100)).toBeNull();

    // Defensive: an existing record for this key is removed once the table is a fixture.
    const normal = reconcileResult(emptyResultsStore(), 'table-a', gameOver(), 100);
    const cleaned = reconcileResult(normal.store, 'table-a', fixtureView, 200);
    expect(cleaned.action).toBe('removed');
    expect(cleaned.store.results).toHaveLength(0);
  });

  it('ignores non-gameover states, unusable ids, and never touches other tables', () => {
    const store = reconcileResult(emptyResultsStore(), 'table-a', gameOver({ gameKey: 'seed-0' }), 100).store;
    // moving state for a different gameKey: no record to remove, store unchanged
    const other = reconcileResult(store, 'table-a', makeView({ gameKey: 'seed-1', gameNumber: 2 }), 200);
    expect(other.changed).toBe(false);
    expect(other.store).toBe(store);
    // other table record stays
    const tableB = reconcileResult(other.store, 'table-b', gameOver({ gameKey: 'seed-0', match: { score: [2, 0], target: 5 } }), 300);
    expect(tableB.store.results).toHaveLength(2);
    const tableBStart = reconcileResult(tableB.store, 'table-b', makeView({ gameKey: 'seed-1', gameNumber: 2, phase: { kind: 'openingroll', dice_remaining: null }, legalMoves: [] }), 400);
    expect(tableBStart.changed).toBe(false);
    expect(tableBStart.store.results.map((r) => r.id)).toEqual(['table-a:seed-0', 'table-b:seed-0']);

    // unusable ids are ignored
    const emptyKey = reconcileResult(tableB.store, 'table-a', gameOver({ gameKey: '' }), 500);
    expect(emptyKey.changed).toBe(false);
    expect(emptyKey.id).toBeNull();
    const emptyTable = reconcileResult(tableB.store, '  ', gameOver(), 500);
    expect(emptyTable.changed).toBe(false);
    expect(emptyTable.id).toBeNull();
    // buildResultRecordForView returns null for non-gameover states
    expect(buildResultRecordForView('table-a', makeView({ phase: { kind: 'preroll', dice_remaining: null } }), undefined, 1)).toBeNull();
    expect(buildResultRecordForView('table-a', gameOver({ result: null }), undefined, 1)).toBeNull();
  });

  it('records are chronological and recent results stay newest-first after re-observation', () => {
    let store: ResultsStore = emptyResultsStore();
    store = reconcileResult(store, 'table-a', gameOver({ gameKey: 'seed-0' }), 1000).store;
    store = reconcileResult(store, 'table-b', gameOver({ gameKey: 'seed-0' }), 3000).store;
    store = reconcileResult(store, 'table-a', gameOver({ gameKey: 'seed-1', gameNumber: 2 }), 2000).store;
    expect(store.results.map((r) => r.at)).toEqual([1000, 2000, 3000]);
    expect(recentResults(store.results).map((r) => r.at)).toEqual([3000, 2000, 1000]);
    // re-observing table-a's game 1 keeps its 1000 timestamp, so order is stable
    const again = reconcileResult(store, 'table-b', gameOver({ gameKey: 'seed-0' }), 9999);
    expect(again.changed).toBe(false);
    expect(recentResults(again.store.results).map((r) => r.id)).toEqual(['table-b:seed-0', 'table-a:seed-1', 'table-a:seed-0']);
  });
});

describe('leaderboard display helpers', () => {
  const baseRecord = makeResultRecord({
    tableId: 't',
    gameKey: 'g',
    gameNumber: 2,
    at: 1_700_000_000_000,
    mode: 'computer',
    target: 7,
    white: { name: 'Ada Lovelace', kind: 'local', profileId: 'p1', botId: null },
    black: { name: 'Rita B.', kind: 'bot', profileId: null, botId: 'b1' },
    winner: 'white',
    points: 4,
    cubeValue: 2,
    kind: 'gammon',
    scoreAfter: [4, 1],
    matchOver: false,
    matchWinner: null,
  });

  it('formats win percentages', () => {
    expect(formatWinPct(0)).toBe('0%');
    expect(formatWinPct(0.5)).toBe('50%');
    expect(formatWinPct(1)).toBe('100%');
    expect(formatWinPct(2 / 3)).toBe('66.7%');
    expect(formatWinPct(1 / 3)).toBe('33.3%');
    expect(formatWinPct(0.125)).toBe('12.5%');
    expect(formatWinPct(Number.NaN)).toBe('0%');
    expect(formatWinPct(-1)).toBe('0%');
  });

  it('formats result kinds, modes, winner, outcome and match context', () => {
    expect(formatResultKind('single')).toBe('Single game');
    expect(formatResultKind('gammon')).toBe('Gammon');
    expect(formatResultKind('backgammon')).toBe('Backgammon');
    expect(formatResultMode('computer')).toBe('Casual bot');
    expect(formatResultMode('hotseat')).toBe('Two players');
    expect(resultWinnerName(baseRecord)).toBe('Ada Lovelace');
    expect(resultOutcomeLine(baseRecord)).toBe('4 points · Gammon · cube 2');
    expect(resultMatchContext(baseRecord)).toBe('Match to 7 · Game 2 · 4–1 after this game');
    expect(resultMatchEnding(baseRecord)).toBeNull();
    const single = { ...baseRecord, winner: 'black' as const, points: 1, cubeValue: 1, kind: 'single' as const };
    expect(resultWinnerName(single)).toBe('Rita B.');
    expect(resultOutcomeLine(single)).toBe('1 point · Single game · cube 1');
    const ended = { ...baseRecord, matchOver: true, matchWinner: 'white' as const };
    expect(resultMatchEnding(ended)).toBe('Ada Lovelace won the match');
  });

  it('formats times and leader row summaries safely', () => {
    expect(formatResultTime(baseRecord.at)).not.toBe('');
    expect(formatResultTime(Number.NaN)).toBe('');
    expect(formatResultTime(baseRecord.at, 'en-US')).toMatch(/2023/);
    expect(
      leaderRowSummary({
        id: 'p1',
        name: 'Ada Lovelace',
        kind: 'player',
        games: 3,
        wins: 2,
        losses: 1,
        winPct: 2 / 3,
        gammons: 1,
        backgammons: 0,
        points: 6,
        matches: 1,
        matchesWon: 1,
        currentStreak: 1,
        bestStreak: 2,
      }),
    ).toBe('2–1 (66.7%) in 3 games');
  });
});

describe('results boot load shape (Lead-owned loader, used by App)', () => {
  it('reports a missing payload cleanly and a corrupt one with an empty store', () => {
    const data = new Map<string, string>();
    const storage = {
      available: true,
      get: (key: string) => data.get(key) ?? null,
      set: (key: string, value: string) => {
        data.set(key, value);
      },
      remove: (key: string) => {
        data.delete(key);
      },
    };
    expect(loadResults(storage)).toEqual({ store: emptyResultsStore(), corrupt: false, exists: false });
    data.set(RESULTS_KEY, '{nope');
    const corrupt = loadResults(storage);
    expect(corrupt.corrupt).toBe(true);
    expect(corrupt.store.results).toHaveLength(0);
    // a valid store round-trips through the sanitizer used by import
    const stored = upsertResult(emptyResultsStore(), baseResult());
    data.set(RESULTS_KEY, JSON.stringify(stored));
    const loaded = loadResults(storage);
    expect(loaded.corrupt).toBe(false);
    expect(loaded.store).toEqual(stored);
  });
});

function baseResult(): GameResultRecord {
  return makeResultRecord({
    tableId: 't',
    gameKey: 'g',
    gameNumber: 1,
    at: 1000,
    mode: 'hotseat',
    target: 7,
    white: { name: 'Elena V.', kind: 'local', profileId: 'p1', botId: null },
    black: { name: 'Marcus K.', kind: 'local', profileId: 'p2', botId: null },
    winner: 'white',
    points: 1,
    cubeValue: 1,
    kind: 'single',
    scoreAfter: [1, 0],
    matchOver: false,
    matchWinner: null,
  });
}
