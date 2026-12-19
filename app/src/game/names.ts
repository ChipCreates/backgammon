import type { GameMode } from './types';

/**
 * Shared display-name rules for local profiles, computer opponents and table
 * captures. Names are labels on this device, not accounts.
 */

export const MAX_NAME_LENGTH = 24;

/** Persona defaults. They keep existing tests/flows and the HUD copy stable. */
export const DEFAULT_WHITE_NAME = 'Elena V.';
export const DEFAULT_SECOND_NAME = 'Marcus K.';
export const DEFAULT_OPPONENT_NAME = 'Computer';
/** A hotseat second player does not have to be a stored profile. */
export const GUEST_NAME = 'Guest';

export const DEFAULT_PLAYER_NAMES = {
  white: DEFAULT_WHITE_NAME,
  second: DEFAULT_SECOND_NAME,
  opponent: DEFAULT_OPPONENT_NAME,
  guest: GUEST_NAME,
} as const;

/** The two sides' display names for a table. */
export interface PlayerNames {
  white: string;
  black: string;
}

/** Default black-side name for a mode (used by saves, tables and fresh starts). */
export function defaultBlackName(mode: GameMode): string {
  return mode === 'computer' ? DEFAULT_OPPONENT_NAME : DEFAULT_SECOND_NAME;
}

/** Strip control characters, collapse internal whitespace and trim. */
export function cleanName(raw: string): string {
  let stripped = '';
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    // C0, DEL and C1 control characters are dropped (lint-safe char-code loop).
    if (code < 32 || code === 127 || (code >= 128 && code <= 159)) {
      continue;
    }
    stripped += ch;
  }
  return stripped.replace(/\s+/g, ' ').trim();
}

/** Length in Unicode code points, so astral characters count as one. */
export function nameLength(name: string): number {
  return Array.from(name).length;
}

/** True for a cleaned, non-empty name of at most MAX_NAME_LENGTH characters. */
export function isValidName(name: string): boolean {
  return name.length > 0 && nameLength(name) <= MAX_NAME_LENGTH;
}

/**
 * Make untrusted stored/default data safe for display: clean it, and fall back
 * to `fallback` when it is not a usable name.
 */
export function sanitizeStoredName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const cleaned = cleanName(raw);
  return isValidName(cleaned) ? cleaned : fallback;
}

/** Case-insensitive comparison key for uniqueness checks. */
export function nameKey(name: string): string {
  return cleanName(name).toLowerCase();
}
