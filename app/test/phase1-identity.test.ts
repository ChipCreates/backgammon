/**
 * Phase 1 identity plumbing: sanitize + attribute captured profile/opponent
 * ids (best-effort for legacy tables), result-side mapping, and the default
 * setup helper that direct `#/table` starts use.
 */
import { describe, expect, it } from 'vitest';
import type { TableView } from '../src/game/controller';
import {
  attributeIdentity,
  attributeTableRecord,
  attributeTables,
  emptyTableIdentity,
  hasCompleteIdentity,
  resultSidesForTable,
  sanitizeTableIdentity,
  sideForPlayer,
} from '../src/game/identity';
import { DEFAULT_OPPONENT_NAME, DEFAULT_WHITE_NAME, GUEST_NAME } from '../src/game/names';
import {
  addOpponent,
  addProfile,
  defaultProfilesStore,
  defaultSetupForMode,
  defaultNamesForMode,
  setActiveOpponent,
  setActiveProfile,
  type ProfilesMutation,
  type ProfilesStore,
} from '../src/game/profiles';
import { DEFAULT_SETTINGS } from '../src/game/settings';
import { emptyTablesStore, makeTableRecord, upsertTable, type TableRecord, type TablesStore } from '../src/game/tables';
import type { SaveFile } from '../src/game/save';
import type { Position } from '../src/game/types';

function must(result: ProfilesMutation): ProfilesStore {
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.store;
}

function storeWithPeople(): ProfilesStore {
  let store = defaultProfilesStore();
  store = must(addProfile(store, 'Ada Lovelace'));
  store = must(addOpponent(store, 'Rita B.'));
  // Make the named opponent the active/default one for the setup helper tests.
  const rita = store.opponents.find((opponent) => opponent.name === 'Rita B.');
  if (rita !== undefined) {
    store = must(setActiveOpponent(store, rita.id));
  }
  return store;
}

function namesIn(store: ProfilesStore): { ada: string; grace: string; rita: string } {
  const ada = store.profiles.find((profile) => profile.name === 'Ada Lovelace')?.id ?? '';
  const grace = store.profiles.find((profile) => profile.name === 'Marcus K.')?.id ?? '';
  const rita = store.opponents.find((opponent) => opponent.name === 'Rita B.')?.id ?? '';
  return { ada, grace, rita };
}

const EMPTY_POSITION: Position = {
  points: new Array<number>(24).fill(0),
  bar: [0, 0],
  off: [0, 0],
  cube: { value: 1, owner: null },
  to_move: 'white',
};

function makeView(overrides: Partial<TableView> = {}): TableView {
  return {
    position: EMPTY_POSITION,
    phase: { kind: 'preroll', dice_remaining: null },
    legalMoves: [],
    result: null,
    canOfferDouble: false,
    hasLegalMove: false,
    match: { score: [0, 0], target: 7 },
    matchOver: false,
    matchWinner: null,
    gameOverReason: null,
    lastRoll: null,
    diceNonce: 0,
    turns: [],
    canUndo: false,
    gameNumber: 1,
    mode: 'hotseat',
    target: 7,
    turnNo: 0,
    botTurn: false,
    resultKind: null,
    fixture: null,
    whiteName: DEFAULT_WHITE_NAME,
    blackName: 'Marcus K.',
    gameKey: '20261219-0',
    whiteProfileId: null,
    blackProfileId: null,
    blackBotId: null,
    ...overrides,
  };
}

function makeSave(overrides: Partial<SaveFile> = {}): SaveFile {
  return {
    version: 1,
    savedAt: 111,
    gameSnapshot: '{"version":1}',
    matchSnapshot: '{"version":1}',
    target: 7,
    mode: 'hotseat',
    history: [],
    settings: DEFAULT_SETTINGS,
    extras: {
      turnNo: 0,
      moveCount: 0,
      gameNumber: 1,
      seedBase: '20261219',
      seedCursor: 1,
      lastRoll: null,
      diceNonce: 0,
      gameOverReason: null,
      fixture: null,
      whiteName: DEFAULT_WHITE_NAME,
      blackName: 'Marcus K.',
      whiteProfileId: null,
      blackProfileId: null,
      blackBotId: null,
    },
    ...overrides,
  };
}

function recordWith(overrides: Partial<TableView>, saveOverrides: Partial<SaveFile> = {}): TableRecord {
  const view = makeView(overrides);
  return makeTableRecord({ id: 'table-1', view, save: makeSave({ ...saveOverrides, mode: view.mode, target: view.target }), now: 1000 });
}

describe('sanitizeTableIdentity', () => {
  it('trims ids, drops blanks/overlong values and clears mode-irrelevant slots', () => {
    expect(sanitizeTableIdentity(null)).toEqual({ whiteProfileId: null, blackProfileId: null, blackBotId: null });
    expect(sanitizeTableIdentity({ whiteProfileId: '  p-1 ', blackProfileId: 'p-2', blackBotId: 'b-3' })).toEqual({
      whiteProfileId: 'p-1',
      blackProfileId: 'p-2',
      blackBotId: 'b-3',
    });
    expect(sanitizeTableIdentity({ whiteProfileId: '', blackProfileId: '   ', blackBotId: 7 })).toEqual(emptyTableIdentity());
    expect(sanitizeTableIdentity({ whiteProfileId: 'x'.repeat(121), blackProfileId: 'p-2' }, 'hotseat')).toEqual({
      whiteProfileId: null,
      blackProfileId: 'p-2',
      blackBotId: null,
    });
    // computer mode: no black profile, keep the bot
    expect(sanitizeTableIdentity({ whiteProfileId: 'p-1', blackProfileId: 'p-2', blackBotId: 'b-3' }, 'computer')).toEqual({
      whiteProfileId: 'p-1',
      blackProfileId: null,
      blackBotId: 'b-3',
    });
    // hotseat: no bot
    expect(sanitizeTableIdentity({ whiteProfileId: 'p-1', blackProfileId: 'p-2', blackBotId: 'b-3' }, 'hotseat')).toEqual({
      whiteProfileId: 'p-1',
      blackProfileId: 'p-2',
      blackBotId: null,
    });
  });
});

describe('attributeIdentity (legacy best-effort)', () => {
  const store = storeWithPeople();
  const ids = namesIn(store);

  it('keeps provided ids even when the profile/opponent was deleted', () => {
    const result = attributeIdentity(
      {
        mode: 'hotseat',
        whiteName: 'Somebody Deleted',
        blackName: 'Guest',
        whiteProfileId: 'deleted-profile-id',
        blackProfileId: null,
        blackBotId: null,
      },
      store,
    );
    expect(result).toEqual({ whiteProfileId: 'deleted-profile-id', blackProfileId: null, blackBotId: null });
  });

  it('matches missing ids by captured name (case/space-insensitive) for both modes', () => {
    // hotseat: white Ada, black Grace Hopper -> profile match
    expect(
      attributeIdentity(
        { mode: 'hotseat', whiteName: '  ada   lovelace ', blackName: 'MARCUS K.', whiteProfileId: null, blackProfileId: null, blackBotId: null },
        store,
      ),
    ).toEqual({ whiteProfileId: ids.ada, blackProfileId: ids.grace, blackBotId: null });

    // computer: black matched against opponents, not profiles
    expect(
      attributeIdentity(
        { mode: 'computer', whiteName: 'Ada Lovelace', blackName: '  rita   b. ', whiteProfileId: null, blackProfileId: null, blackBotId: null },
        store,
      ),
    ).toEqual({ whiteProfileId: ids.ada, blackProfileId: null, blackBotId: ids.rita });

    // computer black name that only matches a profile is NOT attributed as a bot
    expect(
      attributeIdentity(
        { mode: 'computer', whiteName: 'Elena V.', blackName: 'Marcus K.', whiteProfileId: null, blackProfileId: null, blackBotId: null },
        store,
      ),
    ).toEqual({ whiteProfileId: store.profiles[0]?.id ?? null, blackProfileId: null, blackBotId: null });
  });

  it('leaves unmatched names null (Guest / unattributed) and ignores irrelevant ids', () => {
    expect(
      attributeIdentity(
        { mode: 'hotseat', whiteName: 'Nobody', blackName: 'Guest', whiteProfileId: null, blackProfileId: null, blackBotId: null },
        store,
      ),
    ).toEqual({ whiteProfileId: null, blackProfileId: null, blackBotId: null });
    // a blackBotId supplied in hotseat is dropped; a blackProfileId in computer is dropped
    expect(
      attributeIdentity(
        { mode: 'hotseat', whiteName: 'Ada Lovelace', blackName: 'Guest', whiteProfileId: null, blackProfileId: null, blackBotId: ids.rita },
        store,
      ),
    ).toEqual({ whiteProfileId: ids.ada, blackProfileId: null, blackBotId: null });
    expect(
      attributeIdentity(
        { mode: 'computer', whiteName: 'Ada Lovelace', blackName: 'Guest', whiteProfileId: null, blackProfileId: ids.grace, blackBotId: null },
        store,
      ),
    ).toEqual({ whiteProfileId: ids.ada, blackProfileId: null, blackBotId: null });
  });

  it('hasCompleteIdentity reflects the mode', () => {
    expect(hasCompleteIdentity({ whiteProfileId: 'p', blackProfileId: 'p2', blackBotId: null }, 'hotseat')).toBe(true);
    expect(hasCompleteIdentity({ whiteProfileId: 'p', blackProfileId: null, blackBotId: 'b' }, 'hotseat')).toBe(false);
    expect(hasCompleteIdentity({ whiteProfileId: 'p', blackProfileId: null, blackBotId: 'b' }, 'computer')).toBe(true);
    expect(hasCompleteIdentity({ whiteProfileId: null, blackProfileId: null, blackBotId: 'b' }, 'computer')).toBe(false);
  });
});

describe('table identity attribution', () => {
  const store = storeWithPeople();
  const ids = namesIn(store);

  it('attributes a legacy hotseat record by name and syncs ids into the save extras', () => {
    const legacy = recordWith({ whiteName: 'Elena V.', blackName: 'Ada Lovelace', mode: 'hotseat', whiteProfileId: null, blackProfileId: null, blackBotId: null });
    expect(legacy.whiteProfileId).toBeNull();
    const attributed = attributeTableRecord(legacy, store);
    expect(attributed.whiteProfileId).toBe(store.profiles.find((p) => p.name === 'Elena V.')?.id);
    expect(attributed.blackProfileId).toBe(ids.ada);
    expect(attributed.blackBotId).toBeNull();
    expect(attributed.save.extras.whiteProfileId).toBe(attributed.whiteProfileId);
    expect(attributed.save.extras.blackProfileId).toBe(ids.ada);
    // the original record is not mutated
    expect(legacy.whiteProfileId).toBeNull();
    expect(legacy.save.extras.whiteProfileId).toBeNull();
  });

  it('attributes a legacy computer record to the named opponent', () => {
    const legacy = recordWith({ mode: 'computer', whiteName: 'Ada Lovelace', blackName: 'Rita B.', whiteProfileId: null, blackProfileId: null, blackBotId: null });
    const attributed = attributeTableRecord(legacy, store);
    expect(attributed.whiteProfileId).toBe(ids.ada);
    expect(attributed.blackProfileId).toBeNull();
    expect(attributed.blackBotId).toBe(ids.rita);
    expect(attributed.save.extras.blackBotId).toBe(ids.rita);
  });

  it('keeps complete identities untouched and returns the same objects', () => {
    const complete = recordWith({
      whiteName: 'Old Name',
      blackName: 'Old Opponent',
      whiteProfileId: 'p-old',
      blackProfileId: 'p2-old',
      blackBotId: null,
    });
    expect(attributeTableRecord(complete, store)).toBe(complete);
    const tables: TablesStore = upsertTable(emptyTablesStore(), complete);
    expect(attributeTables(tables, store)).toBe(tables);
  });

  it('does not guess Guest or unmatched names and only rewrites changed records', () => {
    const guest = recordWith({ whiteName: 'Elena V.', blackName: 'Guest' });
    const attributedGuest = attributeTableRecord(guest, store);
    expect(attributedGuest.whiteProfileId).not.toBeNull();
    expect(attributedGuest.blackProfileId).toBeNull();
    expect(attributedGuest.blackBotId).toBeNull();

    const unknown = recordWith({ whiteName: 'Nobody At All', blackName: 'Guest' });
    expect(attributeTableRecord(unknown, store)).toBe(unknown);

    let tables = upsertTable(emptyTablesStore(), unknown);
    const before = tables;
    expect(attributeTables(tables, store)).toBe(before);
    tables = upsertTable(tables, guest);
    const after = attributeTables(tables, store);
    expect(after).not.toBe(tables);
    expect(after.tables[0]?.whiteProfileId).not.toBeNull();
  });

  it('a legacys record migration-style round-trip through sanitize keeps attribute work possible', () => {
    // Sanitizing a record without ids keeps them null (no profiles available there);
    // attribution is the App's boot step.
    const tables: TablesStore = upsertTable(emptyTablesStore(), recordWith({ whiteName: 'Ada Lovelace', blackName: 'Rita B.', mode: 'computer' }));
    expect(tables.tables[0]?.whiteProfileId).toBeNull();
    const attributed = attributeTables(tables, store);
    expect(attributed.tables[0]?.blackBotId).toBe(ids.rita);
  });
});

describe('result sides for a finished table', () => {
  it('maps hotseat profiles, Guest, and computer bots correctly', () => {
    const localHotseat = resultSidesForTable({
      mode: 'hotseat',
      whiteName: 'Ada Lovelace',
      blackName: 'Marcus K.',
      identity: { whiteProfileId: 'p-ada', blackProfileId: 'p-marcus', blackBotId: null },
    });
    expect(localHotseat.white).toEqual({ name: 'Ada Lovelace', kind: 'local', profileId: 'p-ada', botId: null });
    expect(localHotseat.black).toEqual({ name: 'Marcus K.', kind: 'local', profileId: 'p-marcus', botId: null });
    expect(sideForPlayer(localHotseat, 'black')).toBe(localHotseat.black);

    const guest = resultSidesForTable({
      mode: 'hotseat',
      whiteName: 'Elena V.',
      blackName: GUEST_NAME,
      identity: { whiteProfileId: 'p-elena', blackProfileId: null, blackBotId: null },
    });
    expect(guest.black).toEqual({ name: GUEST_NAME, kind: 'guest', profileId: null, botId: null });

    const bot = resultSidesForTable({
      mode: 'computer',
      whiteName: 'Ada Lovelace',
      blackName: 'Rita B.',
      identity: { whiteProfileId: 'p-ada', blackProfileId: 'p-ignored', blackBotId: 'o-rita' },
    });
    expect(bot.white).toEqual({ name: 'Ada Lovelace', kind: 'local', profileId: 'p-ada', botId: null });
    expect(bot.black).toEqual({ name: 'Rita B.', kind: 'bot', profileId: null, botId: 'o-rita' });
  });

  it('unattributed sides become Guest (white) / bot-without-id (computer black) / Guest (hotseat black)', () => {
    const unattributed = resultSidesForTable({
      mode: 'hotseat',
      whiteName: 'Old White',
      blackName: 'Old Black',
      identity: emptyTableIdentity(),
    });
    expect(unattributed.white).toMatchObject({ kind: 'guest', profileId: null, botId: null });
    expect(unattributed.black).toMatchObject({ kind: 'guest', profileId: null, botId: null });

    const botUnattributed = resultSidesForTable({
      mode: 'computer',
      whiteName: 'Old White',
      blackName: 'Old Bot',
      identity: emptyTableIdentity(),
    });
    expect(botUnattributed.black).toEqual({ name: 'Old Bot', kind: 'bot', profileId: null, botId: null });
  });
});

describe('default setup for direct #/table starts', () => {
  it('returns names + ids for hotseat and computer mode', () => {
    const store = storeWithPeople();
    const ids = namesIn(store);

    const hotseat = defaultSetupForMode(store, 'hotseat');
    expect(hotseat).toEqual({
      whiteName: 'Elena V.',
      blackName: 'Marcus K.',
      whiteProfileId: store.profiles[0]?.id,
      blackProfileId: ids.grace,
      blackBotId: null,
    });

    const computer = defaultSetupForMode(store, 'computer');
    expect(computer).toEqual({
      whiteName: 'Elena V.',
      blackName: 'Rita B.',
      whiteProfileId: store.profiles[0]?.id,
      blackProfileId: null,
      blackBotId: ids.rita,
    });

    // names stay in lock-step with defaultNamesForMode (existing tests/consumers)
    expect({ whiteName: hotseat.whiteName, blackName: hotseat.blackName }).toEqual(defaultNamesForMode(store, 'hotseat'));
    expect({ whiteName: computer.whiteName, blackName: computer.blackName }).toEqual(defaultNamesForMode(store, 'computer'));
  });

  it('falls back to Guest when there is no other profile, and follows active selections', () => {
    const store = storeWithPeople();
    const ids = namesIn(store);
    const marcus = store.profiles.find((profile) => profile.name === 'Marcus K.');
    if (marcus === undefined) throw new Error('missing marcus');
    const withActive = must(setActiveProfile(store, marcus.id));
    const solo = must(setActiveOpponent(withActive, ids.rita));
    // add a named opponent and keep only one profile by reconstructing a one-profile store
    const oneProfile: ProfilesStore = {
      ...solo,
      profiles: withActive.profiles.filter((profile) => profile.id === marcus.id),
      activeProfileId: marcus.id,
    };
    const hotseat = defaultSetupForMode(oneProfile, 'hotseat');
    expect(hotseat.whiteProfileId).toBe(marcus.id);
    expect(hotseat.blackProfileId).toBeNull();
    expect(hotseat.blackName).toBe(GUEST_NAME);
    expect(hotseat.blackBotId).toBeNull();

    const computer = defaultSetupForMode(oneProfile, 'computer');
    expect(computer.blackBotId).toBe(ids.rita);
    expect(computer.blackName).toBe('Rita B.');
  });

  it('the default profile/opponent names remain Elena V. / Marcus K. / Computer', () => {
    const fresh = defaultProfilesStore();
    expect(defaultSetupForMode(fresh, 'hotseat')).toMatchObject({
      whiteName: 'Elena V.',
      blackName: 'Marcus K.',
      blackBotId: null,
    });
    expect(defaultSetupForMode(fresh, 'computer')).toMatchObject({
      whiteName: 'Elena V.',
      blackName: DEFAULT_OPPONENT_NAME,
      blackProfileId: null,
    });
    expect(DEFAULT_WHITE_NAME).toBe('Elena V.');
  });
});
