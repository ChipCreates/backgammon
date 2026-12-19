import { DEFAULT_OPPONENT_NAME, DEFAULT_SECOND_NAME, DEFAULT_WHITE_NAME, GUEST_NAME, type PlayerNames } from './names';
import type { Location, Move, Player, Position } from './types';

/** Text for a location as it appears in move notation. */
export function locationLabel(location: Location): string {
  switch (location.kind) {
    case 'point':
      return String(location.point);
    case 'bar':
      return 'bar';
    case 'off':
      return 'off';
  }
}

/** e.g. `13 → 8 · 5` — the label used on legal-move buttons. */
export function formatMove(move: Move): string {
  return `${locationLabel(move.from)} → ${locationLabel(move.to)} · ${move.die}`;
}

/**
 * Short backgammon move notation, e.g. `13/8`, `8/5*`, `bar/20`, `6/off`.
 * `hit` adds the asterisk for a blot hit.
 */
export function moveToken(move: Move, hit = false): string {
  return `${locationLabel(move.from)}/${locationLabel(move.to)}${hit ? '*' : ''}`;
}

/** e.g. `5-3`. */
export function formatDice(dice: readonly [number, number]): string {
  return `${dice[0]}-${dice[1]}`;
}

export function sameLocation(a: Location | null | undefined, b: Location | null | undefined): boolean {
  if (!a || !b) {
    return false;
  }
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'point' && b.kind === 'point') {
    return a.point === b.point;
  }
  return true;
}

export function locationKey(location: Location): string {
  return location.kind === 'point' ? `p${location.point}` : location.kind;
}

export function sameMove(a: Move, b: Move): boolean {
  return a.die === b.die && sameLocation(a.from, b.from) && sameLocation(a.to, b.to);
}

export function findMove(legalMoves: readonly Move[], candidate: Move): Move | null {
  return legalMoves.find((move) => sameMove(move, candidate)) ?? null;
}

/** Legal moves whose source is `from`. */
export function movesFrom(legalMoves: readonly Move[], from: Location | null): Move[] {
  if (!from) {
    return [];
  }
  return legalMoves.filter((move) => sameLocation(move.from, from));
}

/** Legal moves that bear a checker off from `from`. */
export function offMovesFrom(legalMoves: readonly Move[], from: Location | null): Move[] {
  return movesFrom(legalMoves, from).filter((move) => move.to.kind === 'off');
}

/**
 * Is `move` a hit? True when the mover lands on a point holding exactly one
 * opposing checker. Uses the position *before* the move is applied.
 */
export function isHit(position: Position, move: Move): boolean {
  if (move.to.kind !== 'point') {
    return false;
  }
  const raw = position.points[move.to.point - 1] ?? 0;
  return position.to_move === 'white' ? raw === -1 : raw === 1;
}

/**
 * Apply one move to a copy of the position, without dice/turn bookkeeping.
 * Used by the casual bot to evaluate candidate plays; the wasm engine remains
 * the authority for what is legal.
 */
export function applyMoveToPosition(position: Position, move: Move): Position {
  const next: Position = {
    points: [...position.points],
    bar: [...position.bar] as [number, number],
    off: [...position.off] as [number, number],
    cube: { ...position.cube },
    to_move: position.to_move,
  };
  const mover = position.to_move;
  const sign = mover === 'white' ? 1 : -1;

  if (move.from.kind === 'bar') {
    next.bar[mover === 'white' ? 0 : 1] -= 1;
  } else if (move.from.kind === 'point') {
    next.points[move.from.point - 1] -= sign; // white +1 -> -1; black -1 -> +1
  }

  if (move.to.kind === 'off') {
    next.off[mover === 'white' ? 0 : 1] += 1;
  } else if (move.to.kind === 'point') {
    const index = move.to.point - 1;
    const raw = next.points[index];
    // Hit: exactly one opposing checker on the destination.
    if (mover === 'white' && raw === -1) {
      next.points[index] = 0;
      next.bar[1] += 1;
    } else if (mover === 'black' && raw === 1) {
      next.points[index] = 0;
      next.bar[0] += 1;
    }
    next.points[index] += sign;
  }
  return next;
}

/**
 * Display name for a side. Table HUD code passes the names captured in the
 * table view; the persona defaults remain as a fallback for legacy callers.
 */
export function playerDisplayName(
  player: Player,
  mode: 'hotseat' | 'computer',
  names?: Partial<PlayerNames>,
): string {
  if (player === 'white') {
    return names?.white ?? DEFAULT_WHITE_NAME;
  }
  return names?.black ?? (mode === 'computer' ? DEFAULT_OPPONENT_NAME : DEFAULT_SECOND_NAME);
}

/** Name used in compact copy (history rows, badges). Captured names are used whole. */
export function playerShortName(
  player: Player,
  mode: 'hotseat' | 'computer',
  names?: Partial<PlayerNames>,
): string {
  return playerDisplayName(player, mode, names);
}

/** "Guest" is the name used when a hotseat second player is not a stored profile. */
export const GUEST_DISPLAY_NAME = GUEST_NAME;

/** "Single game" | "Gammon" | "Backgammon" from result points / cube value. */
export function resultKindLabel(points: number, cubeValue: number): string {
  const safeCube = cubeValue > 0 ? cubeValue : 1;
  const multiplier = Math.round(points / safeCube);
  if (multiplier >= 3) {
    return 'Backgammon';
  }
  if (multiplier === 2) {
    return 'Gammon';
  }
  return 'Single game';
}
