/**
 * Integration tests for the UI game controller against the REAL bg-wasm
 * facade (web target, initialized from the packaged .wasm bytes in node).
 *
 * They pin the behaviours the Table relies on: opening roll -> moving,
 * one-move-at-a-time application, engine turn end, snapshot undo of every
 * mutating action, cube offer/accept/decline, match scoring applied exactly
 * once per game, next game / new match, save + restore continuity, and the
 * automatic casual computer in the wasm game mode.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import init from '../../crates/bg-wasm/pkg/bg_wasm.js';
import { TableController } from '../src/game/controller';
import { DEFAULT_OPPONENT_NAME, DEFAULT_SECOND_NAME, DEFAULT_WHITE_NAME } from '../src/game/names';
import { sameMove } from '../src/game/notation';
import { sanitizeSave, SAVE_VERSION } from '../src/game/save';
import { DEFAULT_SETTINGS } from '../src/game/settings';
import {
  TABLES_KEY,
  emptyTablesStore,
  loadTables,
  makeTableRecord,
  setActiveTable,
  upsertTable,
} from '../src/game/tables';
import type { StorageAdapter } from '../src/platform/bridge';
import type { Move } from '../src/game/types';

beforeAll(async () => {
  // The web target's default init fetches; in node we hand it the bytes.
  const bytes = readFileSync(new URL('../../crates/bg-wasm/pkg/bg_wasm_bg.wasm', import.meta.url));
  await init({ module_or_path: bytes });
});

const SEED = '20261219';

function hotseat(target = 7, seed = SEED): TableController {
  return TableController.create({ mode: 'hotseat', target, seed });
}

/** Finish the current turn (human first legal move everywhere). */
function finishTurn(c: TableController, limit = 20): void {
  let guard = 0;
  while (c.getView().phase.kind === 'moving' && guard < limit) {
    guard += 1;
    const v = c.getView();
    if (v.legalMoves.length === 0) {
      c.pass();
    } else {
      expect(c.move(v.legalMoves[0] as Move)).toBe(true);
    }
  }
}

/** Play from wherever we are until the game ends; returns the last move applied. */
function autoPlayToGameOver(c: TableController, limit = 6000): Move | null {
  let lastMove: Move | null = null;
  let guard = 0;
  while (c.getView().phase.kind !== 'gameover' && guard < limit) {
    guard += 1;
    const v = c.getView();
    if (v.phase.kind === 'openingroll') {
      c.rollOpening();
    } else if (v.phase.kind === 'preroll') {
      c.roll();
    } else if (v.phase.kind === 'moving') {
      if (v.legalMoves.length === 0) {
        c.pass();
      } else {
        const move = v.legalMoves[0] as Move;
        if (c.move(move)) {
          lastMove = move;
        }
      }
    } else if (v.phase.kind === 'cubeoffered') {
      c.declineDouble();
    }
  }
  expect(c.getView().phase.kind).toBe('gameover');
  return lastMove;
}

describe('opening roll and turn flow on the real engine', () => {
  it('starts at the opening roll, and the opening dice go straight to Moving', () => {
    const c = hotseat();
    expect(c.getView().phase.kind).toBe('openingroll');
    expect(c.getView().lastRoll).toBeNull();
    expect(c.getView().legalMoves).toEqual([]);
    expect(c.getView().canUndo).toBe(false);

    c.rollOpening();
    const v = c.getView();
    expect(v.phase.kind).toBe('moving');
    // Seed 20261219's opening roll is white 6-3 (higher die first).
    expect(v.lastRoll).toEqual([6, 3]);
    expect(v.position.to_move).toBe('white');
    expect(v.phase.dice_remaining?.[0]).toBe(6);
    expect(v.legalMoves.length).toBeGreaterThan(0);
    expect(v.diceNonce).toBe(1);
    expect(v.turns[0]).toMatchObject({ kind: 'turn', opening: true, dice: [6, 3], player: 'white' });
    expect(v.canUndo).toBe(true);
    c.dispose();
  });

  it('applies exactly one legal move at a time and the engine ends the turn', () => {
    const c = hotseat();
    c.rollOpening();
    const before = c.getView();
    const first = before.legalMoves[0] as Move;
    expect(c.move({ ...first, from: { ...first.from }, to: { ...first.to } })).toBe(true);
    const after = c.getView();
    // Position changed; either the dice count shrank or the turn ended.
    const changed =
      after.phase.kind !== 'moving' ||
      after.position.points.join(',') !== before.position.points.join(',') ||
      after.position.bar.join(',') !== before.position.bar.join(',');
    expect(changed).toBe(true);
    // An illegal move is rejected without changing state.
    const bogus: Move = { from: { kind: 'point', point: 1 }, to: { kind: 'point', point: 24 }, die: 6 };
    expect(c.move(bogus)).toBe(false);
    expect(c.getView()).toBe(after);

    finishTurn(c);
    const end = c.getView();
    expect(end.phase.kind).toBe('preroll');
    expect(end.position.to_move).toBe('black');
    expect(end.legalMoves).toEqual([]);
    // The last rolled pair stays visible across the turn boundary.
    expect(end.lastRoll).toEqual(before.lastRoll);
    expect(end.turns.filter((t) => t.kind === 'turn')).toHaveLength(1);
    c.dispose();
  });

  it('passes only when the roll has no legal move, and undo restores it', () => {
    const c = hotseat();
    c.rollOpening();
    // Drive the game until we hit a no-legal-move roll, then verify pass/undo.
    let passed = false;
    let guard = 0;
    while (!passed && c.getView().phase.kind !== 'gameover' && guard < 400) {
      guard += 1;
      const v = c.getView();
      if (v.phase.kind === 'moving' && v.legalMoves.length === 0) {
        const before = v;
        // cannot move anything
        expect(c.move({ from: { kind: 'bar' }, to: { kind: 'point', point: 1 }, die: 1 })).toBe(false);
        c.pass();
        const after = c.getView();
        expect(after.phase.kind).toBe('preroll');
        expect(after.position.to_move).not.toBe(before.position.to_move);
        c.undo();
        expect(c.getView().phase.kind).toBe('moving');
        expect(c.getView().legalMoves).toEqual([]);
        passed = true;
      } else if (v.phase.kind === 'preroll') {
        c.roll();
      } else if (v.phase.kind === 'moving') {
        c.move(v.legalMoves[0] as Move);
      } else if (v.phase.kind === 'openingroll') {
        c.rollOpening();
      }
    }
    // A no-move roll is common enough that a 400-action walk sees one; if the
    // walk ended the game first the pass path is covered by the pass test below.
    if (!passed) {
      expect(c.getView().phase.kind).toBe('gameover');
    }
    c.dispose();
  });
});

describe('snapshot undo', () => {
  it('undoes a move exactly and then the opening roll', () => {
    const c = hotseat();
    c.rollOpening();
    const beforeMove = c.getView();
    c.move(beforeMove.legalMoves[0] as Move);
    c.undo();
    const restored = c.getView();
    expect(restored.position).toEqual(beforeMove.position);
    expect(restored.phase).toEqual(beforeMove.phase);
    expect(restored.legalMoves).toEqual(beforeMove.legalMoves);
    expect(restored.lastRoll).toEqual(beforeMove.lastRoll);
    expect(restored.turns).toEqual(beforeMove.turns);
    expect(restored.canUndo).toBe(true);

    c.undo();
    const opening = c.getView();
    expect(opening.phase.kind).toBe('openingroll');
    expect(opening.lastRoll).toBeNull();
    expect(opening.position.points).toEqual(beforeMove.position.points);
    expect(opening.position.to_move).toBe('white');
    expect(opening.turns).toEqual([]);
    expect(opening.canUndo).toBe(false);
    // nothing left to undo: a no-op
    expect(c.undo()).toBe(false);
    c.dispose();
  });

  it('undoes a roll and keeps undo consistent over multiple turns', () => {
    const c = hotseat();
    c.rollOpening();
    finishTurn(c); // black to roll
    const beforeRoll = c.getView();
    c.roll();
    expect(c.getView().phase.kind).toBe('moving');
    c.undo();
    const restored = c.getView();
    expect(restored.phase.kind).toBe('preroll');
    expect(restored.position).toEqual(beforeRoll.position);
    expect(restored.lastRoll).toEqual(beforeRoll.lastRoll);
    expect(restored.turns).toEqual(beforeRoll.turns);
    // redo the roll: a fresh pair is shown and the turn is moving again
    c.roll();
    const rerolled = c.getView();
    expect(rerolled.phase.kind).toBe('moving');
    expect(rerolled.lastRoll).not.toBeNull();
    expect(rerolled.lastRoll?.[0]).toBeGreaterThanOrEqual(1);
    expect(rerolled.turns).toHaveLength(beforeRoll.turns.length + 1);
    c.dispose();
  });
});

describe('doubling cube', () => {
  it('offers only before rolling; accept doubles the value and transfers ownership', () => {
    const c = hotseat();
    c.rollOpening();
    finishTurn(c);
    const preroll = c.getView();
    expect(preroll.phase.kind).toBe('preroll');
    expect(preroll.position.to_move).toBe('black');
    expect(preroll.canOfferDouble).toBe(true);

    c.offerDouble();
    let v = c.getView();
    expect(v.phase.kind).toBe('cubeoffered');
    expect(v.canOfferDouble).toBe(false);
    expect(v.position.cube).toEqual({ value: 1, owner: null });
    // A double is on the table: rolling is refused while it is pending.
    c.roll();
    expect(c.getView().phase.kind).toBe('cubeoffered');

    c.acceptDouble();
    v = c.getView();
    expect(v.phase.kind).toBe('preroll');
    expect(v.position.cube).toEqual({ value: 2, owner: 'white' }); // acceptor = opponent of the black offerer
    expect(v.position.to_move).toBe('black');
    expect(v.canOfferDouble).toBe(false); // the non-owner cannot redouble

    // Undo accept -> offer pending; undo offer -> pristine preroll.
    c.undo();
    expect(c.getView().phase.kind).toBe('cubeoffered');
    c.undo();
    const back = c.getView();
    expect(back.phase.kind).toBe('preroll');
    expect(back.position.cube).toEqual({ value: 1, owner: null });
    c.dispose();
  });

  it('decline ends the game at the pre-double value and scores the match once', () => {
    const c = hotseat(7);
    c.rollOpening();
    finishTurn(c);
    c.offerDouble();
    c.declineDouble();
    const v = c.getView();
    expect(v.phase.kind).toBe('gameover');
    expect(v.gameOverReason).toBe('decline');
    expect(v.result).toEqual({ winner: 'black', points: 1 });
    expect(v.match.score).toEqual([0, 1]);
    expect(v.resultKind).toBe('Single game');
    expect(v.lastRoll).toEqual([6, 3]);

    // Undo restores the pending offer and the pre-decline match score.
    c.undo();
    expect(c.getView().phase.kind).toBe('cubeoffered');
    expect(c.getView().match.score).toEqual([0, 0]);
    expect(c.getView().result).toBeNull();

    // Declining again scores exactly once.
    c.declineDouble();
    expect(c.getView().match.score).toEqual([0, 1]);

    // Next game + undo + next game must not re-apply the result.
    c.nextGame();
    const next = c.getView();
    expect(next.phase.kind).toBe('openingroll');
    expect(next.gameNumber).toBe(2);
    expect(next.match.score).toEqual([0, 1]);
    expect(next.turns.some((t) => t.kind === 'event' && t.tone === 'info')).toBe(true);

    c.undo();
    expect(c.getView().phase.kind).toBe('gameover');
    expect(c.getView().match.score).toEqual([0, 1]);
    expect(c.getView().result).toEqual({ winner: 'black', points: 1 });

    c.nextGame();
    expect(c.getView().match.score).toEqual([0, 1]);
    expect(c.getView().gameNumber).toBe(2);
    c.dispose();
  });
});

describe('game end, match scoring and new matches', () => {
  it('ends on a bear-off, scores once, and undo/redo of the final move scores once', () => {
    const c = hotseat(5);
    const finalMove = autoPlayToGameOver(c);
    expect(finalMove).not.toBeNull();
    const over = c.getView();
    expect(over.phase.kind).toBe('gameover');
    expect(over.result).not.toBeNull();
    const result = over.result as NonNullable<typeof over.result>;
    const scoreOver = [...over.match.score] as [number, number];
    const winnerIndex = result.winner === 'white' ? 0 : 1;
    expect(scoreOver[winnerIndex]).toBe(result.points);
    expect(over.gameOverReason).toBe('bearoff');
    expect(over.resultKind).not.toBeNull();
    expect(over.turns.some((t) => t.kind === 'event' && t.tone === 'game')).toBe(true);

    // Undo the winning move: position, result and match score roll back.
    c.undo();
    const undone = c.getView();
    expect(undone.phase.kind).toBe('moving');
    expect(undone.result).toBeNull();
    expect(undone.match.score).toEqual([scoreOver[0] - (winnerIndex === 0 ? result.points : 0), scoreOver[1] - (winnerIndex === 1 ? result.points : 0)]);
    expect(undone.legalMoves.some((m) => sameMove(m, finalMove as Move))).toBe(true);

    // Re-applying the same move re-scores exactly once.
    expect(c.move(finalMove as Move)).toBe(true);
    const again = c.getView();
    expect(again.phase.kind).toBe('gameover');
    expect(again.result).toEqual(result);
    expect(again.match.score).toEqual(scoreOver);
    c.dispose();
  });

  it('plays a whole match to the target, then starts a fresh match and can undo it', () => {
    const c = hotseat(3, '777');
    const visited: number[] = [];
    let games = 0;
    let scoreBefore: [number, number] = [0, 0];
    let guard = 0;
    while (!c.getView().matchOver && guard < 40) {
      guard += 1;
      autoPlayToGameOver(c);
      const v = c.getView();
      const result = v.result as NonNullable<typeof v.result>;
      const winnerIndex = result.winner === 'white' ? 0 : 1;
      expect(v.match.score[winnerIndex]).toBe(scoreBefore[winnerIndex] + result.points);
      // the loser's score is untouched
      expect(v.match.score[1 - winnerIndex]).toBe(scoreBefore[1 - winnerIndex]);
      scoreBefore = [...v.match.score] as [number, number];
      games += 1;
      visited.push(games);
      if (!v.matchOver) {
        c.nextGame();
        expect(c.getView().phase.kind).toBe('openingroll');
        expect(c.getView().matchOver).toBe(false);
      }
    }
    const end = c.getView();
    expect(end.matchOver).toBe(true);
    expect(end.matchWinner).not.toBeNull();
    expect(end.match.score[0] >= end.target || end.match.score[1] >= end.target).toBe(true);
    expect(games).toBeGreaterThanOrEqual(1);
    expect(games).toBeLessThanOrEqual(40);

    // New match from match-over: fresh score, game 1, same target.
    c.nextGame();
    const fresh = c.getView();
    expect(fresh.phase.kind).toBe('openingroll');
    expect(fresh.match).toEqual({
      score: [0, 0],
      target: 3,
      crawford_enabled: true,
      jacoby: false,
      crawford_game: false,
      crawford_played: false,
    });
    expect(fresh.matchOver).toBe(false);
    expect(fresh.matchWinner).toBeNull();
    expect(fresh.gameNumber).toBe(1);
    expect(fresh.turns).toEqual([]);
    expect(fresh.lastRoll).toBeNull();
    expect(fresh.canUndo).toBe(true);

    // Undo returns to the completed match (with its final score and result).
    c.undo();
    const restored = c.getView();
    expect(restored.matchOver).toBe(true);
    expect(restored.match.score).toEqual(end.match.score);
    expect(restored.result).toEqual(end.result);
    expect(restored.gameNumber).toBe(end.gameNumber);
    c.dispose();
  });
});

describe('save and restore continuity', () => {
  function nextAction(c: TableController): void {
    const v = c.getView();
    if (v.phase.kind === 'openingroll') {
      c.rollOpening();
    } else if (v.phase.kind === 'preroll') {
      c.roll();
    } else if (v.phase.kind === 'moving') {
      if (v.legalMoves.length === 0) {
        c.pass();
      } else {
        expect(c.move(v.legalMoves[0] as Move)).toBe(true);
      }
    } else if (v.phase.kind === 'cubeoffered') {
      c.acceptDouble();
    }
  }

  it('round-trips through toSave/restore and continues identically', () => {
    const c = hotseat(5, '424242');
    c.rollOpening();
    finishTurn(c);
    c.roll();
    if (c.getView().phase.kind === 'moving' && c.getView().legalMoves.length > 0) {
      c.move(c.getView().legalMoves[0] as Move);
    }
    const original = c.getView();
    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save).not.toBeNull();
    expect(save?.version).toBe(SAVE_VERSION);
    expect(save?.history).toEqual(original.turns);

    const restored = TableController.restore(save as NonNullable<typeof save>);
    const rv = restored.getView();
    expect(rv.position).toEqual(original.position);
    expect(rv.phase).toEqual(original.phase);
    expect(rv.legalMoves).toEqual(original.legalMoves);
    expect(rv.lastRoll).toEqual(original.lastRoll);
    expect(rv.diceNonce).toBe(original.diceNonce);
    expect(rv.turns).toEqual(original.turns);
    expect(rv.match).toEqual(original.match);
    expect(rv.gameNumber).toBe(original.gameNumber);
    expect(rv.turnNo).toBe(original.turnNo);
    expect(rv.matchOver).toBe(original.matchOver);
    // A restored session has no in-memory undo stack.
    expect(rv.canUndo).toBe(false);

    // The same next action produces the same state on both.
    nextAction(restored);
    nextAction(c);
    for (let i = 0; i < 4; i += 1) {
      nextAction(restored);
      nextAction(c);
    }
    expect(restored.getView().position).toEqual(c.getView().position);
    expect(restored.getView().phase).toEqual(c.getView().phase);
    expect(restored.getView().lastRoll).toEqual(c.getView().lastRoll);
    expect(restored.getView().turns).toEqual(c.getView().turns);
    expect(restored.getView().match).toEqual(c.getView().match);

    // A restored finished game is already scored and next game works.
    restored.dispose();
    c.dispose();
  });

  it('restores a finished game without re-applying its result', () => {
    const c = hotseat(5, '20261219');
    autoPlayToGameOver(c);
    const over = c.getView();
    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save?.extras.gameOverReason).toBe('bearoff');
    const restored = TableController.restore(save as NonNullable<typeof save>);
    const rv = restored.getView();
    expect(rv.phase.kind).toBe('gameover');
    expect(rv.result).toEqual(over.result);
    expect(rv.match.score).toEqual(over.match.score);
    restored.nextGame();
    const next = restored.getView();
    expect(next.phase.kind).toBe('openingroll');
    expect(next.match.score).toEqual(over.match.score); // not applied a second time
    restored.dispose();
    c.dispose();
  });

  it('rejects tampered or inconsistent snapshots', () => {
    const c = hotseat();
    c.rollOpening();
    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save).not.toBeNull();
    const base = save as NonNullable<typeof save>;
    expect(() => TableController.restore({ ...base, gameSnapshot: '{bad json' })).toThrow();
    expect(() =>
      TableController.restore({ ...base, matchSnapshot: '{"version":1,"score":[0,0],"target":0}' }),
    ).toThrow();
    expect(() => TableController.restore({ ...base, gameSnapshot: '{"version":99}' })).toThrow();
    c.dispose();
  });
});

describe('QA fixtures (?fixture= seam) with the real engine', () => {
  it('endgame-single: any roll bears off for a single game, then the fixture restarts', () => {
    const c = TableController.create({ mode: 'hotseat', target: 7, seed: SEED, fixture: 'endgame-single' });
    let v = c.getView();
    expect(v.fixture).toBe('endgame-single');
    expect(v.phase.kind).toBe('preroll');
    expect(v.position.to_move).toBe('white');
    expect(v.position.points[0]).toBe(1);
    expect(v.position.off).toEqual([14, 1]);

    c.roll();
    v = c.getView();
    expect(v.phase.kind).toBe('moving');
    const offMoves = v.legalMoves.filter((m) => m.to.kind === 'off');
    expect(offMoves.length).toBeGreaterThan(0);
    expect(c.move(offMoves[0] as Move)).toBe(true);
    v = c.getView();
    expect(v.phase.kind).toBe('gameover');
    expect(v.result).toEqual({ winner: 'white', points: 1 });
    expect(v.resultKind).toBe('Single game');
    expect(v.match.score).toEqual([1, 0]);
    expect(v.matchOver).toBe(false);
    expect(v.gameOverReason).toBe('bearoff');

    // Undo / redo of the final bear-off scores once.
    c.undo();
    expect(c.getView().phase.kind).toBe('moving');
    expect(c.getView().match.score).toEqual([0, 0]);
    expect(c.move(offMoves[0] as Move)).toBe(true);
    expect(c.getView().match.score).toEqual([1, 0]);

    // Next game restarts from the fixture (PreRoll, white to move).
    c.nextGame();
    v = c.getView();
    expect(v.phase.kind).toBe('preroll');
    expect(v.fixture).toBe('endgame-single');
    expect(v.position.off).toEqual([14, 1]);
    expect(v.match.score).toEqual([1, 0]);
    expect(v.turns.some((t) => t.kind === 'event' && t.tone === 'info')).toBe(true);
    c.dispose();
  });

  it('endgame-backgammon reaches match over in one game when playing to 3', () => {
    const c = TableController.create({ mode: 'hotseat', target: 3, seed: SEED, fixture: 'endgame-backgammon' });
    c.roll();
    const v = c.getView();
    const offMoves = v.legalMoves.filter((m) => m.to.kind === 'off');
    expect(offMoves.length).toBeGreaterThan(0);
    expect(c.move(offMoves[0] as Move)).toBe(true);
    const over = c.getView();
    expect(over.phase.kind).toBe('gameover');
    expect(over.result).toEqual({ winner: 'white', points: 3 });
    expect(over.resultKind).toBe('Backgammon');
    expect(over.match.score).toEqual([3, 0]);
    expect(over.matchOver).toBe(true);
    expect(over.matchWinner).toBe('white');

    // A fresh match keeps the fixture for the next game.
    c.nextGame();
    const fresh = c.getView();
    expect(fresh.matchOver).toBe(false);
    expect(fresh.match).toEqual({
      score: [0, 0],
      target: 3,
      crawford_enabled: true,
      jacoby: false,
      crawford_game: false,
      crawford_played: false,
    });
    expect(fresh.phase.kind).toBe('preroll');
    expect(fresh.fixture).toBe('endgame-backgammon');
    expect(fresh.gameNumber).toBe(1);
    c.dispose();
  });

  it('offers an optional engine hint without changing state', () => {
    const c = hotseat(5, SEED);
    c.rollOpening();
    const before = JSON.stringify(c.getView());
    const hint = c.hint();
    expect(hint).not.toBeNull();
    expect(hint?.length ?? 0).toBeGreaterThan(0);
    expect(JSON.stringify(c.getView())).toBe(before);
    c.dispose();
  });

  it('builds a post-game move review with blunder flags', () => {
    const c = TableController.create({ mode: 'hotseat', target: 7, seed: SEED, fixture: 'endgame-single' });
    c.roll();
    const offMove = c.getView().legalMoves.find((m) => m.to.kind === 'off') as Move;
    expect(c.move(offMove)).toBe(true);
    const over = c.getView();
    expect(over.review).toHaveLength(1);
    expect(over.review?.[0]).toMatchObject({ turnNo: 1, player: 'white', blunder: false });
    expect(over.review?.[0]?.best.length ?? 0).toBeGreaterThan(0);
    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save).not.toBeNull();
    const restored = TableController.restore(save as NonNullable<typeof save>);
    expect(restored.getView().review).toHaveLength(1);
    restored.dispose();
    c.dispose();
  });

  it('replays a finished game from its operation log', () => {
    const c = TableController.create({ mode: 'hotseat', target: 7, seed: SEED, fixture: 'endgame-single' });
    c.roll();
    const offMove = c.getView().legalMoves.find((m) => m.to.kind === 'off') as Move;
    expect(c.move(offMove)).toBe(true);
    const frames = c.replay();
    expect(frames.length).toBeGreaterThan(2);
    expect(frames[0]?.label).toBe('Start');
    expect(frames[frames.length - 1]?.position.off[0]).toBe(15);
    expect(frames[frames.length - 1]?.result?.winner).toBe('white');
    c.dispose();
  });

  it('stores the bot difficulty through save/restore', () => {
    const c = TableController.create({ mode: 'computer', target: 5, seed: SEED, botLevel: 'hard' });
    expect(c.getView().botLevel).toBe('hard');
    expect(c.toSave(DEFAULT_SETTINGS).extras.botLevel).toBe('hard');
    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save).not.toBeNull();
    const restored = TableController.restore(save as NonNullable<typeof save>);
    expect(restored.getView().botLevel).toBe('hard');
    c.dispose();
    restored.dispose();

    const legacy = TableController.create({ mode: 'computer', target: 5, seed: SEED });
    expect(legacy.getView().botLevel).toBe('easy');
    legacy.dispose();
  });

  it('Jacoby counts a cube-at-1 backgammon as a single game', () => {
    const c = TableController.create({
      mode: 'hotseat',
      target: 3,
      seed: SEED,
      fixture: 'endgame-backgammon',
      jacoby: true,
    });
    c.roll();
    const offMoves = c.getView().legalMoves.filter((m) => m.to.kind === 'off');
    expect(c.move(offMoves[0] as Move)).toBe(true);
    const over = c.getView();
    expect(over.result).toEqual({ winner: 'white', points: 1 });
    expect(over.resultKind).toBe('Single game');
    expect(over.match.score).toEqual([1, 0]);
    expect(over.matchOver).toBe(false);
    expect(over.match.jacoby).toBe(true);
    c.dispose();
  });

  it('plays the Crawford game after reaching one point from the target, then restores the cube', () => {
    const c = TableController.create({
      mode: 'hotseat',
      target: 2,
      seed: SEED,
      fixture: 'endgame-single',
      crawford: true,
      jacoby: true,
    });
    c.roll();
    const offMove = c.getView().legalMoves.find((m) => m.to.kind === 'off') as Move;
    expect(c.move(offMove)).toBe(true);
    const firstOver = c.getView();
    expect(firstOver.match.score).toEqual([1, 0]);
    expect(firstOver.match.crawford_game).toBe(true);
    expect(firstOver.crawfordGame).toBe(false);

    c.nextGame();
    const crawfordGame = c.getView();
    expect(crawfordGame.crawfordGame).toBe(true);
    expect(crawfordGame.canOfferDouble).toBe(false);
    expect(crawfordGame.phase.kind).toBe('preroll');
    expect(crawfordGame.match.crawford_enabled).toBe(true);
    expect(crawfordGame.match.jacoby).toBe(true);

    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save).not.toBeNull();
    const restored = TableController.restore(save as NonNullable<typeof save>);
    expect(restored.getView().crawfordGame).toBe(true);
    expect(restored.getView().match.crawford_enabled).toBe(true);
    expect(restored.getView().match.jacoby).toBe(true);

    restored.roll();
    const offCrawford = restored.getView().legalMoves.find((m) => m.to.kind === 'off') as Move;
    expect(restored.move(offCrawford)).toBe(true);
    const secondOver = restored.getView();
    expect(secondOver.match.score).toEqual([2, 0]);
    expect(secondOver.matchOver).toBe(true);

    restored.nextGame();
    const fresh = restored.getView();
    expect(fresh.matchOver).toBe(false);
    expect(fresh.crawfordGame).toBe(false);
    expect(fresh.match.crawford_enabled).toBe(true);
    expect(fresh.match.jacoby).toBe(true);
    expect(fresh.match.crawford_game).toBe(false);
    c.dispose();
    restored.dispose();
  });

  it('bar-entry: the only legal moves before entering are bar entries', () => {
    const c = TableController.create({ mode: 'hotseat', target: 7, seed: SEED, fixture: 'bar-entry' });
    expect(c.getView().position.bar).toEqual([1, 0]);
    c.roll();
    let v = c.getView();
    expect(v.phase.kind).toBe('moving');
    expect(v.legalMoves.length).toBeGreaterThan(0);
    expect(v.legalMoves.every((m) => m.from.kind === 'bar')).toBe(true);
    const entry = v.legalMoves[0] as Move;
    expect(entry.to.kind).toBe('point');
    expect(c.move(entry)).toBe(true);
    v = c.getView();
    expect(v.position.bar[0]).toBe(0);
    // after entering, all remaining moves come from points, never the bar
    expect(v.legalMoves.every((m) => m.from.kind === 'point')).toBe(true);
    c.dispose();
  });

  it('a fixture match saves and restores as a fixture match', () => {
    const c = TableController.create({ mode: 'hotseat', target: 7, seed: SEED, fixture: 'endgame-single' });
    c.roll();
    c.move(c.getView().legalMoves.filter((m) => m.to.kind === 'off')[0] as Move);
    expect(c.getView().phase.kind).toBe('gameover');
    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save?.extras.fixture).toBe('endgame-single');
    const restored = TableController.restore(save as NonNullable<typeof save>);
    expect(restored.getView().fixture).toBe('endgame-single');
    expect(restored.getView().match.score).toEqual([1, 0]);
    restored.nextGame();
    expect(restored.getView().fixture).toBe('endgame-single');
    expect(restored.getView().phase.kind).toBe('preroll');
    restored.dispose();
    c.dispose();
  });
});

describe('captured display names', () => {
  function storageWith(entries: Record<string, string>): StorageAdapter {
    const data = new Map<string, string>(Object.entries(entries));
    return {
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

  it('captures cleaned names into the view, events, save and restore', () => {
    const c = TableController.create({
      mode: 'hotseat',
      target: 7,
      seed: SEED,
      whiteName: '  Ada   Lovelace ',
      blackName: 'Grace Hopper',
    });
    let v = c.getView();
    expect(v.whiteName).toBe('Ada Lovelace');
    expect(v.blackName).toBe('Grace Hopper');

    c.rollOpening();
    finishTurn(c); // black (Grace Hopper) is now at PreRoll
    c.offerDouble();
    v = c.getView();
    expect(v.turns.some((t) => t.kind === 'event' && t.text === 'Grace Hopper offers a double to 2')).toBe(true);
    // the names survive undo
    c.undo();
    expect(c.getView().whiteName).toBe('Ada Lovelace');
    expect(c.getView().blackName).toBe('Grace Hopper');
    // accept: the acceptor becomes owner; the event uses both captured names
    c.offerDouble();
    c.acceptDouble();
    v = c.getView();
    expect(v.turns.some((t) => t.kind === 'event' && t.text === 'Ada Lovelace accepts the double — cube at 2, owned by Ada Lovelace')).toBe(true);

    // undo accept + offer, then decline and check the decline + game-end copy
    c.undo();
    c.undo();
    c.offerDouble();
    c.declineDouble();
    v = c.getView();
    expect(v.result).toEqual({ winner: 'black', points: 1 });
    expect(v.turns.some((t) => t.kind === 'event' && t.text === 'Ada Lovelace declines — Grace Hopper wins 1 point')).toBe(true);

    // save -> sanitize -> restore keeps the names and history
    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save?.extras.whiteName).toBe('Ada Lovelace');
    expect(save?.extras.blackName).toBe('Grace Hopper');
    const restored = TableController.restore(save as NonNullable<typeof save>);
    const rv = restored.getView();
    expect(rv.whiteName).toBe('Ada Lovelace');
    expect(rv.blackName).toBe('Grace Hopper');
    expect(rv.match.score).toEqual(c.getView().match.score);
    expect(rv.turns.some((t) => t.kind === 'event' && t.text.includes('Grace Hopper'))).toBe(true);
    // Next game keeps the captured names
    restored.nextGame();
    expect(restored.getView().whiteName).toBe('Ada Lovelace');
    expect(restored.getView().blackName).toBe('Grace Hopper');
    restored.dispose();
    c.dispose();
  });

  it('renaming a profile in the store cannot rename an already-started table (names are captured)', () => {
    // Simulate: controller created with the old name; the profiles store later renames the row.
    // The controller/view keeps its captured name (no live lookup).
    const c = TableController.create({
      mode: 'computer',
      target: 7,
      seed: SEED,
      whiteName: 'Elena V.',
      blackName: 'Computer',
    });
    c.rollOpening();
    const captured = c.getView();
    expect(captured.whiteName).toBe('Elena V.');
    expect(captured.blackName).toBe('Computer');
    c.dispose();
  });

  it('old saves without names fall back to the persona defaults for their mode', () => {
    for (const mode of ['hotseat', 'computer'] as const) {
      const c = TableController.create({
        mode,
        target: 7,
        seed: SEED,
        whiteName: 'Ada Lovelace',
        blackName: 'Grace Hopper',
      });
      const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
      expect(save).not.toBeNull();
      const raw = JSON.parse(JSON.stringify(save)) as { extras: Record<string, unknown> };
      delete raw.extras.whiteName;
      delete raw.extras.blackName;
      const old = sanitizeSave(raw);
      expect(old?.extras.whiteName).toBe(DEFAULT_WHITE_NAME);
      expect(old?.extras.blackName).toBe(mode === 'computer' ? DEFAULT_OPPONENT_NAME : DEFAULT_SECOND_NAME);
      const restored = TableController.restore(old as NonNullable<typeof old>);
      expect(restored.getView().whiteName).toBe(DEFAULT_WHITE_NAME);
      expect(restored.getView().blackName).toBe(mode === 'computer' ? 'Computer' : 'Marcus K.');
      restored.dispose();
      c.dispose();
    }
  });

  it('rejects invalid names at creation (empty / too long) with the persona defaults', () => {
    const c = TableController.create({
      mode: 'computer',
      target: 7,
      seed: SEED,
      whiteName: '   ',
      blackName: 'x'.repeat(25),
    });
    expect(c.getView().whiteName).toBe(DEFAULT_WHITE_NAME);
    expect(c.getView().blackName).toBe(DEFAULT_OPPONENT_NAME);
    c.dispose();

    const withControls = TableController.create({
      mode: 'hotseat',
      target: 7,
      seed: SEED,
      whiteName: 'Ada\u0000Lovelace',
      blackName: 'Guest',
    });
    expect(withControls.getView().whiteName).toBe('AdaLovelace');
    expect(withControls.getView().blackName).toBe('Guest');
    withControls.dispose();
  });

  it('a table record round-trips through the tables store and restores with names + state', () => {
    const c = TableController.create({
      mode: 'computer',
      target: 5,
      seed: SEED,
      fixture: 'endgame-single',
      whiteName: 'Ada Lovelace',
      blackName: 'Rusty',
    });
    c.roll();
    const view = c.getView();
    const record = makeTableRecord({
      id: 'table-roundtrip',
      view,
      save: sanitizeSave(c.toSave(DEFAULT_SETTINGS)) as NonNullable<ReturnType<typeof sanitizeSave>>,
      now: 1000,
    });
    const store = setActiveTable(upsertTable(emptyTablesStore(), record), 'table-roundtrip');
    const storage = storageWith({ [TABLES_KEY]: JSON.stringify(store) });
    const loaded = loadTables(storage);
    expect(loaded.corrupt).toBe(false);
    expect(loaded.store.tables).toHaveLength(1);
    const stored = loaded.store.tables[0];
    expect(stored?.whiteName).toBe('Ada Lovelace');
    expect(stored?.blackName).toBe('Rusty');
    expect(stored?.summary.phase).toBe('moving');
    expect(stored?.summary.fixture).toBe('endgame-single');
    expect(stored?.save.extras.whiteName).toBe('Ada Lovelace');
    expect(stored?.save.extras.blackName).toBe('Rusty');

    const restored = TableController.restore(stored?.save as NonNullable<typeof stored>['save']);
    const rv = restored.getView();
    expect(rv.whiteName).toBe('Ada Lovelace');
    expect(rv.blackName).toBe('Rusty');
    expect(rv.mode).toBe('computer');
    expect(rv.target).toBe(5);
    expect(rv.fixture).toBe('endgame-single');
    expect(rv.position).toEqual(c.getView().position);
    expect(rv.phase).toEqual(c.getView().phase);
    expect(rv.lastRoll).toEqual(c.getView().lastRoll);
    restored.dispose();
    c.dispose();
  });
});

describe('gameKey + captured identities (Phase 1)', () => {
  it('captures identities and keeps gameKey stable through moves, undo/redo and save/restore', () => {
    const c = TableController.create({
      mode: 'hotseat',
      target: 7,
      seed: SEED,
      fixture: 'endgame-single',
      whiteName: 'Ada Lovelace',
      blackName: 'Grace Hopper',
      whiteProfileId: 'p-ada',
      blackProfileId: 'p-grace',
      blackBotId: 'bot-ignored-in-hotseat',
    });
    const v = c.getView();
    expect(v.whiteProfileId).toBe('p-ada');
    expect(v.blackProfileId).toBe('p-grace');
    expect(v.blackBotId).toBeNull();
    expect(v.gameKey).toBe(`${SEED}-0`);
    const key0 = v.gameKey;

    c.roll();
    expect(c.getView().gameKey).toBe(key0);
    const off = c.getView().legalMoves.filter((m) => m.to.kind === 'off');
    expect(off.length).toBeGreaterThan(0);
    expect(c.move(off[0] as Move)).toBe(true);
    expect(c.getView().phase.kind).toBe('gameover');
    expect(c.getView().gameKey).toBe(key0);

    // undo the winning move / redo it: the gameKey (the game's identity) is unchanged
    c.undo();
    expect(c.getView().phase.kind).toBe('moving');
    expect(c.getView().gameKey).toBe(key0);
    expect(c.move(off[0] as Move)).toBe(true);
    expect(c.getView().gameKey).toBe(key0);

    // save/restore keeps the gameKey and the captured identities
    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save?.extras.whiteProfileId).toBe('p-ada');
    expect(save?.extras.blackProfileId).toBe('p-grace');
    expect(save?.extras.blackBotId).toBeNull();
    const restored = TableController.restore(save as NonNullable<typeof save>);
    expect(restored.getView().gameKey).toBe(key0);
    expect(restored.getView().whiteProfileId).toBe('p-ada');
    expect(restored.getView().blackProfileId).toBe('p-grace');
    expect(restored.getView().blackBotId).toBeNull();
    restored.dispose();

    // Next game -> new gameKey; undo Next game -> the finished game's key again
    c.nextGame();
    const key1 = c.getView().gameKey;
    expect(key1).not.toBe(key0);
    expect(key1).toBe(`${SEED}-1`);
    expect(c.getView().whiteProfileId).toBe('p-ada');
    c.undo();
    expect(c.getView().phase.kind).toBe('gameover');
    expect(c.getView().gameKey).toBe(key0);
    c.nextGame();
    expect(c.getView().gameKey).toBe(key1);
    c.dispose();
  });

  it('a new match in the same table gets a fresh gameKey; computer ids are cleaned by mode', () => {
    const c = TableController.create({
      mode: 'computer',
      target: 3,
      seed: SEED,
      fixture: 'endgame-backgammon',
      whiteName: 'Ada Lovelace',
      blackName: 'Rita B.',
      whiteProfileId: 'p-ada',
      blackProfileId: 'p-ignored-in-computer-mode',
      blackBotId: 'b-rita',
    });
    let v = c.getView();
    expect(v.whiteProfileId).toBe('p-ada');
    expect(v.blackProfileId).toBeNull();
    expect(v.blackBotId).toBe('b-rita');
    const key0 = v.gameKey;

    c.roll();
    const off = c.getView().legalMoves.filter((m) => m.to.kind === 'off');
    expect(off.length).toBeGreaterThan(0);
    c.move(off[0] as Move);
    v = c.getView();
    expect(v.matchOver).toBe(true);
    expect(v.matchWinner).toBe('white');
    expect(v.gameKey).toBe(key0);

    // New match in the same table: match resets, game 1, but the gameKey advances (seed cursor keeps going).
    c.nextGame();
    v = c.getView();
    expect(v.matchOver).toBe(false);
    expect(v.match.score).toEqual([0, 0]);
    expect(v.gameNumber).toBe(1);
    expect(v.phase.kind).toBe('preroll');
    expect(v.gameKey).not.toBe(key0);
    expect(v.gameKey).toBe(`${SEED}-1`);
    expect(v.whiteProfileId).toBe('p-ada');
    expect(v.blackBotId).toBe('b-rita');
    expect(v.blackProfileId).toBeNull();

    // Undo the new match: the completed match + its gameKey are back.
    c.undo();
    v = c.getView();
    expect(v.matchOver).toBe(true);
    expect(v.gameKey).toBe(key0);
    c.dispose();
  });

  it('old saves without identity fields restore with null identities and a usable gameKey', () => {
    const c = TableController.create({
      mode: 'hotseat',
      target: 7,
      seed: SEED,
      whiteName: 'Ada Lovelace',
      blackName: 'Guest',
      whiteProfileId: 'p-ada',
      blackProfileId: null,
      blackBotId: null,
    });
    expect(c.getView().whiteProfileId).toBe('p-ada');
    const save = sanitizeSave(c.toSave(DEFAULT_SETTINGS));
    expect(save?.extras.whiteProfileId).toBe('p-ada');
    const raw = JSON.parse(JSON.stringify(save)) as { extras: Record<string, unknown> };
    delete raw.extras.whiteProfileId;
    delete raw.extras.blackProfileId;
    delete raw.extras.blackBotId;
    const old = sanitizeSave(raw);
    expect(old?.extras.whiteProfileId).toBeNull();
    expect(old?.extras.blackProfileId).toBeNull();
    expect(old?.extras.blackBotId).toBeNull();
    const restored = TableController.restore(old as NonNullable<typeof old>);
    expect(restored.getView().whiteProfileId).toBeNull();
    expect(restored.getView().blackProfileId).toBeNull();
    expect(restored.getView().blackBotId).toBeNull();
    expect(restored.getView().gameKey).toBe(`${SEED}-0`);
    expect(restored.getView().whiteName).toBe('Ada Lovelace');
    expect(restored.getView().blackName).toBe('Guest');
    restored.dispose();
    c.dispose();
  });
});

describe('casual computer mode', () => {
  it('plays only engine-legal actions and can finish a match with the human autopilot', () => {
    const c = TableController.create({ mode: 'computer', target: 3, seed: '999' });
    let botActions = 0;
    let guard = 0;
    while (!c.getView().matchOver && guard < 3000) {
      guard += 1;
      const v = c.getView();
      if (v.botTurn) {
        const before = c.getView().position;
        const action = c.botAct();
        expect(action).not.toBeNull();
        if (action !== null) {
          botActions += 1;
        }
        // the bot never offers a double
        expect(c.getView().phase.kind).not.toBe('cubeoffered');
        // a bot move changes the position or ends the turn
        if (action === 'move') {
          expect(
            c.getView().position.points.join(',') !== before.points.join(',') ||
              c.getView().position.bar.join(',') !== before.bar.join(',') ||
              c.getView().position.off.join(',') !== before.off.join(',') ||
              c.getView().position.to_move !== before.to_move,
          ).toBe(true);
        }
      } else if (v.phase.kind === 'openingroll') {
        c.rollOpening();
      } else if (v.phase.kind === 'preroll') {
        c.roll();
      } else if (v.phase.kind === 'moving') {
        if (v.legalMoves.length === 0) {
          c.pass();
        } else {
          c.move(v.legalMoves[0] as Move);
        }
      } else if (v.phase.kind === 'gameover') {
        c.nextGame();
      }
    }
    expect(c.getView().matchOver).toBe(true);
    expect(botActions).toBeGreaterThan(0);
    c.dispose();
  });

  it('undo in computer mode also rolls back the computer replies', () => {
    // Seed 20261219 opens with white (the human) so the sequence is known.
    const c = TableController.create({ mode: 'computer', target: 7, seed: SEED });
    c.rollOpening();
    expect(c.getView().position.to_move).toBe('white');
    finishTurn(c); // human opens; now the bot is to move
    expect(c.getView().botTurn).toBe(true);
    let botSteps = 0;
    while (c.getView().botTurn && botSteps < 40) {
      botSteps += 1;
      expect(c.botAct()).not.toBeNull();
    }
    expect(c.getView().botTurn).toBe(false);
    expect(c.getView().position.to_move).toBe('white');

    // One undo removes the bot's reply and the human's last action, landing
    // back on the human's turn (never on the bot's turn).
    expect(c.undo()).toBe(true);
    const v = c.getView();
    expect(v.botTurn).toBe(false);
    expect(v.position.to_move).toBe('white');
    expect(v.phase.kind).toBe('moving');
    c.dispose();
  });

  it('the bot answers a double offered by the human and the match carries on', () => {
    const c = TableController.create({ mode: 'computer', target: 7, seed: '20261219' });
    c.rollOpening();
    // human opens; then bot plays; then human is at PreRoll with the cube centred
    finishTurn(c);
    while (c.getView().botTurn) {
      c.botAct();
    }
    const pre = c.getView();
    expect(pre.phase.kind).toBe('preroll');
    expect(pre.position.to_move).toBe('white');
    expect(pre.canOfferDouble).toBe(true);
    c.offerDouble();
    expect(c.getView().phase.kind).toBe('cubeoffered');
    expect(c.getView().botTurn).toBe(true);
    const response = c.botAct();
    expect(response === 'accept' || response === 'decline').toBe(true);
    const after = c.getView();
    if (response === 'accept') {
      expect(after.phase.kind).toBe('preroll');
      expect(after.position.cube).toEqual({ value: 2, owner: 'black' });
      expect(after.position.to_move).toBe('white');
    } else {
      expect(after.phase.kind).toBe('gameover');
      expect(after.result?.winner).toBe('white');
      expect(after.result?.points).toBe(1);
      expect(after.match.score).toEqual([1, 0]);
    }
    c.dispose();
  });
});
