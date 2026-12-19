import { parseFixture } from './fixtures';
import { parseSeed } from './seed';
import type { GameMode, Route } from './types';

/** Top navigation items (in order). Rules/About are footer/Settings links. */
export const ROUTES: readonly Route[] = ['lobby', 'table', 'leaderboard', 'profiles', 'settings'];

/** Every routable screen (nav + footer/Settings pages). */
export const ALL_ROUTES: readonly Route[] = ['lobby', 'table', 'leaderboard', 'profiles', 'settings', 'rules', 'about'];
export const MATCH_TARGETS: readonly number[] = [3, 5, 7, 11];
export const DEFAULT_TARGET = 7;

export interface AppQuery {
  /** Deterministic base seed from `?seed=<decimal u64>`, or null. */
  seed: string | null;
  /** Preferred match length from `?match=<3|5|7|11>`, or null. */
  match: number | null;
  /** Preferred mode from `?mode=hotseat|computer`, or null. */
  mode: GameMode | null;
  /**
   * QA/E2E seam: `?fixture=<id>` starts games from a legal near-end position
   * (see src/game/fixtures.ts). Unknown ids are ignored; the HUD labels it.
   */
  fixture: string | null;
}

/** Map a raw location hash (`#/table`, `#table`, `#/settings?x`) to a route. */
export function parseRoute(hash: string): Route {
  const stripped = hash.replace(/^#\/?/, '').split('?')[0]?.split('/')[0]?.trim().toLowerCase() ?? '';
  if (
    stripped === 'table' ||
    stripped === 'settings' ||
    stripped === 'lobby' ||
    stripped === 'profiles' ||
    stripped === 'leaderboard' ||
    stripped === 'rules' ||
    stripped === 'about'
  ) {
    return stripped;
  }
  return 'lobby';
}

export function routeHref(route: Route): string {
  return `#/${route}`;
}

/** `?seed=...&match=...&mode=...` (tolerant of bad values: they become null). */
export function parseQuery(search: string): AppQuery {
  const params = new URLSearchParams(search);
  const seed = parseSeed(params.get('seed'));
  const matchRaw = params.get('match');
  const matchNum = matchRaw !== null && /^\d+$/.test(matchRaw) ? Number(matchRaw) : NaN;
  const match = MATCH_TARGETS.includes(matchNum) ? matchNum : null;
  const modeRaw = params.get('mode');
  const mode: GameMode | null = modeRaw === 'computer' ? 'computer' : modeRaw === 'hotseat' ? 'hotseat' : null;
  const fixture = parseFixture(params.get('fixture'));
  return { seed, match, mode, fixture };
}

export function targetFromQuery(query: AppQuery): number {
  return query.match ?? DEFAULT_TARGET;
}

export function modeFromQuery(query: AppQuery): GameMode {
  return query.mode ?? 'hotseat';
}

/**
 * Rewrite the URL hash without adding a history entry (used to normalize an
 * empty/unknown hash to the lobby while keeping the query string intact).
 */
export function replaceHash(route: Route): void {
  if (typeof window === 'undefined') {
    return;
  }
  const { pathname, search } = window.location;
  window.history.replaceState(null, '', `${pathname}${search}${routeHref(route)}`);
}
