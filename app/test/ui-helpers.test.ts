import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '../src/platform/bridge';
import type { TableView } from '../src/game/controller';
import { applyPlayToPosition, chooseBotDoubleResponse, chooseBotPlay, isBotTurn } from '../src/game/bot';
import { FIXTURE_IDS, getFixture, parseFixture } from '../src/game/fixtures';
import { cloneHistory, lastTurnRecord, sanitizeHistory } from '../src/game/history';
import {
  applyMoveToPosition,
  findMove,
  formatDice,
  formatMove,
  isHit,
  locationKey,
  locationLabel,
  moveToken,
  movesFrom,
  offMovesFrom,
  playerDisplayName,
  playerShortName,
  resultKindLabel,
  sameLocation,
} from '../src/game/notation';
import { checkersOff, pipCount, pipCounts, pipLead } from '../src/game/pips';
import { parseQuery, parseRoute, routeHref, targetFromQuery, modeFromQuery } from '../src/game/router';
import { loadSave, sanitizeSave, SAVE_KEY, SAVE_VERSION, writeSave } from '../src/game/save';
import { generateSeed, isDecimalU64, parseSeed, seedForGame } from '../src/game/seed';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/game/settings';
import { cubeOfferState, offMovesFor, primaryActionFor, statusTextFor } from '../src/ui/table/tableUi';
import type { GameMode, Location, Move, Position } from '../src/game/types';

/** The standard starting position (docs/rules.md §2). */
function initialPosition(): Position {
  const points = new Array<number>(24).fill(0);
  points[23] = 2; // white 24
  points[12] = 5; // white 13
  points[7] = 3; // white 8
  points[5] = 5; // white 6
  points[0] = -2; // black 1
  points[11] = -5; // black 12
  points[16] = -3; // black 17
  points[18] = -5; // black 19
  return { points, bar: [0, 0], off: [0, 0], cube: { value: 1, owner: null }, to_move: 'white' };
}

function memoryStorage(initial: Record<string, string> = {}): StorageAdapter & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    available: true,
    get: (key) => data.get(key) ?? null,
    set: (key, value) => {
      data.set(key, value);
    },
    remove: (key) => {
      data.delete(key);
    },
  };
}

const HOTSEAT: GameMode = 'hotseat';

function baseView(overrides: Partial<TableView> = {}): TableView {
  const position = overrides.position ?? initialPosition();
  return {
    position,
    phase: { kind: 'moving', dice_remaining: [5, 3] },
    legalMoves: [],
    result: null,
    canOfferDouble: false,
    hasLegalMove: true,
    match: { score: [0, 0], target: 7 },
    matchOver: false,
    matchWinner: null,
    gameOverReason: null,
    lastRoll: [5, 3],
    diceNonce: 1,
    turns: [],
    canUndo: true,
    gameNumber: 1,
    mode: 'hotseat',
    target: 7,
    turnNo: 1,
    botTurn: false,
    resultKind: null,
    fixture: null,
    whiteName: 'Elena V.',
    blackName: 'Marcus K.',
    gameKey: '20261219-0',
    whiteProfileId: null,
    blackProfileId: null,
    blackBotId: null,
    ...overrides,
  };
}

describe('seed helpers', () => {
  it('accepts only canonical decimal u64 strings', () => {
    expect(isDecimalU64('0')).toBe(true);
    expect(isDecimalU64('18446744073709551615')).toBe(true);
    expect(isDecimalU64('18446744073709551616')).toBe(false);
    expect(isDecimalU64('abc')).toBe(false);
    expect(isDecimalU64('-1')).toBe(false);
    expect(isDecimalU64('1.5')).toBe(false);
    expect(isDecimalU64(' 42')).toBe(false);
    expect(isDecimalU64('')).toBe(false);
  });

  it('normalizes parsed seeds or rejects them', () => {
    expect(parseSeed('0042')).toBe('42');
    expect(parseSeed(' 7 ')).toBe('7');
    expect(parseSeed('nope')).toBeNull();
    expect(parseSeed(null)).toBeNull();
  });

  it('generates decimal u64 seeds', () => {
    for (let i = 0; i < 20; i += 1) {
      const seed = generateSeed();
      expect(isDecimalU64(seed)).toBe(true);
    }
  });

  it('game 0 uses the base seed and later games are deterministic and distinct', () => {
    expect(seedForGame('20261219', 0)).toBe('20261219');
    const second = seedForGame('20261219', 1);
    expect(second).toBe(seedForGame('20261219', 1));
    expect(second).not.toBe('20261219');
    expect(isDecimalU64(second)).toBe(true);
    expect(seedForGame('20261219', 2)).not.toBe(second);
  });
});

describe('pip counts', () => {
  it('initial position is 167 pips each', () => {
    const position = initialPosition();
    expect(pipCounts(position)).toEqual({ white: 167, black: 167 });
    expect(pipLead(position, 'white')).toBe(0);
  });

  it('a checker on the bar costs 25 and a borne-off checker costs 0', () => {
    const position = initialPosition();
    position.bar = [1, 0]; // one white checker on the bar: +25 pips
    position.points[18] = -4; // one black checker moved from point 19 (6 pips) ...
    position.off = [0, 1]; // ... to the off tray: 0 pips
    expect(pipCount(position, 'white')).toBe(167 + 25);
    expect(pipCount(position, 'black')).toBe(167 - 6);
    expect(pipLead(position, 'white')).toBe(167 - 6 - (167 + 25));
    expect(checkersOff(position, 'white')).toBe(0);
    expect(checkersOff(position, 'black')).toBe(1);
  });

  it('pip lead is positive for the side with fewer pips left', () => {
    const position = initialPosition();
    position.points[23] = 0;
    position.off = [2, 0]; // white has borne off its two 24-point checkers
    expect(pipCount(position, 'white')).toBe(167 - 48);
    expect(pipLead(position, 'white')).toBe(48);
    expect(pipLead(position, 'black')).toBe(-48);
  });
});

describe('move notation + location helpers', () => {
  const point = (p: number): Location => ({ kind: 'point', point: p });

  it('formats locations and moves for buttons and history', () => {
    expect(locationLabel(point(13))).toBe('13');
    expect(locationLabel({ kind: 'bar' })).toBe('bar');
    expect(locationLabel({ kind: 'off' })).toBe('off');
    expect(formatMove({ from: point(13), to: point(8), die: 5 })).toBe('13 → 8 · 5');
    expect(formatMove({ from: { kind: 'bar' }, to: point(20), die: 5 })).toBe('bar → 20 · 5');
    expect(formatMove({ from: point(6), to: { kind: 'off' }, die: 6 })).toBe('6 → off · 6');
    expect(moveToken({ from: point(13), to: point(8), die: 5 })).toBe('13/8');
    expect(moveToken({ from: point(8), to: point(5), die: 3 }, true)).toBe('8/5*');
    expect(formatDice([6, 3])).toBe('6-3');
  });

  it('compares locations and finds moves regardless of object identity', () => {
    expect(sameLocation(point(5), { kind: 'point', point: 5 })).toBe(true);
    expect(sameLocation(point(5), { kind: 'bar' })).toBe(false);
    expect(sameLocation({ kind: 'bar' }, { kind: 'bar' })).toBe(true);
    expect(sameLocation(null, point(5))).toBe(false);
    expect(locationKey(point(5))).toBe('p5');
    expect(locationKey({ kind: 'off' })).toBe('off');
    const moves: Move[] = [
      { from: point(13), to: point(8), die: 5 },
      { from: point(8), to: point(3), die: 5 },
      { from: point(6), to: { kind: 'off' }, die: 6 },
    ];
    expect(findMove(moves, { from: { kind: 'point', point: 13 }, to: point(8), die: 5 })).not.toBeNull();
    expect(findMove(moves, { from: point(13), to: point(8), die: 4 })).toBeNull();
    expect(movesFrom(moves, point(8))).toHaveLength(1);
    expect(movesFrom(moves, null)).toHaveLength(0);
    expect(offMovesFrom(moves, point(6))).toHaveLength(1);
    expect(offMovesFrom(moves, point(13))).toHaveLength(0);
  });

  it('detects blot hits and applies moves to a copied position', () => {
    const position = initialPosition();
    position.to_move = 'white';
    // white 13 -> 12: black has 5 on 12, so no hit possible; place a lone black blot on 10
    position.points[9] = -1;
    const hitMove: Move = { from: point(13), to: point(10), die: 3 };
    expect(isHit(position, hitMove)).toBe(true);
    // hitting a black blot with a bar entry
    const afterHit = applyMoveToPosition(position, hitMove);
    expect(afterHit.points[12]).toBe(4); // white 13 now 4
    expect(afterHit.points[9]).toBe(1); // white landed on 10
    expect(afterHit.bar).toEqual([0, 1]);
    // original is untouched
    expect(position.points[12]).toBe(5);
    expect(position.points[9]).toBe(-1);
    expect(position.bar).toEqual([0, 0]);
    // no hit when only own checkers are there
    expect(isHit(position, { from: point(13), to: point(8), die: 5 })).toBe(false);
    expect(isHit(position, { from: point(6), to: { kind: 'off' }, die: 6 })).toBe(false);
  });

  it('applies bar entries and bear-offs', () => {
    const position = initialPosition();
    position.to_move = 'white';
    position.bar = [1, 0];
    const entered = applyMoveToPosition(position, { from: { kind: 'bar' }, to: point(22), die: 3 });
    expect(entered.bar).toEqual([0, 0]);
    expect(entered.points[21]).toBe(1);
    const off = applyMoveToPosition(position, { from: point(6), to: { kind: 'off' }, die: 6 });
    expect(off.points[5]).toBe(4);
    expect(off.off).toEqual([1, 0]);
  });

  it('formats player names honestly per mode and labels results', () => {
    expect(playerDisplayName('white', 'hotseat')).toBe('Elena V.');
    expect(playerDisplayName('black', 'hotseat')).toBe('Marcus K.');
    expect(playerDisplayName('black', 'computer')).toBe('Computer');
    // optional captured names override the persona defaults
    expect(playerDisplayName('white', 'computer', { white: 'Ada Lovelace', black: 'Rusty' })).toBe('Ada Lovelace');
    expect(playerDisplayName('black', 'computer', { white: 'Ada Lovelace', black: 'Rusty' })).toBe('Rusty');
    expect(playerDisplayName('black', 'hotseat', { black: 'Guest' })).toBe('Guest');
    expect(playerShortName('white', 'hotseat', { white: 'Ada Lovelace' })).toBe('Ada Lovelace');
    expect(resultKindLabel(2, 1)).toBe('Gammon');
    expect(resultKindLabel(3, 1)).toBe('Backgammon');
    expect(resultKindLabel(8, 4)).toBe('Gammon');
    expect(resultKindLabel(4, 4)).toBe('Single game');
    expect(resultKindLabel(4, 1)).toBe('Backgammon');
    // a decline result is at the pre-double value
    expect(resultKindLabel(2, 2)).toBe('Single game');
  });
});

describe('casual bot policy', () => {
  it('only moves the engine-legal first moves of a legal play', () => {
    const plays: Move[][] = [
      [{ from: { kind: 'point', point: 13 }, to: { kind: 'point', point: 8 }, die: 5 }],
      [
        { from: { kind: 'point', point: 8 }, to: { kind: 'point', point: 3 }, die: 5 },
        { from: { kind: 'point', point: 6 }, to: { kind: 'point', point: 5 }, die: 1 },
      ],
    ];
    const position = initialPosition();
    const chosen = chooseBotPlay(plays, position, 'black', '12345', 1);
    expect(chosen).not.toBeNull();
    expect(chosen?.[0]).toBeDefined();
    expect(findMove(plays.flat(), chosen?.[0] as Move)).not.toBeNull();
    // deterministic for the same seed/salt
    expect(chooseBotPlay(plays, position, 'black', '12345', 1)).toEqual(chosen);
    // previews match the full play
    expect(applyPlayToPosition(position, chosen as Move[]).points).toHaveLength(24);
  });

  it('returns null when there is nothing legal to play', () => {
    expect(chooseBotPlay([], initialPosition(), 'black', '1', 0)).toBeNull();
    expect(chooseBotPlay([[]], initialPosition(), 'black', '1', 0)).toBeNull();
  });

  it('accepts a double when level and declines when far behind', () => {
    const position = initialPosition();
    expect(chooseBotDoubleResponse(position, 'black', 2)).toBe('accept');
    // bot (black) far behind: all 15 black checkers stuck on the bar
    const behind = initialPosition();
    behind.points = behind.points.map((raw) => (raw < 0 ? 0 : raw));
    behind.bar = [0, 15];
    expect(pipCount(behind, 'black') - pipCount(behind, 'white')).toBeGreaterThan(40);
    expect(chooseBotDoubleResponse(behind, 'black', 2)).toBe('decline');
  });

  it('acts only as black on its own turn in computer mode', () => {
    const base = { mode: 'computer' as const, phase: 'preroll', gameOver: false };
    expect(isBotTurn({ ...base, toMove: 'black' })).toBe(true);
    expect(isBotTurn({ ...base, toMove: 'white' })).toBe(false);
    expect(isBotTurn({ ...base, toMove: 'black', mode: 'hotseat' })).toBe(false);
    expect(isBotTurn({ ...base, toMove: 'black', phase: 'gameover', gameOver: true })).toBe(false);
    expect(isBotTurn({ ...base, toMove: 'white', phase: 'cubeoffered' })).toBe(true);
    expect(isBotTurn({ ...base, toMove: 'black', phase: 'cubeoffered' })).toBe(false);
    expect(isBotTurn({ ...base, toMove: 'black', phase: 'openingroll' })).toBe(false);
  });
});

describe('history sanitisation', () => {
  it('keeps valid turns/events and drops malformed records', () => {
    const raw = [
      { kind: 'turn', no: 1, player: 'white', dice: [6, 3], tokens: ['13/7', '7/4'], opening: true },
      { kind: 'turn', no: 'x', player: 'purple', dice: [1, 1], tokens: [] },
      { kind: 'event', text: 'Elena offers a double to 2', tone: 'cube' },
      { kind: 'event', text: '', tone: 'cube' },
      null,
      { kind: 'turn', no: 2, player: 'black', dice: 'oops', tokens: [1, 'x', '13/7'] },
      { kind: 'event', text: 'Game over', tone: 'weird' },
    ];
    const clean = sanitizeHistory(raw);
    expect(clean).toHaveLength(4);
    expect(clean[0]).toMatchObject({ kind: 'turn', no: 1, player: 'white', dice: [6, 3], opening: true });
    expect(clean[1]).toMatchObject({ kind: 'event', text: 'Elena offers a double to 2', tone: 'cube' });
    expect(clean[2]).toMatchObject({ kind: 'turn', no: 2, player: 'black', dice: null, tokens: ['x', '13/7'] });
    // opening with no tokens is still an opening turn; malformed dice become null
    expect(clean[3]).toMatchObject({ kind: 'event', tone: 'info' });
    expect(sanitizeHistory('nope')).toEqual([]);
  });

  it('clones deeply and finds the last turn', () => {
    const original = sanitizeHistory([
      { kind: 'turn', no: 1, player: 'white', dice: [6, 3], tokens: ['13/7'], opening: true },
      { kind: 'event', text: 'Game begins', tone: 'info' },
    ]);
    const copy = cloneHistory(original);
    expect(copy).toEqual(original);
    expect(copy[0]).not.toBe(original[0]);
    expect(lastTurnRecord(original)?.no).toBe(1);
    expect(lastTurnRecord([])).toBeNull();
  });
});

describe('settings sanitisation + persistence', () => {
  it('falls back to defaults for junk', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ shadows: 'yes', camera: 'bird', sound: 0 })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ reduceMotion: true }).reduceMotion).toBe(true);
    expect(sanitizeSettings({ shadows: false, camera: 'top', sound: false })).toMatchObject({
      shadows: false,
      camera: 'top',
      sound: false,
      toneMapping: true,
      highlights: true,
      diceAnimation: true,
    });
  });
});

describe('save file sanitisation', () => {
  const valid = {
    version: SAVE_VERSION,
    savedAt: 1234,
    gameSnapshot: '{"version":1}',
    matchSnapshot: '{"version":1}',
    target: 7,
    mode: 'hotseat',
    history: [],
    settings: DEFAULT_SETTINGS,
    extras: {
      turnNo: 3,
      moveCount: 5,
      gameNumber: 2,
      seedBase: '42',
      seedCursor: 2,
      lastRoll: [6, 1],
      diceNonce: 4,
      gameOverReason: null,
    },
  };

  it('accepts a well-formed payload and fills missing extras', () => {
    const clean = sanitizeSave(valid);
    expect(clean).not.toBeNull();
    expect(clean?.target).toBe(7);
    expect(clean?.extras.lastRoll).toEqual([6, 1]);
    // names are optional in older saves: persona defaults by mode
    expect(clean?.extras.whiteName).toBe('Elena V.');
    expect(clean?.extras.blackName).toBe('Marcus K.');
    const minimal = sanitizeSave({
      ...valid,
      extras: { seedBase: 'not-a-seed', gameNumber: 0, lastRoll: [9, 9], gameOverReason: 'nope' },
    });
    expect(minimal).not.toBeNull();
    expect(minimal?.extras.seedBase).toBe('0');
    expect(minimal?.extras.gameNumber).toBe(1);
    expect(minimal?.extras.lastRoll).toBeNull();
    expect(minimal?.extras.gameOverReason).toBeNull();
  });

  it('rejects missing snapshots, wrong versions and bad modes', () => {
    expect(sanitizeSave(null)).toBeNull();
    expect(sanitizeSave({ ...valid, version: 2 })).toBeNull();
    expect(sanitizeSave({ ...valid, gameSnapshot: '' })).toBeNull();
    expect(sanitizeSave({ ...valid, matchSnapshot: 42 })).toBeNull();
    expect(sanitizeSave({ ...valid, mode: 'online' })).toBeNull();
    expect(sanitizeSave({ ...valid, target: 0 })).toBeNull();
  });

  it('loadSave reports corrupt payloads and never throws', () => {
    const empty = memoryStorage();
    expect(loadSave(empty)).toEqual({ save: null, corrupt: false });

    const corrupt = memoryStorage({ [SAVE_KEY]: '{not json' });
    expect(loadSave(corrupt)).toEqual({ save: null, corrupt: true });

    const wrong = memoryStorage({ [SAVE_KEY]: JSON.stringify({ ...valid, version: 99 }) });
    expect(loadSave(wrong)).toEqual({ save: null, corrupt: true });

    const good = memoryStorage();
    writeSave(good, sanitizeSave(valid) as NonNullable<ReturnType<typeof sanitizeSave>>);
    const loaded = loadSave(good);
    expect(loaded.corrupt).toBe(false);
    expect(loaded.save?.target).toBe(7);
  });
});

describe('hash route + query parsing', () => {
  it('maps hashes to routes, defaulting to lobby', () => {
    expect(parseRoute('#/lobby')).toBe('lobby');
    expect(parseRoute('#/table')).toBe('table');
    expect(parseRoute('#/settings')).toBe('settings');
    expect(parseRoute('#/profiles')).toBe('profiles');
    expect(parseRoute('#table')).toBe('table');
    expect(parseRoute('#/table?x=1')).toBe('table');
    expect(parseRoute('')).toBe('lobby');
    expect(parseRoute('#/nope')).toBe('lobby');
    expect(routeHref('table')).toBe('#/table');
  });

  it('rejects invalid seed / match / mode query values', () => {
    expect(parseQuery('?seed=20261219&match=7&mode=computer')).toEqual({
      seed: '20261219',
      match: 7,
      mode: 'computer',
      fixture: null,
    });
    expect(parseQuery('?seed=abc&match=4&mode=online')).toEqual({ seed: null, match: null, mode: null, fixture: null });
    expect(parseQuery('?seed=18446744073709551616')).toEqual({ seed: null, match: null, mode: null, fixture: null });
    expect(parseQuery('')).toEqual({ seed: null, match: null, mode: null, fixture: null });
    expect(parseQuery('?fixture=endgame-single').fixture).toBe('endgame-single');
    expect(parseQuery('?fixture=../etc/passwd').fixture).toBeNull();
    expect(targetFromQuery(parseQuery('?match=11'))).toBe(11);
    expect(targetFromQuery(parseQuery(''))).toBe(7);
    expect(modeFromQuery(parseQuery('?mode=computer'))).toBe('computer');
    expect(modeFromQuery(parseQuery(''))).toBe('hotseat');
  });
});

describe('QA fixtures (documented ?fixture= seam)', () => {
  it('exposes only known fixture ids', () => {
    expect(FIXTURE_IDS).toEqual(['endgame-single', 'endgame-backgammon', 'bar-entry', 'tutorial-move', 'tutorial-hit']);
    expect(parseFixture('endgame-single')).toBe('endgame-single');
    expect(parseFixture('nope')).toBeNull();
    expect(parseFixture(null)).toBeNull();
    expect(getFixture('bar-entry')?.position.to_move).toBe('white');
    expect(getFixture('nope')).toBeNull();
  });

  it('fixture positions are structurally legal 15-checker positions', () => {
    for (const id of FIXTURE_IDS) {
      const fixture = getFixture(id);
      expect(fixture).not.toBeNull();
      const position = fixture?.position;
      if (position === undefined) continue;
      const white = position.points.reduce((sum, raw) => sum + Math.max(0, raw), 0) + position.bar[0] + position.off[0];
      const black = position.points.reduce((sum, raw) => sum + Math.max(0, -raw), 0) + position.bar[1] + position.off[1];
      expect(white).toBe(15);
      expect(black).toBe(15);
      expect(position.cube).toEqual({ value: 1, owner: null });
      // nobody has a block of both colours on a point
      expect(position.points.every((raw) => Number.isInteger(raw))).toBe(true);
    }
    const single = getFixture('endgame-single')?.position;
    expect(single?.off).toEqual([14, 1]);
    expect(single?.points[0]).toBe(1);
    expect(single?.points[23]).toBe(-14);
    const backgammon = getFixture('endgame-backgammon')?.position;
    expect(backgammon?.points[2]).toBe(-1);
    expect(backgammon?.off).toEqual([14, 0]);
    const barEntry = getFixture('bar-entry')?.position;
    expect(barEntry?.bar).toEqual([1, 0]);
  });
});

describe('table UI logic', () => {
  const point = (p: number): Location => ({ kind: 'point', point: p });

  it('offers contextual primary CTAs, never an inert confirm', () => {
    expect(primaryActionFor(baseView({ phase: { kind: 'openingroll', dice_remaining: null }, legalMoves: [] }), HOTSEAT).label).toBe('Roll to start');
    expect(primaryActionFor(baseView({ phase: { kind: 'preroll', dice_remaining: null }, legalMoves: [] }), HOTSEAT).label).toBe('Roll dice');
    expect(primaryActionFor(baseView({ legalMoves: [] }), HOTSEAT)).toMatchObject({ label: 'Pass turn', enabled: true, kind: 'pass' });
    const moving = primaryActionFor(baseView({ legalMoves: [{ from: point(13), to: point(8), die: 5 }] }), HOTSEAT);
    expect(moving.enabled).toBe(false);
    expect(moving.label).not.toBe('Confirm move');
    expect(primaryActionFor(baseView({ phase: { kind: 'cubeoffered', dice_remaining: null }, legalMoves: [] }), HOTSEAT).label).toBe('Accept double');
    expect(primaryActionFor(baseView({ phase: { kind: 'gameover', dice_remaining: null }, legalMoves: [], result: { winner: 'white', points: 2 }, match: { score: [2, 0], target: 7 } }), HOTSEAT).label).toBe('Next game');
    const matchOver = primaryActionFor(
      baseView({ phase: { kind: 'gameover', dice_remaining: null }, legalMoves: [], result: { winner: 'white', points: 3 }, match: { score: [7, 3], target: 7 }, matchOver: true, matchWinner: 'white' }),
      HOTSEAT,
    );
    expect(matchOver.label).toBe('New match');
    const bot = primaryActionFor(baseView({ botTurn: true, mode: 'computer' }), 'computer');
    expect(bot.enabled).toBe(false);
  });

  it('only enables the cube offer before rolling and when allowed', () => {
    const preroll = baseView({ phase: { kind: 'preroll', dice_remaining: null }, canOfferDouble: true, legalMoves: [], lastRoll: null });
    expect(cubeOfferState(preroll, HOTSEAT)).toMatchObject({ enabled: true, nextValue: 2 });
    expect(cubeOfferState(baseView({ canOfferDouble: false }), HOTSEAT).reason).toBe('Offer before rolling');
    expect(
      cubeOfferState(
        baseView({
          phase: { kind: 'preroll', dice_remaining: null },
          canOfferDouble: false,
          position: { ...initialPosition(), cube: { value: 4, owner: 'white' }, to_move: 'black' },
        }),
        HOTSEAT,
      ).reason,
    ).toBe('Only Elena V. may redouble');
    expect(
      cubeOfferState(baseView({ phase: { kind: 'preroll', dice_remaining: null }, canOfferDouble: false, position: { ...initialPosition(), cube: { value: 64, owner: 'white' } } }), HOTSEAT).reason,
    ).toBe('Cube at 64 — no redouble');
    expect(cubeOfferState(baseView({ botTurn: true, mode: 'computer' }), 'computer').enabled).toBe(false);
    expect(
      cubeOfferState(
        baseView({
          phase: { kind: 'preroll', dice_remaining: null },
          canOfferDouble: false,
          crawfordGame: true,
        }),
        HOTSEAT,
      ).reason,
    ).toBe('Crawford game — cube out of play');
  });

  it('lists bear-off moves for the selected source only', () => {
    const legalMoves: Move[] = [
      { from: point(6), to: { kind: 'off' }, die: 6 },
      { from: point(13), to: point(8), die: 5 },
    ];
    const view = baseView({ legalMoves });
    expect(offMovesFor(view, point(6))).toHaveLength(1);
    expect(offMovesFor(view, point(13))).toHaveLength(0);
    expect(offMovesFor(view, null)).toHaveLength(0);
  });

  it('builds honest live status text for the phases', () => {
    const opening = baseView({ phase: { kind: 'openingroll', dice_remaining: null }, legalMoves: [] });
    expect(statusTextFor(opening, HOTSEAT, null)).toMatch(/Opening roll/);
    const pass = baseView({ legalMoves: [] });
    expect(statusTextFor(pass, HOTSEAT, null)).toMatch(/no legal move/i);
    const bot = baseView({ botTurn: true, mode: 'computer', blackName: 'Computer' });
    expect(statusTextFor(bot, 'computer', null)).toMatch(/Computer/);
    const offered = baseView({ phase: { kind: 'cubeoffered', dice_remaining: null }, legalMoves: [], position: { ...initialPosition(), cube: { value: 2, owner: null } } });
    expect(statusTextFor(offered, HOTSEAT, null)).toContain('offers a double to 4');
  });
});
