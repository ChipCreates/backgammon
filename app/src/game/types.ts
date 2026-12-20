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

/** One frame of a finished game's operation-log replay. */
export interface ReplayFrame {
  label: string;
  position: Position;
  phase: Phase;
  dice: [number, number] | null;
  result: GameResult | null;
}

export interface MatchScore {
  score: [number, number];
  target: number;
  /** Whether the Crawford rule is enabled for this match. */
  crawford_enabled?: boolean;
  /** Whether the optional Jacoby rule is enabled for this match. */
  jacoby?: boolean;
  /** True while the current/next game is the Crawford game. */
  crawford_game?: boolean;
  /** True once the single Crawford game has been played. */
  crawford_played?: boolean;
}

export interface MatchOutcome {
  over: boolean;
  winner: Player | null;
}

export type GameMode = 'hotseat' | 'computer';

/** Bot strength per table: Easy is the original TS heuristic. */
export type BotDifficulty = 'easy' | 'medium' | 'hard';

export type CameraPreset = 'iso' | 'top' | 'low';

export type GameOverReason = 'bearoff' | 'decline';

/** One evaluated turn for the post-game move review. */
export interface TurnReview {
  turnNo: number;
  player: Player;
  /** Tokens actually played, and the engine's preferred play. */
  actual: string;
  best: string;
  /** Static-evaluation drop (best minus actual); larger is worse. */
  loss: number;
  blunder: boolean;
}

export type Route =
  | 'lobby'
  | 'table'
  | 'leaderboard'
  | 'profiles'
  | 'settings'
  | 'rules'
  | 'about';

/**
 * Stable identities captured when a table starts (docs/phase1-sovereign.md §2.1).
 * Named *Ids* are references to current profiles/opponents; names may go stale
 * after a rename, ids do not. Null means Guest (hotseat Player 2) or
 * unattributed (legacy tables).
 */
export interface TableIdentity {
  /** Active local profile id on ivory (null for legacy/unattributed tables). */
  whiteProfileId: string | null;
  /** Hotseat Player 2 local profile id; null for Guest or computer mode. */
  blackProfileId: string | null;
  /** Computer opponent id in computer mode; null otherwise. */
  blackBotId: string | null;
}

/** What the Lobby passes to the App when the user starts a new match. */
export interface StartMatchArgs extends TableIdentity {
  target: number;
  mode: GameMode;
  /** Computer opponent strength (default easy). */
  botLevel?: BotDifficulty;
  /** Match rules (Crawford defaults on, Jacoby defaults off). */
  crawford?: boolean;
  jacoby?: boolean;
  /** Captured names: active local profile on ivory, chosen second player / opponent on ebony. */
  whiteName: string;
  blackName: string;
}
