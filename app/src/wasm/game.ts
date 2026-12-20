/**
 * Game facade wrapper around the bg-wasm package.
 *
 * The wasm pkg is a build artifact (gitignored): build it with
 *   just wasm        (wasm-pack build crates/bg-wasm --target web)
 * before running the dev server, typecheck or vite build.
 *
 * Everything that crosses the wasm boundary is a canonical JSON string or a
 * decimal u64 seed string; the game layer (src/game) owns the DTO types.
 */
import init, {
  Game,
  Match,
  bot_choose_play,
  bot_evaluate,
  bot_should_offer_double,
  bot_should_take_double,
  create_game_with_options,
  create_game_from_position_with_options,
  create_match_with_options,
  replay_game,
  restore_game,
  restore_match,
} from '../../../crates/bg-wasm/pkg/bg_wasm.js';
import type { BotDifficulty, GameResult, Move, Phase, Player, Position, ReplayFrame } from '../game/types';

export type WasmGame = Game;
export type WasmMatch = Match;

let initPromise: Promise<void> | null = null;

/** Initialize the wasm module exactly once (safe to call concurrently). */
export function initGameWasm(): Promise<void> {
  if (initPromise === null) {
    initPromise = init()
      .then(() => undefined)
      .catch((error: unknown) => {
        // Allow a retry after a transient load failure.
        initPromise = null;
        throw error;
      });
  }
  return initPromise;
}

export interface GameRuleOptions {
  /** Per-game Crawford flag: no doubling. */
  crawford: boolean;
  /** Jacoby scoring for this match. */
  jacoby: boolean;
}

/** New game from the initial position, starting at the opening roll. */
export function newGame(seed: string, options: Partial<GameRuleOptions> = {}): WasmGame {
  return create_game_with_options(seed, options.crawford ?? false, options.jacoby ?? false);
}

/**
 * Game from an arbitrary (engine-validated) position; starts in PreRoll.
 * Used only by the documented `?fixture=` QA seam.
 */
export function gameFromPosition(
  positionJson: string,
  seed: string,
  options: Partial<GameRuleOptions> = {},
): WasmGame {
  return create_game_from_position_with_options(
    positionJson,
    seed,
    options.crawford ?? false,
    options.jacoby ?? false,
  );
}

/** New match: first to `target` points. Crawford is standard (on by default). */
export function newMatch(target: number, options: Partial<GameRuleOptions> = {}): WasmMatch {
  return create_match_with_options(target, options.crawford ?? true, options.jacoby ?? false);
}

/** Rebuild a game from its `snapshot()` JSON (replays + verifies the op log). */
export function gameFromSnapshot(snapshot: string): WasmGame {
  return restore_game(snapshot);
}

/** Rebuild a match from its `snapshot()` JSON. */
export function matchFromSnapshot(snapshot: string): WasmMatch {
  return restore_match(snapshot);
}

/** Engine evaluator (higher is better for `bot`). Used by hints and tests. */
export function evaluatePosition(position: Position, bot: Player, level: BotDifficulty): number {
  return bot_evaluate(JSON.stringify(position), bot, level);
}

/** Engine move search for Medium/Hard; returns the chosen maximal play. */
export function chooseBotPlayWithWasm(
  position: Position,
  plays: readonly (readonly Move[])[],
  bot: Player,
  level: BotDifficulty,
): Move[] | null {
  const encoded = plays.map((moves) => ({ moves }));
  const result = bot_choose_play(JSON.stringify(position), JSON.stringify(encoded), bot, level);
  if (result === 'null') return null;
  const parsed = JSON.parse(result) as { moves: Move[] };
  return parsed.moves;
}

export function botShouldOfferDouble(position: Position, bot: Player, level: BotDifficulty): boolean {
  return bot_should_offer_double(JSON.stringify(position), bot, level);
}

export function botShouldTakeDouble(
  position: Position,
  bot: Player,
  level: BotDifficulty,
  doubledValue: number,
): boolean {
  return bot_should_take_double(JSON.stringify(position), bot, level, doubledValue);
}

/** Replay a finished game's operation log. Frames include the starting position. */
export function replayGame(snapshot: string): ReplayFrame[] {
  type RawFrame = { label: string; position: Position; phase: Phase; result: GameResult | null };
  const raw = JSON.parse(replay_game(snapshot)) as RawFrame[];
  return raw.map((frame) => ({
    label: frame.label,
    position: frame.position,
    phase: frame.phase,
    dice:
      frame.phase.kind === 'moving' &&
      Array.isArray(frame.phase.dice_remaining) &&
      frame.phase.dice_remaining.length >= 2
        ? [frame.phase.dice_remaining[0] ?? 0, frame.phase.dice_remaining[1] ?? 0]
        : null,
    result: frame.result,
  }));
}

/** wasm-bindgen throws plain strings; normalize to an Error for the UI. */
export function wasmErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return 'Unknown wasm error';
  }
}
