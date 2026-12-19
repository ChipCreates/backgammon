import { cleanName, nameKey } from './names';
import type { ProfilesStore } from './profiles';
import type { TableRecord, TablesStore } from './tables';
import type { GameMode, Player, TableIdentity } from './types';

/**
 * Stable table identity (docs/phase1-sovereign.md §2.1).
 *
 * A table captures the profile/opponent IDs it started with, alongside the
 * captured display names. Results are attributed by these IDs (so renames keep
 * working) while names stay as captured. Older tables without IDs are
 * attributed best-effort by matching captured names against the *current*
 * profiles/opponents; if nothing matches they stay Guest/unattributed.
 */

const MAX_ID_LENGTH = 120;

function sanitizeId(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ID_LENGTH) {
    return null;
  }
  return trimmed;
}

/**
 * Sanitize untrusted identity fields. When the mode is known, irrelevant ids
 * are cleared (computer mode never has a black profile; hotseat never a bot).
 */
export function sanitizeTableIdentity(
  raw: { whiteProfileId?: unknown; blackProfileId?: unknown; blackBotId?: unknown } | null | undefined,
  mode?: GameMode,
): TableIdentity {
  const whiteProfileId = sanitizeId(raw?.whiteProfileId);
  let blackProfileId = sanitizeId(raw?.blackProfileId);
  let blackBotId = sanitizeId(raw?.blackBotId);
  if (mode === 'computer') {
    blackProfileId = null;
  } else if (mode === 'hotseat') {
    blackBotId = null;
  }
  return { whiteProfileId, blackProfileId, blackBotId };
}

export function emptyTableIdentity(): TableIdentity {
  return { whiteProfileId: null, blackProfileId: null, blackBotId: null };
}

export interface IdentityAttributionInput extends TableIdentity {
  whiteName: string;
  blackName: string;
  mode: GameMode;
}

/**
 * Fill in missing IDs by matching captured names to the current store. IDs
 * that are already present are kept even if the profile/opponent was deleted
 * later (the result still knows who played; the leaderboard ignores deleted
 * identities).
 */
export function attributeIdentity(input: IdentityAttributionInput, store: ProfilesStore): TableIdentity {
  const provided = sanitizeTableIdentity(input, input.mode);
  const whiteNameKey = nameKey(cleanName(input.whiteName));
  const blackNameKey = nameKey(cleanName(input.blackName));

  let whiteProfileId = provided.whiteProfileId;
  if (whiteProfileId === null) {
    whiteProfileId = store.profiles.find((profile) => nameKey(profile.name) === whiteNameKey)?.id ?? null;
  }

  if (input.mode === 'computer') {
    let blackBotId = provided.blackBotId;
    if (blackBotId === null) {
      blackBotId = store.opponents.find((opponent) => nameKey(opponent.name) === blackNameKey)?.id ?? null;
    }
    return { whiteProfileId, blackProfileId: null, blackBotId };
  }

  let blackProfileId = provided.blackProfileId;
  if (blackProfileId === null) {
    blackProfileId = store.profiles.find((profile) => nameKey(profile.name) === blackNameKey)?.id ?? null;
  }
  return { whiteProfileId, blackProfileId, blackBotId: null };
}

/** True when every field already has a value (no attribution work to do). */
export function hasCompleteIdentity(identity: TableIdentity, mode: GameMode): boolean {
  if (identity.whiteProfileId === null) {
    return false;
  }
  return mode === 'computer' ? identity.blackBotId !== null : identity.blackProfileId !== null;
}

/**
 * Result sides for a finished game: white is a local profile (Guest when
 * unattributed), black is a bot in computer mode, else a local profile or Guest.
 */
export interface ResultSideIdentity {
  name: string;
  kind: 'local' | 'bot' | 'guest';
  profileId: string | null;
  botId: string | null;
}

export function resultSidesForTable(input: {
  mode: GameMode;
  whiteName: string;
  blackName: string;
  identity: TableIdentity;
}): { white: ResultSideIdentity; black: ResultSideIdentity } {
  const identity = sanitizeTableIdentity(input.identity, input.mode);
  const white: ResultSideIdentity =
    identity.whiteProfileId !== null
      ? { name: input.whiteName, kind: 'local', profileId: identity.whiteProfileId, botId: null }
      : { name: input.whiteName, kind: 'guest', profileId: null, botId: null };
  const black: ResultSideIdentity =
    input.mode === 'computer'
      ? { name: input.blackName, kind: 'bot', profileId: null, botId: identity.blackBotId }
      : identity.blackProfileId !== null
        ? { name: input.blackName, kind: 'local', profileId: identity.blackProfileId, botId: null }
        : { name: input.blackName, kind: 'guest', profileId: null, botId: null };
  return { white, black };
}

/**
 * Best-effort identity attribution for a persisted table record (legacy
 * records have null ids). Existing ids are kept; only missing ones are matched
 * by captured name against the current profiles/opponents. The attributed ids
 * are written into the record AND its save extras so restoring the controller
 * preserves them.
 */
export function attributeTableRecord(record: TableRecord, store: ProfilesStore): TableRecord {
  const identity = attributeIdentity(
    {
      mode: record.mode,
      whiteName: record.whiteName,
      blackName: record.blackName,
      whiteProfileId: record.whiteProfileId,
      blackProfileId: record.blackProfileId,
      blackBotId: record.blackBotId,
    },
    store,
  );
  const unchanged =
    identity.whiteProfileId === record.whiteProfileId &&
    identity.blackProfileId === record.blackProfileId &&
    identity.blackBotId === record.blackBotId;
  if (unchanged) {
    return record;
  }
  return {
    ...record,
    ...identity,
    save: { ...record.save, extras: { ...record.save.extras, ...identity } },
  };
}

/** Attribute every table in a store; returns the same object when nothing changed. */
export function attributeTables(tables: TablesStore, store: ProfilesStore): TablesStore {
  let changed = false;
  const next = tables.tables.map((record) => {
    const attributed = attributeTableRecord(record, store);
    if (attributed !== record) {
      changed = true;
    }
    return attributed;
  });
  return changed ? { ...tables, tables: next } : tables;
}

/** Winner-side helper for display helpers/tests. */
export function sideForPlayer(
  sides: { white: ResultSideIdentity; black: ResultSideIdentity },
  player: Player,
): ResultSideIdentity {
  return player === 'white' ? sides.white : sides.black;
}
