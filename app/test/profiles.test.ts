/**
 * Local profiles + named computer opponents store (docs/tables-profiles-hardware.md §2).
 * Pure logic only: validation, limits, active/default switching, corruption fallback,
 * persistence and the helpers the Lobby/App use for default names.
 */
import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '../src/platform/bridge';
import { GUEST_NAME, cleanName, isValidName, nameKey, nameLength, sanitizeStoredName } from '../src/game/names';
import {
  DEFAULT_OPPONENT_ID,
  DEFAULT_PROFILE_IDS,
  MAX_OPPONENTS,
  MAX_PROFILES,
  PROFILES_KEY,
  PROFILES_VERSION,
  activeOpponent,
  activeProfile,
  addOpponent,
  addProfile,
  clearProfiles,
  defaultNamesForMode,
  defaultProfilesStore,
  defaultSecondPlayerName,
  deleteOpponent,
  deleteProfile,
  loadProfiles,
  opponentById,
  player2Options,
  profileById,
  renameOpponent,
  renameProfile,
  sanitizeProfilesStore,
  saveProfiles,
  setActiveOpponent,
  setActiveProfile,
  type ProfilesMutation,
  type ProfilesStore,
} from '../src/game/profiles';

function memoryStorage(initial: Record<string, string> = {}): StorageAdapter & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    available: true,
    get: (key) => data.get(key) ?? null,
    set: (key, value) => {
      data.set(key, value);
    },
    remove: (key) => {
      data.delete(key);
    },
  };
}

/** Unwrap a mutation in tests (throws with the human-readable error). */
function must(result: ProfilesMutation): ProfilesStore {
  if (!result.ok) {
    throw new Error(`unexpected mutation failure: ${result.error}`);
  }
  return result.store;
}

function addNamedProfiles(store: ProfilesStore, names: string[]): ProfilesStore {
  let next = store;
  for (const name of names) {
    const result = addProfile(next, name);
    if (!result.ok) {
      throw new Error(`unexpected add failure: ${result.error}`);
    }
    next = result.store;
  }
  return next;
}

describe('name rules', () => {
  it('cleans, collapses and length-checks names (Unicode allowed)', () => {
    expect(cleanName('  Ada   Lovelace  ')).toBe('Ada Lovelace');
    expect(cleanName('Ada\u0000\u001fLovelace')).toBe('AdaLovelace');
    expect(cleanName('Line\nBreak\tName')).toBe('LineBreakName');
    expect(cleanName('  ')).toBe('');
    expect(nameLength('Ada')).toBe(3);
    expect(nameLength('🎲🎲')).toBe(2);
    expect(isValidName('Ada')).toBe(true);
    expect(isValidName('')).toBe(false);
    expect(isValidName('x'.repeat(24))).toBe(true);
    expect(isValidName('x'.repeat(25))).toBe(false);
    expect(isValidName('🎲'.repeat(24))).toBe(true);
    expect(isValidName('🎲'.repeat(25))).toBe(false);
    expect(nameKey('  ELENA   v. ')).toBe('elena v.');
  });

  it('sanitizes untrusted stored names with a fallback', () => {
    expect(sanitizeStoredName('  Ada  ', 'Fallback')).toBe('Ada');
    expect(sanitizeStoredName('', 'Fallback')).toBe('Fallback');
    expect(sanitizeStoredName('x'.repeat(25), 'Fallback')).toBe('Fallback');
    expect(sanitizeStoredName(42, 'Fallback')).toBe('Fallback');
    expect(sanitizeStoredName(null, 'Fallback')).toBe('Fallback');
  });
});

describe('defaults and loading', () => {
  it('first load gives Elena V. (active) + Marcus K. and the Computer opponent', () => {
    const store = defaultProfilesStore();
    expect(store.version).toBe(PROFILES_VERSION);
    expect(store.profiles.map((p) => p.name)).toEqual(['Elena V.', 'Marcus K.']);
    expect(store.profiles.map((p) => p.id)).toEqual([DEFAULT_PROFILE_IDS.elena, DEFAULT_PROFILE_IDS.marcus]);
    expect(store.opponents.map((o) => o.name)).toEqual(['Computer']);
    expect(store.opponents[0]?.id).toBe(DEFAULT_OPPONENT_ID);
    expect(store.activeProfileId).toBe(DEFAULT_PROFILE_IDS.elena);
    expect(store.activeOpponentId).toBe(DEFAULT_OPPONENT_ID);
    // deterministic + fresh objects each call
    expect(defaultProfilesStore()).toEqual(store);
    expect(defaultProfilesStore()).not.toBe(store);
  });

  it('missing storage yields defaults without a corruption notice', () => {
    expect(loadProfiles(memoryStorage())).toEqual({ store: defaultProfilesStore(), corrupt: false });
  });

  it('round-trips through saveProfiles/loadProfiles', () => {
    const storage = memoryStorage();
    let store = must(addProfile(defaultProfilesStore(), 'Ada Lovelace', 100));
    store = must(addOpponent(store, 'Rusty', 200));
    store = must(setActiveProfile(store, store.profiles[2]?.id ?? ''));
    store = must(setActiveOpponent(store, store.opponents[1]?.id ?? ''));
    saveProfiles(storage, store);
    expect(loadProfiles(storage)).toEqual({ store, corrupt: false });
    clearProfiles(storage);
    expect(loadProfiles(storage).store).toEqual(defaultProfilesStore());
  });

  it('corrupt JSON falls back to defaults with corrupt=true', () => {
    const storage = memoryStorage({ [PROFILES_KEY]: '{not json' });
    const result = loadProfiles(storage);
    expect(result.corrupt).toBe(true);
    expect(result.store).toEqual(defaultProfilesStore());
  });

  it('sanitizes bad rows, duplicates, limits and dangling active ids', () => {
    const raw = {
      version: 1,
      profiles: [
        { id: 'p1', name: '  Ada  ', createdAt: 10 },
        { id: 'p2', name: 'ada', createdAt: 11 }, // duplicate name (case-insensitive)
        { id: 'p1', name: 'Duplicate id', createdAt: 12 },
        { id: 'p3', name: '', createdAt: 13 },
        { name: 'No id', createdAt: 14 },
        { id: 'p4', name: 'x'.repeat(25), createdAt: 15 },
        { id: 'p5', name: 'Grace Hopper', createdAt: 'nope' },
        'junk',
      ],
      opponents: [
        { id: 'o1', name: 'Rusty', createdAt: 1 },
        { id: 'o2', name: 'RUSTY', createdAt: 2 },
      ],
      activeProfileId: 'missing',
      activeOpponentId: 'o1',
      unknownKey: 'ignored',
    };
    const result = sanitizeProfilesStore(raw);
    expect(result).not.toBeNull();
    const store = result?.store;
    // a duplicate id is regenerated (kept, not dropped); bad names/rows are dropped
    expect(store?.profiles.map((p) => p.name)).toEqual(['Ada', 'Duplicate id', 'No id', 'Grace Hopper']);
    expect(store?.profiles[0]?.id).toBe('p1');
    expect(store?.profiles[3]?.id).toBe('p5');
    expect(store?.profiles[1]?.id).not.toBe(store?.profiles[2]?.id);
    expect(store?.profiles[1]?.createdAt).toBe(12);
    expect(store?.profiles[3]?.createdAt).toBe(0);
    expect(store?.opponents.map((o) => o.name)).toEqual(['Rusty']);
    // dangling activeProfileId repaired to the first remaining profile
    expect(store?.activeProfileId).toBe('p1');
    expect(store?.activeOpponentId).toBe('o1');
    expect(result?.repaired).toBe(true);
    expect(JSON.stringify(store)).not.toContain('ignored');
  });

  it('falls back per list when a list is not an array, and null for a bad root', () => {
    const partial = sanitizeProfilesStore({ version: 1, profiles: 'nope', opponents: 'nope' });
    expect(partial?.store.profiles.map((p) => p.name)).toEqual(['Elena V.', 'Marcus K.']);
    expect(partial?.store.opponents.map((o) => o.name)).toEqual(['Computer']);
    expect(partial?.repaired).toBe(true);
    expect(sanitizeProfilesStore(null)).toBeNull();
    expect(sanitizeProfilesStore({ version: 2 })).toBeNull();
    expect(sanitizeProfilesStore({ version: 1, profiles: [], opponents: [] })?.store.profiles.length).toBe(2);
  });

  it('caps sanitized lists at 8 and drops extras with repaired=true', () => {
    const profiles = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `Player ${i}`, createdAt: i }));
    const opponents = Array.from({ length: 10 }, (_, i) => ({ id: `o${i}`, name: `Bot ${i}`, createdAt: i }));
    const result = sanitizeProfilesStore({ version: 1, profiles, opponents, activeProfileId: 'p0', activeOpponentId: 'o0' });
    expect(result?.store.profiles).toHaveLength(MAX_PROFILES);
    expect(result?.store.opponents).toHaveLength(MAX_OPPONENTS);
    expect(result?.repaired).toBe(true);
    expect(result?.store.activeProfileId).toBe('p0');
  });
});

describe('profile mutations', () => {
  it('adds a cleaned profile and rejects invalid / duplicate names with clear errors', () => {
    const base = defaultProfilesStore();
    const added = addProfile(base, '  Ada   Lovelace  ', 100);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const profile = added.store.profiles[2];
    expect(profile?.name).toBe('Ada Lovelace');
    expect(profile?.createdAt).toBe(100);
    expect(added.store.profiles).toHaveLength(3);
    expect(added.store.activeProfileId).toBe(base.activeProfileId); // adding does not switch active

    const empty = addProfile(base, '   ');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error).toMatch(/Enter a player name/);

    const tooLong = addProfile(base, 'y'.repeat(25));
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.error).toMatch(/up to 24 characters/);

    const duplicate = addProfile(base, 'elena v.');
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error).toMatch(/already used/);

    const collapsedDuplicate = addProfile(base, '  Elena   V. ');
    expect(collapsedDuplicate.ok).toBe(false);

    const unicode = addProfile(base, '  Ünal  🎲 ');
    expect(unicode.ok).toBe(true);
    if (unicode.ok) expect(unicode.store.profiles[2]?.name).toBe('Ünal 🎲');
  });

  it('renames a profile (excluding itself) and validates', () => {
    const base = must(addProfile(defaultProfilesStore(), 'Ada Lovelace'));
    const second = base.profiles[1];
    if (second === undefined) throw new Error('missing second profile');
    const renamed = renameProfile(base, second.id, '  Marcus  Aurelius ');
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.store.profiles[1]?.name).toBe('Marcus Aurelius');
      expect(renamed.store.profiles[1]?.id).toBe(second.id);
      expect(renamed.store.profiles[1]?.createdAt).toBe(second.createdAt);
      // the original store is not mutated
      expect(base.profiles[1]?.name).toBe('Marcus K.');
    }
    // renaming to its own current name (case/space-insensitive) is allowed
    expect(renameProfile(base, second.id, '  marcus   k. ')).toMatchObject({ ok: true });
    // renaming to another profile's name is not
    const clash = renameProfile(base, second.id, 'ADA LOVELACE');
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(clash.error).toMatch(/already used/);
    // empty / unknown id
    expect(renameProfile(base, second.id, '')).toMatchObject({ ok: false });
    expect(renameProfile(base, 'missing', 'New Name')).toMatchObject({ ok: false });
  });

  it('sets the active profile and supports Play-as semantics', () => {
    const base = defaultProfilesStore();
    const marcus = base.profiles[1];
    if (marcus === undefined) throw new Error('missing marcus');
    const result = setActiveProfile(base, marcus.id);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.store.activeProfileId).toBe(marcus.id);
      expect(activeProfile(result.store).name).toBe('Marcus K.');
      expect(player2Options(result.store).map((p) => p.name)).toEqual(['Elena V.']);
    }
    expect(setActiveProfile(base, 'nope')).toMatchObject({ ok: false });
    expect(activeProfile(base).name).toBe('Elena V.');
  });

  it('deletes profiles, never the last one, and moves active when needed', () => {
    const base = addNamedProfiles(defaultProfilesStore(), ['Ada Lovelace']);
    const elena = base.profiles[0];
    const marcus = base.profiles[1];
    const ada = base.profiles[2];
    if (elena === undefined || marcus === undefined || ada === undefined) throw new Error('missing profiles');

    // deleting the active profile selects the first remaining one
    const deletedActive = deleteProfile(base, elena.id);
    expect(deletedActive.ok).toBe(true);
    if (deletedActive.ok) {
      expect(deletedActive.store.profiles.map((p) => p.name)).toEqual(['Marcus K.', 'Ada Lovelace']);
      expect(deletedActive.store.activeProfileId).toBe(marcus.id);
    }

    // deleting a non-active profile keeps the active profile
    const deletedOther = deleteProfile(base, ada.id);
    expect(deletedOther.ok).toBe(true);
    if (deletedOther.ok) {
      expect(deletedOther.store.activeProfileId).toBe(elena.id);
      expect(deletedOther.store.profiles).toHaveLength(2);
    }

    // the last profile cannot be deleted
    const step1 = deleteProfile(base, marcus.id);
    if (!step1.ok) throw new Error(step1.error);
    const step2 = deleteProfile(step1.store, ada.id);
    if (!step2.ok) throw new Error(step2.error);
    expect(step2.store.profiles.map((p) => p.name)).toEqual(['Elena V.']);
    const last = step2.store.profiles[0];
    if (last === undefined) throw new Error('missing last profile');
    const refused = deleteProfile(step2.store, last.id);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toMatch(/at least one local player/);
    expect(step2.store.profiles).toHaveLength(1);
    expect(deleteProfile(base, 'missing')).toMatchObject({ ok: false });
  });

  it('caps profiles at 8', () => {
    let store = defaultProfilesStore();
    store = addNamedProfiles(store, ['P3', 'P4', 'P5', 'P6', 'P7', 'P8']);
    expect(store.profiles).toHaveLength(MAX_PROFILES);
    const ninth = addProfile(store, 'P9');
    expect(ninth.ok).toBe(false);
    if (!ninth.ok) expect(ninth.error).toMatch(/up to 8 local players/);
    expect(store.profiles).toHaveLength(8);
  });

  it('adds unique ids for new profiles', () => {
    let store = defaultProfilesStore();
    const ids = new Set(store.profiles.map((p) => p.id));
    for (let i = 0; i < 6; i += 1) {
      const result = addProfile(store, `Player ${i}`);
      if (!result.ok) throw new Error(result.error);
      store = result.store;
      const added = store.profiles[store.profiles.length - 1];
      expect(added).toBeDefined();
      if (added !== undefined) {
        expect(ids.has(added.id)).toBe(false);
        ids.add(added.id);
      }
    }
  });
});

describe('computer opponent mutations', () => {
  it('adds / renames / sets default / deletes opponents and never allows zero', () => {
    const base = defaultProfilesStore();
    const computer = base.opponents[0];
    if (computer === undefined) throw new Error('missing computer');

    const added = addOpponent(base, 'Rusty');
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const rusty = added.store.opponents[1];
    expect(rusty?.name).toBe('Rusty');
    expect(added.store.activeOpponentId).toBe(computer.id);

    // duplicate (case-insensitive) rejected; empty/too long rejected
    expect(addOpponent(base, ' computer ')).toMatchObject({ ok: false });
    expect(addOpponent(base, '')).toMatchObject({ ok: false });
    expect(addOpponent(base, 'z'.repeat(25))).toMatchObject({ ok: false });

    // make default
    if (rusty === undefined) throw new Error('missing rusty');
    const active = setActiveOpponent(added.store, rusty.id);
    expect(active.ok).toBe(true);
    if (active.ok) {
      expect(active.store.activeOpponentId).toBe(rusty.id);
      expect(activeOpponent(active.store).name).toBe('Rusty');
      expect(defaultNamesForMode(active.store, 'computer')).toEqual({ whiteName: 'Elena V.', blackName: 'Rusty' });
    }
    expect(setActiveOpponent(base, 'nope')).toMatchObject({ ok: false });

    // rename (self allowed, clash rejected)
    const renamed = renameOpponent(added.store, rusty.id, '  Rusty   II ');
    expect(renamed.ok).toBe(true);
    if (renamed.ok) expect(renamed.store.opponents[1]?.name).toBe('Rusty II');
    expect(renameOpponent(added.store, rusty.id, 'COMPUTER')).toMatchObject({ ok: false });
    expect(renameOpponent(added.store, 'missing', 'X')).toMatchObject({ ok: false });

    // delete default -> first remaining becomes default
    const deletedDefault = deleteOpponent(active.ok ? active.store : added.store, rusty.id);
    expect(deletedDefault.ok).toBe(true);
    if (deletedDefault.ok) {
      expect(deletedDefault.store.opponents.map((o) => o.name)).toEqual(['Computer']);
      expect(deletedDefault.store.activeOpponentId).toBe(computer.id);
    }
    // deleting the only opponent is refused
    const refused = deleteOpponent(base, computer.id);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toMatch(/at least one computer opponent/);
    expect(deleteOpponent(base, 'missing')).toMatchObject({ ok: false });
  });

  it('caps opponents at 8', () => {
    let store = defaultProfilesStore();
    for (let i = 0; i < 7; i += 1) {
      const result = addOpponent(store, `Bot ${i}`);
      if (!result.ok) throw new Error(result.error);
      store = result.store;
    }
    expect(store.opponents).toHaveLength(8);
    const ninth = addOpponent(store, 'Bot 9');
    expect(ninth.ok).toBe(false);
    if (!ninth.ok) expect(ninth.error).toMatch(/up to 8 computer opponents/);
  });
});

describe('lookup + default-name helpers', () => {
  it('finds rows by id and lists valid hotseat opponents', () => {
    const store = must(addProfile(defaultProfilesStore(), 'Ada Lovelace'));
    const ada = store.profiles[2];
    if (ada === undefined) throw new Error('missing ada');
    expect(profileById(store, ada.id)?.name).toBe('Ada Lovelace');
    expect(profileById(store, null)).toBeUndefined();
    expect(opponentById(store, DEFAULT_OPPONENT_ID)?.name).toBe('Computer');
    expect(player2Options(store).map((p) => p.name)).toEqual(['Marcus K.', 'Ada Lovelace']);
  });

  it('defaults hotseat black to the first other profile, else Guest', () => {
    const store = defaultProfilesStore();
    expect(defaultSecondPlayerName(store)).toBe('Marcus K.');
    expect(defaultNamesForMode(store, 'hotseat')).toEqual({ whiteName: 'Elena V.', blackName: 'Marcus K.' });
    expect(defaultNamesForMode(store, 'computer')).toEqual({ whiteName: 'Elena V.', blackName: 'Computer' });

    // only one profile -> Guest
    const marcus = store.profiles[1];
    if (marcus === undefined) throw new Error('missing marcus');
    const solo = deleteProfile(store, marcus.id);
    if (!solo.ok) throw new Error(solo.error);
    expect(defaultSecondPlayerName(solo.store)).toBe(GUEST_NAME);
    expect(defaultNamesForMode(solo.store, 'hotseat')).toEqual({ whiteName: 'Elena V.', blackName: 'Guest' });
  });
});
