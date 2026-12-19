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
  create_game,
  create_game_from_position,
  create_match,
  restore_game,
  restore_match,
} from '../../../crates/bg-wasm/pkg/bg_wasm.js';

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

/** New game from the initial position, starting at the opening roll. */
export function newGame(seed: string): WasmGame {
  return create_game(seed);
}

/**
 * Game from an arbitrary (engine-validated) position; starts in PreRoll.
 * Used only by the documented `?fixture=` QA seam.
 */
export function gameFromPosition(positionJson: string, seed: string): WasmGame {
  return create_game_from_position(positionJson, seed);
}

/** New match: first to `target` points. */
export function newMatch(target: number): WasmMatch {
  return create_match(target);
}

/** Rebuild a game from its `snapshot()` JSON (replays + verifies the op log). */
export function gameFromSnapshot(snapshot: string): WasmGame {
  return restore_game(snapshot);
}

/** Rebuild a match from its `snapshot()` JSON. */
export function matchFromSnapshot(snapshot: string): WasmMatch {
  return restore_match(snapshot);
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
