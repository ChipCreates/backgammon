/**
 * Multi-table store (docs/tables-profiles-hardware.md §3.1): summaries,
 * ordering, capacity 8, active-table selection, termination bookkeeping,
 * sanitize-on-read and corrupt-store handling. Restoring snapshots through
 * wasm is covered in ui-controller.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '../src/platform/bridge';
import type { TableView } from '../src/game/controller';
import type { SaveFile } from '../src/game/save';
import { DEFAULT_SETTINGS } from '../src/game/settings';
import {
  MAX_TABLES,
  TABLES_KEY,
  TABLES_VERSION,
  clearTables,
  describeTablePhase,
  emptyTablesStore,
  findTable,
  isTablesFull,
  loadTables,
  makeTableRecord,
  newTableId,
  pickTableToOpen,
  relativeTimeLabel,
  removeTable,
  sanitizeTablesStore,
  saveTables,
  setActiveTable,
  sortTables,
  tableModeLabel,
  tableScore,
  tableTitle,
  upsertTable,
  type TableRecord,
} from '../src/game/tables';
import type { GameMode, GameResult, Position } from '../src/game/types';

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

const EMPTY_POSITION: Position = {
  points: new Array<number>(24).fill(0),
  bar: [0, 0],
  off: [0, 0],
  cube: { value: 1, owner: null },
  to_move: 'white',
};

function makeView(overrides: Partial<TableView> = {}): TableView {
  const position = overrides.position ?? EMPTY_POSITION;
  return {
    position,
    phase: { kind: 'preroll', dice_remaining: null },
    legalMoves: [],
    result: null,
    canOfferDouble: true,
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
    whiteName: 'Elena V.',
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
      seedBase: '42',
      seedCursor: 0,
      lastRoll: null,
      diceNonce: 0,
      gameOverReason: null,
      fixture: null,
      whiteName: 'Elena V.',
      blackName: 'Marcus K.',
      whiteProfileId: null,
      blackProfileId: null,
      blackBotId: null,
    },
    ...overrides,
  };
}

function makeRecord(id: string, updatedAt: number, overrides: Partial<TableRecord> = {}): TableRecord {
  const view = makeView({ whiteName: overrides.whiteName ?? 'Elena V.', blackName: overrides.blackName ?? 'Marcus K.' });
  return {
    ...makeTableRecord({ id, view, save: makeSave(), now: updatedAt }),
    ...overrides,
  };
}

const MODE: GameMode = 'computer';

describe('empty store + summaries', () => {
  it('starts empty with no active table and reports a missing payload', () => {
    expect(emptyTablesStore()).toEqual({ version: TABLES_VERSION, activeTableId: null, tables: [] });
    expect(loadTables(memoryStorage())).toEqual({
      store: emptyTablesStore(),
      corrupt: false,
      repaired: false,
      exists: false,
    });
    const storage = memoryStorage();
    saveTables(storage, emptyTablesStore());
    expect(loadTables(storage).exists).toBe(true);
    clearTables(storage);
    expect(loadTables(storage).exists).toBe(false);
    expect(storage.data.has(TABLES_KEY)).toBe(false);
  });

  it('builds a summary from the live view (enough to render the Lobby without wasm)', () => {
    const position = { ...EMPTY_POSITION, to_move: 'black' as const };
    const view = makeView({
      phase: { kind: 'moving', dice_remaining: [6, 2] },
      position,
      match: { score: [2, 1], target: 5 },
      gameNumber: 3,
      target: 5,
      fixture: 'endgame-single',
      whiteName: 'Ada Lovelace',
      blackName: 'Rusty',
      mode: 'computer',
    });
    const record = makeTableRecord({ id: 'table-1', view, save: makeSave({ savedAt: 500 }), now: 900 });
    expect(record.id).toBe('table-1');
    expect(record.createdAt).toBe(900);
    expect(record.updatedAt).toBe(900);
    expect(record.mode).toBe('computer');
    expect(record.target).toBe(5);
    expect(record.whiteName).toBe('Ada Lovelace');
    expect(record.blackName).toBe('Rusty');
    expect(record.summary).toEqual({
      score: [2, 1],
      phase: 'moving',
      toMove: 'black',
      gameNumber: 3,
      matchOver: false,
      matchWinner: null,
      fixture: 'endgame-single',
      savedAt: 500,
    });
    expect(tableTitle(record)).toBe('Ada Lovelace vs Rusty');
    expect(tableModeLabel(record)).toBe('Casual bot');
    expect(tableScore(record)).toBe('2–1');
    expect(describeTablePhase(record)).toBe('Rusty mid-turn');
  });

  it('keeps the original createdAt when updating an existing record', () => {
    const view = makeView({ match: { score: [1, 0], target: 7 }, gameNumber: 2 });
    const existing = makeTableRecord({ id: 't', view: makeView(), save: makeSave(), now: 100 });
    const updated = makeTableRecord({
      id: 't',
      view,
      save: makeSave({ savedAt: 650 }),
      existing,
      now: 700,
    });
    expect(updated.createdAt).toBe(100);
    expect(updated.updatedAt).toBe(700);
    expect(updated.summary.score).toEqual([1, 0]);
    expect(updated.summary.gameNumber).toBe(2);
  });

  it('describes every phase with captured names', () => {
    const names = { whiteName: 'Ada Lovelace', blackName: 'Grace Hopper' };
    const phase = (kind: 'openingroll' | 'preroll' | 'moving' | 'cubeoffered' | 'gameover', extra: Partial<TableView> = {}) =>
      makeTableRecord({
        id: 't',
        view: makeView({ ...names, phase: { kind, dice_remaining: null }, ...extra }),
        save: makeSave(),
      });
    expect(describeTablePhase(phase('openingroll'))).toBe('Opening roll');
    expect(describeTablePhase(phase('preroll'))).toBe('Ada Lovelace to roll');
    expect(describeTablePhase(phase('preroll', { position: { ...EMPTY_POSITION, to_move: 'black' } }))).toBe('Grace Hopper to roll');
    expect(describeTablePhase(phase('moving'))).toBe('Ada Lovelace mid-turn');
    expect(describeTablePhase(phase('cubeoffered'))).toBe('Double on the table');
    expect(describeTablePhase(phase('gameover'))).toBe('Game over');
    const finished = phase('gameover', {
      match: { score: [7, 3], target: 7 },
      matchOver: true,
      matchWinner: 'black',
      result: { winner: 'black', points: 2 } as GameResult,
    });
    expect(describeTablePhase(finished)).toBe('Grace Hopper won the match');
    expect(tableModeLabel(phase('moving'))).toBe('Two players');
  });
});

describe('ordering, capacity and active table', () => {
  it('sorts by updatedAt desc, then createdAt desc, then id', () => {
    const records = [
      makeRecord('a', 100, { createdAt: 100 }),
      makeRecord('b', 300, { createdAt: 100 }),
      makeRecord('c', 200, { createdAt: 200 }),
      makeRecord('d', 200, { createdAt: 300 }),
    ];
    expect(sortTables(records).map((r) => r.id)).toEqual(['b', 'd', 'c', 'a']);
    // sortTables does not mutate the input
    expect(records.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('upserts in most-recent-first order and replaces existing ids', () => {
    let store = emptyTablesStore();
    store = upsertTable(store, makeRecord('one', 100));
    store = upsertTable(store, makeRecord('two', 200));
    store = upsertTable(store, makeRecord('three', 300));
    expect(store.tables.map((t) => t.id)).toEqual(['three', 'two', 'one']);
    // update "one" -> moves to the front, no duplicate
    store = upsertTable(store, { ...makeRecord('one', 400), summary: { ...makeRecord('one', 400).summary, gameNumber: 9 } });
    expect(store.tables.map((t) => t.id)).toEqual(['one', 'three', 'two']);
    expect(findTable(store, 'one')?.summary.gameNumber).toBe(9);
    expect(findTable(store, null)).toBeUndefined();
  });

  it('caps at 8: refuses a 9th new table but still updates existing ones', () => {
    let store = emptyTablesStore();
    for (let i = 0; i < MAX_TABLES; i += 1) {
      store = upsertTable(store, makeRecord(`t${i}`, 100 + i));
    }
    expect(store.tables).toHaveLength(MAX_TABLES);
    expect(isTablesFull(store)).toBe(true);
    const full = store;
    const ninth = upsertTable(full, makeRecord('t9', 999));
    expect(ninth).toBe(full); // unchanged reference: nothing dropped, nothing added
    expect(ninth.tables).toHaveLength(MAX_TABLES);
    expect(findTable(ninth, 't9')).toBeUndefined();
    // replacing an existing record is still allowed at capacity
    const updated = upsertTable(full, makeRecord('t3', 1200));
    expect(updated.tables).toHaveLength(MAX_TABLES);
    expect(updated.tables[0]?.id).toBe('t3');
    expect(updated.tables[0]?.updatedAt).toBe(1200);
  });

  it('removes only the requested table and keeps/clears activeTableId correctly', () => {
    let store = emptyTablesStore();
    store = upsertTable(store, makeRecord('a', 100));
    store = upsertTable(store, makeRecord('b', 300));
    store = upsertTable(store, makeRecord('c', 200));
    store = setActiveTable(store, 'b');
    expect(store.activeTableId).toBe('b');

    // remove a non-active table: active stays
    const afterC = removeTable(store, 'c');
    expect(afterC.tables.map((t) => t.id)).toEqual(['b', 'a']);
    expect(afterC.activeTableId).toBe('b');

    // remove the active table: active becomes null, the rest stay
    const afterB = removeTable(afterC, 'b');
    expect(afterB.tables.map((t) => t.id)).toEqual(['a']);
    expect(afterB.activeTableId).toBeNull();

    // removing an unknown id is a no-op
    expect(removeTable(store, 'nope')).toBe(store);
  });

  it('setActiveTable only accepts existing ids and can clear the selection', () => {
    let store = upsertTable(emptyTablesStore(), makeRecord('a', 100));
    store = upsertTable(store, makeRecord('b', 200));
    expect(setActiveTable(store, 'a').activeTableId).toBe('a');
    expect(setActiveTable(store, 'missing').activeTableId).toBeNull();
    expect(setActiveTable(store, null).activeTableId).toBeNull();
    expect(setActiveTable(store, 'b').activeTableId).toBe('b');
  });

  it('pickTableToOpen prefers a valid active table, else the most recent, else nothing', () => {
    let store = upsertTable(emptyTablesStore(), makeRecord('old', 100));
    store = upsertTable(store, makeRecord('new', 200));
    expect(pickTableToOpen(store)?.id).toBe('new');
    expect(pickTableToOpen(setActiveTable(store, 'old'))?.id).toBe('old');
    // simulate a stale active id (e.g. hand-built store) -> falls back to the most recent
    expect(pickTableToOpen({ ...store, activeTableId: 'gone' })?.id).toBe('new');
    expect(pickTableToOpen(emptyTablesStore())).toBeNull();
  });

  it('generates unique-ish table ids', () => {
    const ids = new Set(Array.from({ length: 30 }, () => newTableId()));
    expect(ids.size).toBe(30);
    for (const id of ids) {
      expect(id.startsWith('table-')).toBe(true);
    }
  });
});

describe('sanitize-on-read', () => {
  it('rejects unusable roots', () => {
    expect(sanitizeTablesStore(null)).toBeNull();
    expect(sanitizeTablesStore({ version: 2, tables: [] })).toBeNull();
    expect(sanitizeTablesStore({ version: 1, tables: 'nope' })).toBeNull();
    expect(sanitizeTablesStore({ version: 1 })).toBeNull();
  });

  it('sanitizes names, summary fields, fixtures and active ids; syncs save names', () => {
    const raw = {
      version: 1,
      activeTableId: 'missing',
      tables: [
        {
          id: 't1',
          createdAt: 10,
          updatedAt: 20,
          mode: 'ignored-mode', // save is authoritative
          target: 999,
          whiteName: '  Ada   Lovelace ',
          blackName: 'x'.repeat(25), // invalid -> fallback from save
          summary: {
            score: [2, 1],
            phase: 'preroll',
            toMove: 'white',
            gameNumber: 3,
            matchOver: false,
            matchWinner: 'black',
            fixture: 'not-a-fixture',
            savedAt: 1234,
          },
          save: makeSave({
            mode: MODE,
            target: 5,
            extras: { ...makeSave().extras, whiteName: 'Old White', blackName: 'Rusty' },
          }),
        },
      ],
    };
    const result = sanitizeTablesStore(raw);
    expect(result).not.toBeNull();
    expect(result?.repaired).toBe(true);
    const record = result?.store.tables[0];
    expect(record?.id).toBe('t1');
    expect(record?.whiteName).toBe('Ada Lovelace');
    expect(record?.blackName).toBe('Rusty'); // invalid stored name -> save fallback
    expect(record?.save.extras.whiteName).toBe('Ada Lovelace'); // synced
    expect(record?.save.extras.blackName).toBe('Rusty');
    expect(record?.mode).toBe('computer'); // from the save, not the untrusted top-level field
    expect(record?.target).toBe(5);
    expect(record?.summary.score).toEqual([2, 1]);
    expect(record?.summary.fixture).toBeNull(); // unknown fixture ids are ignored
    expect(record?.summary.matchWinner).toBeNull(); // winner only meaningful when matchOver
    // invalid active id is cleared
    expect(result?.store.activeTableId).toBeNull();
  });

  it('drops individually invalid records but keeps the valid ones', () => {
    const valid = makeRecord('good', 300);
    const raw = {
      version: 1,
      activeTableId: 'good',
      tables: [
        valid,
        { ...makeRecord('bad-save', 200), save: { ...makeSave(), gameSnapshot: '' } },
        { ...makeRecord('bad-summary', 250), summary: { ...makeRecord('bad-summary', 250).summary, phase: 'exploding' } },
        { ...makeRecord('bad-id', 260), id: '' },
        { ...makeRecord('good', 400), summary: { ...makeRecord('good', 400).summary, gameNumber: 99 } }, // duplicate id -> dropped
        'junk',
      ],
    };
    const result = sanitizeTablesStore(raw);
    expect(result?.store.tables.map((t) => t.id)).toEqual(['good']);
    expect(result?.store.tables[0]?.summary.gameNumber).toBe(1); // the first "good" record wins
    expect(result?.store.activeTableId).toBe('good');
    expect(result?.repaired).toBe(true);
  });

  it('caps at 8 records, keeping the most recently updated', () => {
    const tables = Array.from({ length: 10 }, (_, i) => makeRecord(`t${i}`, 100 + i));
    const result = sanitizeTablesStore({ version: 1, activeTableId: 't0', tables });
    expect(result?.store.tables).toHaveLength(MAX_TABLES);
    expect(result?.store.tables.map((t) => t.id)).toEqual(['t9', 't8', 't7', 't6', 't5', 't4', 't3', 't2']);
    // t0 fell off, so the active id is cleared
    expect(result?.store.activeTableId).toBeNull();
    expect(result?.repaired).toBe(true);
  });

  it('keeps a valid active id and reports no repair for a clean store', () => {
    const store = setActiveTable(upsertTable(upsertTable(emptyTablesStore(), makeRecord('a', 100)), makeRecord('b', 200)), 'a');
    const result = sanitizeTablesStore(JSON.parse(JSON.stringify(store)));
    expect(result?.repaired).toBe(false);
    expect(result?.store).toEqual(store);
  });
});

describe('loadTables corruption handling', () => {
  it('unreadable JSON is discarded with corrupt=true and never throws', () => {
    const storage = memoryStorage({ [TABLES_KEY]: '{not json' });
    expect(loadTables(storage)).toEqual({ store: emptyTablesStore(), corrupt: true, repaired: false, exists: true });
  });

  it('a wrong version/shape is discarded', () => {
    const storage = memoryStorage({ [TABLES_KEY]: JSON.stringify({ version: 7, tables: [] }) });
    expect(loadTables(storage)).toEqual({ store: emptyTablesStore(), corrupt: true, repaired: false, exists: true });
  });

  it('a partly unreadable store keeps the valid tables and flags repaired for a notice', () => {
    const good = makeRecord('good', 300);
    const raw = { version: 1, activeTableId: 'good', tables: [good, { id: 'broken' }] };
    const storage = memoryStorage({ [TABLES_KEY]: JSON.stringify(raw) });
    const loaded = loadTables(storage);
    expect(loaded.exists).toBe(true);
    expect(loaded.corrupt).toBe(false); // the store itself was readable
    expect(loaded.repaired).toBe(true); // one bad record was dropped
    expect(loaded.store.tables.map((t) => t.id)).toEqual(['good']);
    expect(loaded.store.activeTableId).toBe('good');
  });

  it('round-trips a clean store through saveTables/loadTables', () => {
    let store = upsertTable(emptyTablesStore(), makeRecord('a', 100));
    store = upsertTable(store, makeRecord('b', 200));
    store = setActiveTable(store, 'b');
    const storage = memoryStorage();
    saveTables(storage, store);
    expect(loadTables(storage)).toEqual({ store, corrupt: false, repaired: false, exists: true });
  });
});

describe('relative time labels', () => {
  it('describes recent, minute, hour and day ages', () => {
    const now = 1_000_000_000;
    expect(relativeTimeLabel(now - 10_000, now)).toBe('just now');
    expect(relativeTimeLabel(now - 3 * 60_000, now)).toBe('3 min ago');
    expect(relativeTimeLabel(now - 2 * 3_600_000, now)).toBe('2 h ago');
    expect(relativeTimeLabel(now - 3 * 86_400_000, now)).toBe('3 d ago');
    expect(relativeTimeLabel(0, now)).toBe('');
    expect(relativeTimeLabel(Number.NaN, now)).toBe('');
  });
});
