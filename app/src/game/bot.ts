import { applyMoveToPosition } from './notation';
import { pipCount, pipCounts } from './pips';
import { isDecimalU64 } from './seed';
import type { Move, Player, Position } from './types';

/**
 * The original "Easy" local computer (also retained for deterministic UI
 * tests). It plans with the engine's legal_plays() (so every move is
 * engine-legal), scores the resulting position with a simple pip + blot
 * heuristic, and adds a tiny deterministic jitter from the match seed. Easy
 * never offers a double; its replies to a double are a simple pip-count rule.
 * Medium and Hard live in bg-core/bot.rs and are exposed through bg-wasm.
 * Everything here is deterministic for a given (seed, position) so undo/redo
 * and reloads behave the same.
 */

const U64_MASK = (1n << 64n) - 1n;

function splitmix64(input: bigint): bigint {
  let z = (input + 0x9e3779b97f4a7c15n) & U64_MASK;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & U64_MASK;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & U64_MASK;
  return (z ^ (z >> 31n)) & U64_MASK;
}

/** Deterministic [0, 1) value from the seed text and a salt. */
export function botRandom(seedBase: string, salt: number): number {
  const base = isDecimalU64(seedBase) ? BigInt(seedBase) : 0n;
  const mixed = splitmix64((base + BigInt(Math.max(0, Math.trunc(salt))) * 0x9e3779b97f4a7c15n) & U64_MASK);
  return Number(mixed >> 11n) / 9007199254740992; // 2^53
}

/** Number of the side's blots (single checkers that can be hit). */
export function blotCount(position: Position, player: Player): number {
  let blots = 0;
  for (const raw of position.points) {
    if (player === 'white' ? raw === 1 : raw === -1) {
      blots += 1;
    }
  }
  return blots;
}

/**
 * Heuristic value of a position for `player` (higher is better):
 * fewer pips is good, own blots are bad, opponent blots are good.
 */
export function evaluatePosition(position: Position, player: Player): number {
  const pips = pipCounts(position);
  const own = player === 'white' ? pips.white : pips.black;
  const opp = player === 'white' ? pips.black : pips.white;
  const ownBlots = blotCount(position, player);
  const oppBlots = blotCount(position, player === 'white' ? 'black' : 'white');
  return (opp - own) * 1.0 - ownBlots * 2.2 + oppBlots * 0.8;
}

/** Apply a whole play (engine-legal move sequence) to a copy, for evaluation. */
export function applyPlayToPosition(position: Position, play: readonly Move[]): Position {
  let current = position;
  for (const move of play) {
    current = applyMoveToPosition(current, move);
  }
  return current;
}

/**
 * Pick the bot's play for this turn from the engine's `legal_plays()`.
 * Returns null when there is nothing to play (no legal moves).
 */
export function chooseBotPlay(
  plays: readonly (readonly Move[])[],
  position: Position,
  bot: Player,
  seedBase: string,
  salt: number,
): Move[] | null {
  const nonEmpty = plays.filter((play) => play.length > 0);
  if (nonEmpty.length === 0) {
    return null;
  }
  let best: Move[] | null = null;
  let bestScore = -Infinity;
  nonEmpty.forEach((play, index) => {
    const after = applyPlayToPosition(position, play);
    // Small deterministic jitter breaks ties and adds a little variety; the
    // jitter is bounded so it never outweighs a materially better play.
    const jitter = (botRandom(seedBase, salt + index * 31 + 7) - 0.5) * 0.9;
    const score = evaluatePosition(after, bot) + jitter;
    if (score > bestScore) {
      bestScore = score;
      best = [...play];
    }
  });
  return best;
}

export type DoubleResponse = 'accept' | 'decline';

/**
 * Simple cube reply for the casual bot: take the double unless it is clearly
 * behind on pips relative to the new stake.
 */
export function chooseBotDoubleResponse(position: Position, bot: Player, doubledValue: number): DoubleResponse {
  const ownPips = pipCount(position, bot);
  const oppPips = pipCount(position, bot === 'white' ? 'black' : 'white');
  const behind = ownPips - oppPips;
  const tolerance = 6 + doubledValue * 2.5 + oppPips * 0.1;
  return behind <= tolerance ? 'accept' : 'decline';
}

export interface BotTurnState {
  mode: 'hotseat' | 'computer';
  phase: string;
  toMove: Player;
  gameOver: boolean;
}

/**
 * Must the local bot act in this state? The human always plays white; in
 * computer mode the bot is black. The bot also answers a double the human has
 * offered (phase `cubeoffered`, offerer = white).
 */
export function isBotTurn(state: BotTurnState): boolean {
  if (state.mode !== 'computer' || state.gameOver) {
    return false;
  }
  if (state.phase === 'cubeoffered') {
    return state.toMove === 'white';
  }
  return (state.phase === 'preroll' || state.phase === 'moving') && state.toMove === 'black';
}

/** Override for tests. */
export const _internal = { pipCount };
