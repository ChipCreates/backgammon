import { describe, expect, it } from 'vitest';
import { createWebBridge } from '../src/platform/bridge';
import {
  RESULTS_KEY,
  RECENT_RESULT_LIMIT,
  clearResults,
  computeLeaderboards,
  emptyResultsStore,
  getResult,
  loadResults,
  makeResultRecord,
  recentResults,
  removeResult,
  resultIdFor,
  sanitizeGameResultRecord,
  sanitizeResultsStore,
  saveResults,
  upsertResult,
  type GameResultRecord,
  type ResultSide,
} from '../src/game/results';

const local = (profileId: string, name: string): ResultSide => ({
  name,
  kind: 'local',
  profileId,
  botId: null,
});
const bot = (botId: string, name: string): ResultSide => ({ name, kind: 'bot', profileId: null, botId });
const guest = (name = 'Guest'): ResultSide => ({ name, kind: 'guest', profileId: null, botId: null });

function record(partial: {
  tableId?: string;
  gameKey: string;
  at: number;
  white: ResultSide;
  black: ResultSide;
  winner?: 'white' | 'black';
  points?: number;
  cubeValue?: number;
  kind?: 'single' | 'gammon' | 'backgammon';
  scoreAfter?: [number, number];
  matchOver?: boolean;
  matchWinner?: 'white' | 'black' | null;
  mode?: 'hotseat' | 'computer';
  target?: number;
  gameNumber?: number;
  fixture?: string | null;
}): GameResultRecord {
  return makeResultRecord({
    tableId: partial.tableId ?? 'table-1',
    gameKey: partial.gameKey,
    gameNumber: partial.gameNumber ?? 1,
    at: partial.at,
    mode: partial.mode ?? 'hotseat',
    target: partial.target ?? 7,
    fixture: partial.fixture ?? null,
    white: partial.white,
    black: partial.black,
    winner: partial.winner ?? 'white',
    points: partial.points ?? 1,
    cubeValue: partial.cubeValue ?? 1,
    kind: partial.kind ?? 'single',
    scoreAfter: partial.scoreAfter ?? [1, 0],
    matchOver: partial.matchOver ?? false,
    matchWinner: partial.matchWinner ?? null,
  });
}

describe('results — record construction', () => {
  it('derives the canonical id from tableId + gameKey and trims inputs', () => {
    expect(resultIdFor('table-1', 'seed:2')).toBe('table-1:seed:2');
    expect(resultIdFor('  table-1 ', ' seed:2 ')).toBe('table-1:seed:2');
    const r = makeResultRecord({
      tableId: ' table-1 ',
      gameKey: ' seed:2 ',
      gameNumber: 2,
      at: 1234,
      mode: 'computer',
      target: 7,
      white: local('p1', '  Ada   Lovelace '),
      black: bot('b1', 'Rita'),
      winner: 'black',
      points: 2,
      cubeValue: 2,
      kind: 'gammon',
      scoreAfter: [1, 2],
      matchOver: false,
      matchWinner: null,
    });
    expect(r.id).toBe('table-1:seed:2');
    expect(r.tableId).toBe('table-1');
    expect(r.gameKey).toBe('seed:2');
    expect(r.white).toEqual({ name: 'Ada Lovelace', kind: 'local', profileId: 'p1', botId: null });
    expect(r.black).toEqual({ name: 'Rita', kind: 'bot', profileId: null, botId: 'b1' });
    expect(r.points).toBe(2);
    expect(r.kind).toBe('gammon');
    expect(r.scoreAfter).toEqual([1, 2]);
  });

  it('normalizes side identities and invalid fixture values', () => {
    const r = makeResultRecord({
      tableId: 't',
      gameKey: 'g',
      gameNumber: 1,
      at: 5,
      mode: 'hotseat',
      target: 3,
      fixture: 'not-a-real-fixture' as unknown as string,
      white: { name: ' Guest ', kind: 'guest', profileId: 'should-drop', botId: 'should-drop' },
      black: { name: 'Bot', kind: 'bot', profileId: 'should-drop', botId: 'b1' },
      winner: 'white',
      points: 1,
      cubeValue: 1,
      kind: 'single',
      scoreAfter: [1, 0],
      matchOver: false,
      matchWinner: 'black',
    });
    expect(r.fixture).toBeNull();
    expect(r.white).toEqual({ name: 'Guest', kind: 'guest', profileId: null, botId: null });
    expect(r.black).toEqual({ name: 'Bot', kind: 'bot', profileId: null, botId: 'b1' });
    // No matchOver => matchWinner is dropped.
    expect(r.matchWinner).toBeNull();
  });

  it('falls back to safe side names and requires tableId/gameKey', () => {
    const blankNames = makeResultRecord({
      tableId: 't',
      gameKey: 'g',
      gameNumber: 1,
      at: 0,
      mode: 'hotseat',
      target: 3,
      white: local('p1', ''),
      black: guest(''),
      winner: 'white',
      points: 1,
      cubeValue: 1,
      kind: 'single',
      scoreAfter: [1, 0],
      matchOver: false,
      matchWinner: null,
    });
    expect(blankNames.white.name).toBe('White');
    expect(blankNames.black.name).toBe('Guest');
    expect(() =>
      makeResultRecord({
        tableId: '  ',
        gameKey: 'g',
        gameNumber: 1,
        at: 0,
        mode: 'hotseat',
        target: 3,
        white: local('p1', 'Alice'),
        black: guest(),
        winner: 'white',
        points: 1,
        cubeValue: 1,
        kind: 'single',
        scoreAfter: [1, 0],
        matchOver: false,
        matchWinner: null,
      }),
    ).toThrow(/tableId and gameKey/);
  });
});

describe('results — storage sanitization', () => {
  const valid = record({ gameKey: 'g1', at: 100, white: local('p1', 'Alice'), black: guest() });

  it('rejects unusable roots and wrong versions', () => {
    expect(sanitizeResultsStore(null)).toBeNull();
    expect(sanitizeResultsStore({ version: 2, results: [] })).toBeNull();
    expect(sanitizeResultsStore({ version: 1, results: {} })).toBeNull();
    expect(sanitizeResultsStore({ version: 1 })).toBeNull();
  });

  it('coerces canonical ids, drops bad records, dedupes and sorts chronologically', () => {
    const raw = {
      version: 1,
      results: [
        { ...JSON.parse(JSON.stringify(valid)), at: 300, id: 'bogus-id' },
        { ...JSON.parse(JSON.stringify(valid)), at: 100 }, // same game => same canonical id, later in input wins
        { garbage: true },
        { ...JSON.parse(JSON.stringify(valid)), tableId: 'table-2', gameKey: 'g2', at: 200 },
      ],
    };
    const out = sanitizeResultsStore(raw);
    expect(out).not.toBeNull();
    expect(out?.repaired).toBe(true);
    expect(out?.store.results).toHaveLength(2);
    expect(out?.store.results.map((r) => r.gameKey)).toEqual(['g2', 'g1']);
    expect(out?.store.results[1].id).toBe('table-1:g1');
    expect(out?.store.results[1].at).toBe(300);
  });

  it('reports clean data as not repaired', () => {
    const out = sanitizeResultsStore({ version: 1, results: [valid] });
    expect(out?.repaired).toBe(false);
    expect(out?.store.results).toEqual([valid]);
  });

  it('normalizes match/score/type fields defensively', () => {
    const raw = {
      ...JSON.parse(JSON.stringify(valid)),
      winner: 'nobody',
    };
    expect(sanitizeGameResultRecord(raw)).toBeNull();

    const weird = {
      ...JSON.parse(JSON.stringify(valid)),
      at: -5,
      gameNumber: 0,
      points: 0,
      cubeValue: -2,
      kind: 'ko',
      scoreAfter: ['x', 4],
      matchOver: true,
      matchWinner: 'nobody',
      mode: 'unknown',
      target: 0,
    };
    const out = sanitizeGameResultRecord(weird);
    expect(out).not.toBeNull();
    expect(out?.at).toBe(0);
    expect(out?.gameNumber).toBe(1);
    expect(out?.points).toBe(1);
    expect(out?.cubeValue).toBe(1);
    expect(out?.kind).toBe('single');
    expect(out?.scoreAfter).toEqual([0, 4]);
    expect(out?.matchOver).toBe(true);
    expect(out?.matchWinner).toBeNull();
    expect(out?.mode).toBe('hotseat');
    expect(out?.target).toBe(1);
  });

  it('round-trips through the storage adapter and reports missing/corrupt payloads', () => {
    const storage = createWebBridge().storage;
    expect(loadResults(storage)).toEqual({ store: emptyResultsStore(), corrupt: false, exists: false });

    const store = { ...emptyResultsStore(), results: [valid] };
    saveResults(storage, store);
    expect(loadResults(storage)).toEqual({ store, corrupt: false, exists: true });

    storage.set(RESULTS_KEY, '{not json');
    expect(loadResults(storage)).toMatchObject({ corrupt: true, exists: true, store: emptyResultsStore() });

    storage.set(RESULTS_KEY, JSON.stringify({ version: 99, results: [] }));
    expect(loadResults(storage)).toMatchObject({ corrupt: true, exists: true });

    clearResults(storage);
    expect(loadResults(storage)).toEqual({ store: emptyResultsStore(), corrupt: false, exists: false });
  });

  it('reports a partly broken payload as corrupt/repaired while keeping valid records', () => {
    const storage = createWebBridge().storage;
    storage.set(RESULTS_KEY, JSON.stringify({ version: 1, results: [valid, { broken: true }] }));
    const loaded = loadResults(storage);
    expect(loaded.corrupt).toBe(true);
    expect(loaded.exists).toBe(true);
    expect(loaded.store.results).toEqual([valid]);
  });
});

describe('results — upsert / remove / get', () => {
  it('replaces by canonical id, keeps chronological order, and removes only the target', () => {
    const a = record({ gameKey: 'g1', at: 100, white: local('p1', 'A'), black: local('p2', 'B') });
    const b = record({ gameKey: 'g2', at: 200, white: local('p1', 'A'), black: guest() });
    let store = upsertResult(emptyResultsStore(), b);
    store = upsertResult(store, a);
    expect(store.results.map((r) => r.gameKey)).toEqual(['g1', 'g2']);
    const a2 = record({
      gameKey: 'g1',
      at: 300,
      white: local('p1', 'A'),
      black: local('p2', 'B'),
      winner: 'black',
      points: 2,
      kind: 'gammon',
    });
    store = upsertResult(store, a2);
    expect(store.results).toHaveLength(2);
    expect(store.results.map((r) => r.gameKey)).toEqual(['g2', 'g1']);
    expect(getResult(store, resultIdFor('table-1', 'g1'))?.winner).toBe('black');
    expect(getResult(store, 'nope')).toBeUndefined();
    const removed = removeResult(store, resultIdFor('table-1', 'g1'));
    expect(removed.results.map((r) => r.gameKey)).toEqual(['g2']);
    expect(removeResult(removed, 'no-such-id')).toBe(removed);
  });
});

describe('results — leaderboard aggregation', () => {
  const profiles = [
    { id: 'p1', name: 'Alice (current)' },
    { id: 'p2', name: 'Bob' },
    { id: 'p3', name: 'Carol' },
    { id: 'p4', name: 'Never Played' },
  ];
  const opponents = [
    { id: 'b1', name: 'Rita (current)' },
    { id: 'b2', name: 'Xena' },
    { id: 'b3', name: 'Unplayed Bot' },
  ];

  const r1 = record({ gameKey: 'r1', at: 100, white: local('p1', 'Alice old'), black: local('p2', 'Bob'), winner: 'white', points: 1, scoreAfter: [1, 0], target: 3 });
  const r2 = record({ gameKey: 'r2', at: 200, mode: 'computer', white: local('p1', 'Alice old'), black: bot('b1', 'Rita old'), winner: 'black', points: 3, kind: 'backgammon', matchOver: true, matchWinner: 'black', scoreAfter: [0, 3], target: 3 });
  const r3 = record({ gameKey: 'r3', at: 300, mode: 'computer', white: local('p1', 'Alice old'), black: bot('b1', 'Rita old'), winner: 'white', points: 2, cubeValue: 2, kind: 'gammon', scoreAfter: [2, 0], target: 7, gameNumber: 2 });
  const r4 = record({ gameKey: 'r4', at: 400, white: local('p2', 'Bob'), black: local('p1', 'Alice old'), winner: 'black', points: 1, matchOver: true, matchWinner: 'black', scoreAfter: [0, 1], target: 3 });
  const r5 = record({ gameKey: 'r5', at: 500, white: local('p3', 'Carol'), black: guest(), winner: 'white', points: 1 });
  const r6 = record({ gameKey: 'r6', at: 600, mode: 'computer', white: guest(), black: bot('b1', 'Rita old'), winner: 'black', points: 1 });
  const r7 = record({ gameKey: 'r7', at: 700, white: local('p1', 'Alice old'), black: local('p2', 'Bob'), winner: 'black', fixture: 'endgame-single' });
  const r8 = record({ gameKey: 'r8', at: 800, mode: 'computer', white: local('p1', 'Alice old'), black: bot('b2', 'Xena'), winner: 'white', points: 2, kind: 'gammon' });
  const r9 = record({ gameKey: 'r9', at: 900, white: local('deleted-profile', 'Deleted'), black: bot('deleted-bot', 'Ghost'), winner: 'white' });
  const r10 = record({ gameKey: 'r10', at: 1000, mode: 'computer', white: local('p1', 'Alice old'), black: bot('b1', 'Rita old'), winner: 'black', points: 1 });
  const all = [r1, r2, r3, r4, r5, r6, r7, r8, r9, r10];

  it('aggregates players from the current names, ignoring fixtures/deleted identities/unplayed rows', () => {
    const boards = computeLeaderboards(all, profiles, opponents);
    expect(boards.players.map((p) => p.name)).toEqual(['Alice (current)', 'Carol', 'Bob']);
    expect(boards.players.map((p) => p.id)).toEqual(['p1', 'p3', 'p2']);
    expect(boards.players.find((p) => p.id === 'p4')).toBeUndefined();

    const alice = boards.players[0];
    expect(alice).toMatchObject({
      id: 'p1',
      name: 'Alice (current)',
      kind: 'player',
      games: 6,
      wins: 4,
      losses: 2,
      winPct: 4 / 6,
      gammons: 2,
      backgammons: 0,
      points: 6,
      matches: 2,
      matchesWon: 1,
      currentStreak: 0,
      bestStreak: 3,
    });

    const bob = boards.players.find((p) => p.id === 'p2');
    expect(bob).toMatchObject({ games: 2, wins: 0, losses: 2, winPct: 0, points: 0, matches: 1, matchesWon: 0, bestStreak: 0 });
    const carol = boards.players.find((p) => p.id === 'p3');
    expect(carol).toMatchObject({ games: 1, wins: 1, losses: 0, winPct: 1, points: 1, bestStreak: 1, currentStreak: 1 });
  });

  it('ranks computer opponents from their own perspective', () => {
    const boards = computeLeaderboards(all, profiles, opponents);
    expect(boards.bots.map((b) => b.name)).toEqual(['Rita (current)', 'Xena']);
    expect(boards.bots.find((b) => b.id === 'b3')).toBeUndefined();
    const rita = boards.bots[0];
    expect(rita).toMatchObject({
      id: 'b1',
      kind: 'bot',
      games: 4,
      wins: 3,
      losses: 1,
      winPct: 3 / 4,
      gammons: 0,
      backgammons: 1,
      points: 5,
      matches: 1,
      matchesWon: 1,
      currentStreak: 2,
      bestStreak: 2,
    });
    const xena = boards.bots.find((b) => b.id === 'b2');
    expect(xena).toMatchObject({ games: 1, wins: 0, losses: 1, winPct: 0 });
  });

  it('returns empty boards when there are no usable results', () => {
    expect(computeLeaderboards([], profiles, opponents)).toEqual({ players: [], bots: [] });
    expect(computeLeaderboards([r7, r9], profiles, opponents)).toEqual({ players: [], bots: [] });
  });

  it('skips games that do not involve an identity for streak purposes', () => {
    const profiles2 = [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }];
    const g1 = record({ gameKey: 's1', at: 1, white: local('p1', 'A'), black: local('p2', 'B'), winner: 'white' });
    const g2 = record({ gameKey: 's2', at: 2, white: guest('G1'), black: guest('G2'), winner: 'white' });
    const g3 = record({ gameKey: 's3', at: 3, white: local('p1', 'A'), black: guest(), winner: 'white' });
    const g4 = record({ gameKey: 's4', at: 4, white: local('p1', 'A'), black: local('p2', 'B'), winner: 'black' });
    const g5 = record({ gameKey: 's5', at: 5, white: local('p1', 'A'), black: local('p2', 'B'), winner: 'white' });
    const boards = computeLeaderboards([g1, g2, g3, g4, g5], profiles2, []);
    const a = boards.players.find((p) => p.id === 'p1');
    // A: W, W, L, W => best 2, current 1 (the Guest-only game is skipped)
    expect(a).toMatchObject({ wins: 3, losses: 1, bestStreak: 2, currentStreak: 1 });
    const b = boards.players.find((p) => p.id === 'p2');
    // B: L, W, L => best 1, current 0
    expect(b).toMatchObject({ wins: 1, losses: 2, bestStreak: 1, currentStreak: 0 });
  });
});

describe('results — recent results', () => {
  it('returns non-fixture records newest first, with the default and custom limits', () => {
    const results: GameResultRecord[] = [];
    for (let i = 0; i < 15; i += 1) {
      results.push(
        record({
          tableId: 't',
          gameKey: `g${i}`,
          at: 1000 + i,
          white: local('p1', 'A'),
          black: guest(),
          ...(i === 14 ? { fixture: 'bar-entry' } : {}),
        }),
      );
    }
    const recent = recentResults(results);
    expect(recent).toHaveLength(RECENT_RESULT_LIMIT);
    expect(recent[0].gameKey).toBe('g13');
    expect(recent.every((r) => r.fixture === null)).toBe(true);
    expect(recentResults(results, 3).map((r) => r.gameKey)).toEqual(['g13', 'g12', 'g11']);
    expect(recentResults(results, 0)).toEqual([]);
    expect(recentResults(results, 3)).toEqual(
      [...results]
        .reverse()
        .filter((r) => r.fixture === null)
        .slice(0, 3),
    );
  });

  it('uses at then gameKey as a stable newest-first tiebreaker', () => {
    const a = record({ gameKey: 'a', at: 50, white: local('p1', 'A'), black: guest() });
    const b = record({ gameKey: 'b', at: 50, white: local('p1', 'A'), black: guest() });
    expect(recentResults([a, b], 2).map((r) => r.gameKey)).toEqual(['b', 'a']);
    expect(recentResults([b, a], 2).map((r) => r.gameKey)).toEqual(['b', 'a']);
  });
});
