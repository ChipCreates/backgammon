import type { StorageAdapter } from '../platform/bridge';
import { newId } from './ids';
import {
  DEFAULT_OPPONENT_NAME,
  DEFAULT_SECOND_NAME,
  DEFAULT_WHITE_NAME,
  GUEST_NAME,
  MAX_NAME_LENGTH,
  cleanName,
  isValidName,
  nameKey,
} from './names';
import type { GameMode, TableIdentity } from './types';

/**
 * Local profiles + named computer opponents. Pure data + localStorage via the
 * PlatformBridge; no wasm/DOM dependencies, so everything is unit-testable.
 *
 * Names are labels on this device, not accounts. A table captures the names it
 * starts with (see game/save.ts + game/controller.ts), so renaming a profile
 * affects new tables and the header, not tables that already started.
 */

export const PROFILES_KEY = 'tavla3d.profiles.v1';
export const PROFILES_VERSION = 1 as const;
export const MAX_PROFILES = 8;
export const MAX_OPPONENTS = 8;
/** Stable ids for the default rows (tests + deterministic migration). */
export const DEFAULT_PROFILE_IDS = { elena: 'profile-elena', marcus: 'profile-marcus' } as const;
export const DEFAULT_OPPONENT_ID = 'opponent-computer';

export interface LocalProfile {
  id: string;
  name: string;
  createdAt: number;
}

export interface ComputerOpponent {
  id: string;
  name: string;
  createdAt: number;
}

export interface ProfilesStore {
  version: typeof PROFILES_VERSION;
  profiles: LocalProfile[];
  opponents: ComputerOpponent[];
  activeProfileId: string;
  activeOpponentId: string;
}

export type ProfilesMutation = { ok: true; store: ProfilesStore } | { ok: false; error: string };

type EntityKind = 'player' | 'opponent';

function defaultProfileList(): LocalProfile[] {
  return [
    { id: DEFAULT_PROFILE_IDS.elena, name: DEFAULT_WHITE_NAME, createdAt: 0 },
    { id: DEFAULT_PROFILE_IDS.marcus, name: DEFAULT_SECOND_NAME, createdAt: 0 },
  ];
}

function defaultOpponentList(): ComputerOpponent[] {
  return [{ id: DEFAULT_OPPONENT_ID, name: DEFAULT_OPPONENT_NAME, createdAt: 0 }];
}

/** First-load defaults: Elena V. (active) + Marcus K.; opponent "Computer". */
export function defaultProfilesStore(): ProfilesStore {
  return {
    version: PROFILES_VERSION,
    profiles: defaultProfileList(),
    opponents: defaultOpponentList(),
    activeProfileId: DEFAULT_PROFILE_IDS.elena,
    activeOpponentId: DEFAULT_OPPONENT_ID,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findProfile(store: ProfilesStore, id: string): LocalProfile | undefined {
  return store.profiles.find((profile) => profile.id === id);
}

function findOpponent(store: ProfilesStore, id: string): ComputerOpponent | undefined {
  return store.opponents.find((opponent) => opponent.id === id);
}

/** Validate a raw display name against a list, excluding the row being renamed. */
function validateName(
  raw: string,
  list: readonly { id: string; name: string }[],
  excludeId: string | undefined,
  kind: EntityKind,
): { ok: true; name: string } | { ok: false; error: string } {
  const name = cleanName(typeof raw === 'string' ? raw : '');
  if (name.length === 0) {
    return { ok: false, error: kind === 'player' ? 'Enter a player name.' : 'Enter an opponent name.' };
  }
  if (!isValidName(name) || name.length > MAX_NAME_LENGTH + 64) {
    return { ok: false, error: `Names can be up to ${MAX_NAME_LENGTH} characters.` };
  }
  const key = nameKey(name);
  if (list.some((item) => item.id !== excludeId && nameKey(item.name) === key)) {
    return { ok: false, error: `"${name}" is already used by another ${kind}. Try a different name.` };
  }
  return { ok: true, name };
}

// ------------------------------------------------------------------ profiles

export function addProfile(store: ProfilesStore, rawName: string, now: number = Date.now()): ProfilesMutation {
  if (store.profiles.length >= MAX_PROFILES) {
    return { ok: false, error: `You can keep up to ${MAX_PROFILES} local players. Delete one to add another.` };
  }
  const check = validateName(rawName, store.profiles, undefined, 'player');
  if (!check.ok) {
    return check;
  }
  const profile: LocalProfile = { id: newId('profile'), name: check.name, createdAt: now };
  return { ok: true, store: { ...store, profiles: [...store.profiles, profile] } };
}

export function renameProfile(store: ProfilesStore, id: string, rawName: string): ProfilesMutation {
  const existing = findProfile(store, id);
  if (existing === undefined) {
    return { ok: false, error: 'That player no longer exists.' };
  }
  const check = validateName(rawName, store.profiles, id, 'player');
  if (!check.ok) {
    return check;
  }
  return {
    ok: true,
    store: {
      ...store,
      profiles: store.profiles.map((profile) => (profile.id === id ? { ...profile, name: check.name } : profile)),
    },
  };
}

export function deleteProfile(store: ProfilesStore, id: string): ProfilesMutation {
  if (findProfile(store, id) === undefined) {
    return { ok: false, error: 'That player no longer exists.' };
  }
  if (store.profiles.length <= 1) {
    return { ok: false, error: 'You need at least one local player.' };
  }
  const profiles = store.profiles.filter((profile) => profile.id !== id);
  const activeProfileId =
    store.activeProfileId === id ? (profiles[0]?.id ?? DEFAULT_PROFILE_IDS.elena) : store.activeProfileId;
  return { ok: true, store: { ...store, profiles, activeProfileId } };
}

export function setActiveProfile(store: ProfilesStore, id: string): ProfilesMutation {
  if (findProfile(store, id) === undefined) {
    return { ok: false, error: 'That player no longer exists.' };
  }
  return { ok: true, store: { ...store, activeProfileId: id } };
}

// ------------------------------------------------------------------ opponents

export function addOpponent(store: ProfilesStore, rawName: string, now: number = Date.now()): ProfilesMutation {
  if (store.opponents.length >= MAX_OPPONENTS) {
    return { ok: false, error: `You can keep up to ${MAX_OPPONENTS} computer opponents. Delete one to add another.` };
  }
  const check = validateName(rawName, store.opponents, undefined, 'opponent');
  if (!check.ok) {
    return check;
  }
  const opponent: ComputerOpponent = { id: newId('opponent'), name: check.name, createdAt: now };
  return { ok: true, store: { ...store, opponents: [...store.opponents, opponent] } };
}

export function renameOpponent(store: ProfilesStore, id: string, rawName: string): ProfilesMutation {
  const existing = findOpponent(store, id);
  if (existing === undefined) {
    return { ok: false, error: 'That computer opponent no longer exists.' };
  }
  const check = validateName(rawName, store.opponents, id, 'opponent');
  if (!check.ok) {
    return check;
  }
  return {
    ok: true,
    store: {
      ...store,
      opponents: store.opponents.map((opponent) => (opponent.id === id ? { ...opponent, name: check.name } : opponent)),
    },
  };
}

export function deleteOpponent(store: ProfilesStore, id: string): ProfilesMutation {
  if (findOpponent(store, id) === undefined) {
    return { ok: false, error: 'That computer opponent no longer exists.' };
  }
  if (store.opponents.length <= 1) {
    return { ok: false, error: 'You need at least one computer opponent.' };
  }
  const opponents = store.opponents.filter((opponent) => opponent.id !== id);
  const activeOpponentId =
    store.activeOpponentId === id ? (opponents[0]?.id ?? DEFAULT_OPPONENT_ID) : store.activeOpponentId;
  return { ok: true, store: { ...store, opponents, activeOpponentId } };
}

export function setActiveOpponent(store: ProfilesStore, id: string): ProfilesMutation {
  if (findOpponent(store, id) === undefined) {
    return { ok: false, error: 'That computer opponent no longer exists.' };
  }
  return { ok: true, store: { ...store, activeOpponentId: id } };
}

// ------------------------------------------------------------------ helpers

/** The active local profile, falling back to the first usable row. */
export function activeProfile(store: ProfilesStore): LocalProfile {
  return (
    store.profiles.find((profile) => profile.id === store.activeProfileId) ??
    store.profiles[0] ?? { id: DEFAULT_PROFILE_IDS.elena, name: DEFAULT_WHITE_NAME, createdAt: 0 }
  );
}

/** The default computer opponent, falling back to the first usable row. */
export function activeOpponent(store: ProfilesStore): ComputerOpponent {
  return (
    store.opponents.find((opponent) => opponent.id === store.activeOpponentId) ??
    store.opponents[0] ?? { id: DEFAULT_OPPONENT_ID, name: DEFAULT_OPPONENT_NAME, createdAt: 0 }
  );
}

export function profileById(store: ProfilesStore, id: string | null): LocalProfile | undefined {
  return id === null ? undefined : findProfile(store, id);
}

export function opponentById(store: ProfilesStore, id: string | null): ComputerOpponent | undefined {
  return id === null ? undefined : findOpponent(store, id);
}

/** All saved profiles except the active one (valid hotseat second players). */
export function player2Options(store: ProfilesStore): LocalProfile[] {
  return store.profiles.filter((profile) => profile.id !== store.activeProfileId);
}

/** Default hotseat second player: first other profile, else "Guest". */
export function defaultSecondPlayerName(store: ProfilesStore): string {
  return player2Options(store)[0]?.name ?? GUEST_NAME;
}

export interface SetupNames {
  whiteName: string;
  blackName: string;
}

/**
 * Names used when a table starts without an explicit Lobby selection (e.g. a
 * direct `#/table` or `#/table?seed=...` load): active profile on ivory, then
 * the default second player or active computer opponent on ebony.
 */
export function defaultNamesForMode(store: ProfilesStore, mode: GameMode): SetupNames {
  return {
    whiteName: activeProfile(store).name,
    blackName: mode === 'computer' ? activeOpponent(store).name : defaultSecondPlayerName(store),
  };
}

export interface DefaultSetup extends SetupNames, TableIdentity {}

/**
 * Full default setup for a fresh table started without Lobby selections:
 * names plus the captured identities (active profile / first other profile or
 * Guest / active computer opponent).
 */
export function defaultSetupForMode(store: ProfilesStore, mode: GameMode): DefaultSetup {
  const white = activeProfile(store);
  const opponent = activeOpponent(store);
  const second = player2Options(store)[0] ?? null;
  return {
    whiteName: white.name,
    blackName: mode === 'computer' ? opponent.name : (second?.name ?? GUEST_NAME),
    whiteProfileId: white.id,
    blackProfileId: mode === 'computer' ? null : (second?.id ?? null),
    blackBotId: mode === 'computer' ? opponent.id : null,
  };
}

// -------------------------------------------------------------- persistence

function sanitizeEntities(
  raw: unknown,
  fallback: () => { id: string; name: string; createdAt: number }[],
  prefix: 'profile' | 'opponent',
  max: number,
): { list: { id: string; name: string; createdAt: number }[]; repaired: boolean } {
  if (!Array.isArray(raw)) {
    return { list: fallback(), repaired: true };
  }
  const out: { id: string; name: string; createdAt: number }[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  let repaired = false;
  for (const item of raw) {
    if (out.length >= max) {
      repaired = true;
      break;
    }
    if (!isRecord(item)) {
      repaired = true;
      continue;
    }
    const name = typeof item.name === 'string' ? cleanName(item.name) : '';
    if (!isValidName(name)) {
      repaired = true;
      continue;
    }
    const key = nameKey(name);
    if (keys.has(key)) {
      repaired = true;
      continue;
    }
    let id = typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 80 ? item.id : '';
    if (id === '' || ids.has(id)) {
      id = newId(prefix);
      repaired = true;
    }
    ids.add(id);
    keys.add(key);
    const createdAt =
      typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
        ? Math.max(0, Math.floor(item.createdAt))
        : 0;
    out.push({ id, name, createdAt });
  }
  if (out.length === 0) {
    return { list: fallback(), repaired: true };
  }
  if (out.length !== raw.length) {
    repaired = true;
  }
  return { list: out, repaired };
}

export interface SanitizedProfiles {
  store: ProfilesStore;
  repaired: boolean;
}

/**
 * Sanitize an untrusted profiles payload. Returns null when the root shape is
 * unusable (wrong version / not an object) — the caller then falls back to the
 * defaults and surfaces a notice. Invalid rows are repaired/dropped.
 */
export function sanitizeProfilesStore(raw: unknown): SanitizedProfiles | null {
  if (!isRecord(raw) || raw.version !== PROFILES_VERSION) {
    return null;
  }
  const profiles = sanitizeEntities(raw.profiles, defaultProfileList, 'profile', MAX_PROFILES);
  const opponents = sanitizeEntities(raw.opponents, defaultOpponentList, 'opponent', MAX_OPPONENTS);
  const repaired = profiles.repaired || opponents.repaired;
  const activeProfileId =
    typeof raw.activeProfileId === 'string' && profiles.list.some((profile) => profile.id === raw.activeProfileId)
      ? raw.activeProfileId
      : (profiles.list[0]?.id ?? DEFAULT_PROFILE_IDS.elena);
  const activeOpponentId =
    typeof raw.activeOpponentId === 'string' && opponents.list.some((opponent) => opponent.id === raw.activeOpponentId)
      ? raw.activeOpponentId
      : (opponents.list[0]?.id ?? DEFAULT_OPPONENT_ID);
  return {
    store: {
      version: PROFILES_VERSION,
      profiles: profiles.list,
      opponents: opponents.list,
      activeProfileId,
      activeOpponentId,
    },
    repaired: repaired || activeProfileId !== raw.activeProfileId || activeOpponentId !== raw.activeOpponentId,
  };
}

export interface LoadProfilesResult {
  store: ProfilesStore;
  /** True when the stored payload was corrupt and defaults were used. */
  corrupt: boolean;
}

export function loadProfiles(storage: StorageAdapter): LoadProfilesResult {
  let text: string | null;
  try {
    text = storage.get(PROFILES_KEY);
  } catch {
    return { store: defaultProfilesStore(), corrupt: false };
  }
  if (text === null) {
    return { store: defaultProfilesStore(), corrupt: false };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    const sanitized = sanitizeProfilesStore(parsed);
    if (sanitized === null) {
      return { store: defaultProfilesStore(), corrupt: true };
    }
    return { store: sanitized.store, corrupt: sanitized.repaired };
  } catch {
    return { store: defaultProfilesStore(), corrupt: true };
  }
}

export function saveProfiles(storage: StorageAdapter, store: ProfilesStore): void {
  try {
    storage.set(PROFILES_KEY, JSON.stringify(store));
  } catch {
    // Storage may be unavailable or full; profiles still work in memory.
  }
}

export function clearProfiles(storage: StorageAdapter): void {
  try {
    storage.remove(PROFILES_KEY);
  } catch {
    // Nothing to clear.
  }
}
