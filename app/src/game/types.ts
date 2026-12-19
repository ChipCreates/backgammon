/**
 * Engine DTO types mirrored from the wasm facade (see crates/bg-wasm/src/dto.rs).
 *
 * These describe the JSON that crosses the wasm boundary. Keep them structural
 * and free of imports so the game layer stays unit-testable in node.
 */

export type Player = 'white' | 'black';

export type Location =
  | { kind: 'point'; point: number }
  | { kind: 'bar' }
  | { kind: 'off' };

export interface Move {
  from: Location;
  to: Location;
  die: number;
}

export interface Cube {
  value: number;
  owner: Player | null;
}

export interface Position {
  /** points[i] is point i+1; positive = white, negative = black. */
  points: number[];
  /** [white, black] checkers on the bar. */
  bar: [number, number];
  /** [white, black] checkers borne off. */
  off: [number, number];
  cube: Cube;
  to_move: Player;
}

export type PhaseKind =
  | 'openingroll'
  | 'preroll'
  | 'cubeoffered'
  | 'moving'
  | 'gameover';

export interface Phase {
  kind: PhaseKind;
  /** Unplayed dice, in roll order; only present while moving. */
  dice_remaining: number[] | null;
}

export interface GameResult {
  winner: Player;
  points: number;
}

export interface OpeningRoll {
  first: Player;
  /** The two dice just rolled, higher first. */
  dice: [number, number];
}

export interface MatchScore {
  score: [number, number];
  target: number;
}

export interface MatchOutcome {
  over: boolean;
  winner: Player | null;
}

export type GameMode = 'hotseat' | 'computer';

export type CameraPreset = 'iso' | 'top' | 'low';

export type GameOverReason = 'bearoff' | 'decline';

export type Route = 'lobby' | 'table' | 'profiles' | 'settings';

/** What the Lobby passes to the App when the user starts a new match. */
export interface StartMatchArgs {
  target: number;
  mode: GameMode;
  /** Captured names: active local profile on ivory, chosen second player / opponent on ebony. */
  whiteName: string;
  blackName: string;
}
