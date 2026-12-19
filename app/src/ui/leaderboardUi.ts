import type { GameResultRecord, LeaderRow } from '../game/results';

/**
 * Pure display helpers for the Local Leaderboards page. Kept separate from the
 * React component so the formatting/semantics can be unit-tested in node.
 */

/** "66.7%" / "100%" from a 0..1 win rate. */
export function formatWinPct(winPct: number): string {
  if (!Number.isFinite(winPct) || winPct <= 0) {
    return '0%';
  }
  const pct = Math.min(100, Math.max(0, winPct * 100));
  return `${Number.isInteger(Math.round(pct * 10) / 10) ? Math.round(pct) : pct.toFixed(1)}%`;
}

export function formatResultKind(kind: GameResultRecord['kind']): string {
  switch (kind) {
    case 'gammon':
      return 'Gammon';
    case 'backgammon':
      return 'Backgammon';
    default:
      return 'Single game';
  }
}

export function formatResultMode(mode: GameResultRecord['mode']): string {
  return mode === 'computer' ? 'Casual bot' : 'Two players';
}

/** Winner's captured display name. */
export function resultWinnerName(result: GameResultRecord): string {
  return result.winner === 'white' ? result.white.name : result.black.name;
}

/** "3 points · Backgammon · cube 2" (points already include the cube). */
export function resultOutcomeLine(result: GameResultRecord): string {
  return `${result.points} point${result.points === 1 ? '' : 's'} · ${formatResultKind(result.kind)} · cube ${result.cubeValue}`;
}

/** "Match to 7 · Game 2 · 2–1 after this game". */
export function resultMatchContext(result: GameResultRecord): string {
  return `Match to ${result.target} · Game ${result.gameNumber} · ${result.scoreAfter[0]}–${result.scoreAfter[1]} after this game`;
}

/** Match-ending marker text, or null when the match continues. */
export function resultMatchEnding(result: GameResultRecord): string | null {
  if (!result.matchOver || result.matchWinner === null) {
    return null;
  }
  const winnerName = result.matchWinner === 'white' ? result.white.name : result.black.name;
  return `${winnerName} won the match`;
}

/** Local date/time label (locale from the runtime). */
export function formatResultTime(at: number, locale?: string): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) {
    return '';
  }
  try {
    return date.toLocaleString(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return date.toLocaleString();
  }
}

/** Short stat line for a leaderboard row, used by tests/tooltips. */
export function leaderRowSummary(row: LeaderRow): string {
  return `${row.wins}–${row.losses} (${formatWinPct(row.winPct)}) in ${row.games} games`;
}

/** Current local profile names (for tests/helpers). */
export function leaderNames(rows: readonly LeaderRow[]): string[] {
  return rows.map((row) => row.name);
}
