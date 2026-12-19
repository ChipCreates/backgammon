import type { Player, Position } from './types';

/**
 * Pip count: the number of pips a side still has to travel to bear off.
 * A checker on the bar needs 25; a borne-off checker needs 0.
 * White travels 24 -> 1 (point p costs p), black travels 1 -> 24 (point p
 * costs 25 - p).
 */
export function pipCount(position: Position, player: Player): number {
  let total = 0;
  for (let i = 0; i < position.points.length; i += 1) {
    const raw = position.points[i] ?? 0;
    const count = player === 'white' ? Math.max(0, raw) : Math.max(0, -raw);
    if (count > 0) {
      const point = i + 1;
      total += count * (player === 'white' ? point : 25 - point);
    }
  }
  total += (player === 'white' ? position.bar[0] : position.bar[1]) * 25;
  return total;
}

export function pipCounts(position: Position): { white: number; black: number } {
  return {
    white: pipCount(position, 'white'),
    black: pipCount(position, 'black'),
  };
}

/**
 * Positive when `player` is ahead on pips (has fewer pips remaining), which is
 * the number shown as a "+N" badge next to the leader in the HUD.
 */
export function pipLead(position: Position, player: Player): number {
  const own = pipCount(position, player);
  const other = pipCount(position, player === 'white' ? 'black' : 'white');
  return other - own;
}

/** Checkers of `player` still on the board (points + bar). */
export function checkersOnBoard(position: Position, player: Player): number {
  let total = player === 'white' ? position.bar[0] : position.bar[1];
  for (const raw of position.points) {
    total += player === 'white' ? Math.max(0, raw) : Math.max(0, -raw);
  }
  return total;
}

/** Total checkers borne off by a side (0..15). */
export function checkersOff(position: Position, player: Player): number {
  return position.off[player === 'white' ? 0 : 1];
}
