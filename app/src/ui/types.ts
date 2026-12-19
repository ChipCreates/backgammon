import type { GameMode, PhaseKind, Player } from '../game/types';

/** Summary shown on the lobby's Resume card. */
export interface ResumeSummary {
  target: number;
  score: [number, number];
  mode: GameMode;
  phase: PhaseKind;
  toMove: Player;
  gameNumber: number;
  savedAt: number;
  matchOver: boolean;
  winner: Player | null;
  /** True when the live session is still in memory (no restore needed). */
  active: boolean;
  /** Human-readable "saved 3 min ago" style label ('' when active/unknown). */
  savedLabel: string;
}
