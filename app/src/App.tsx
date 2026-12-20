import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TableController, type TableView } from './game/controller';
import { attributeTables } from './game/identity';
import { activeProfile, defaultSetupForMode, loadProfiles, saveProfiles, setActiveOpponent, type ProfilesStore } from './game/profiles';
import { reconcileResult } from './game/resultSync';
import { loadResults, saveResults, type ResultsStore } from './game/results';
import { modeFromQuery, parseQuery, replaceHash, routeHref, targetFromQuery, type AppQuery } from './game/router';
import { clearSave, loadSave, SAVE_KEY } from './game/save';
import { generateSeed } from './game/seed';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings as SettingsState } from './game/settings';
import {
  MAX_TABLES,
  emptyTablesStore,
  loadTables,
  makeTableRecord,
  newTableId,
  pickTableToOpen,
  removeTable,
  saveTables,
  setActiveTable as setActiveTableInStore,
  upsertTable,
  type TableRecord,
  type TablesStore,
} from './game/tables';
import type { Route, StartMatchArgs } from './game/types';
import { STORAGE_ERROR_EVENT, type PlatformBridge } from './platform/bridge';
import { detectHardware } from './platform/hardware';
import type { AdaptiveQualityState } from './platform/adaptiveQuality';
import { About } from './ui/About';
import { useControllerView, useHashRoute } from './ui/hooks';
import { Icon } from './ui/Icon';
import { Leaderboard } from './ui/Leaderboard';
import { Lobby } from './ui/Lobby';
import { Profiles } from './ui/Profiles';
import { Rules } from './ui/Rules';
import { Settings } from './ui/Settings';
import { Table } from './ui/Table';
import { initGameWasm } from './wasm/game';

type WasmState = 'loading' | 'ready' | 'error';

/** Blender beauty render served from app/public/3d (falls back to SVG art on error). */
const HERO_IMAGE = './3d/preview_table.webp';

const KNOWN_ROUTES: readonly string[] = [
  'lobby',
  'table',
  'leaderboard',
  'profiles',
  'settings',
  'rules',
  'about',
];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Branded full-screen state for boot / fatal wasm errors / table setup. */
export function BootScreen({
  title,
  message,
  tone = 'loading',
  primaryLabel,
  onPrimary,
  secondaryHref,
  secondaryLabel,
}: {
  title: string;
  message: string;
  tone?: 'loading' | 'error';
  primaryLabel?: string;
  onPrimary?: () => void;
  secondaryHref?: string;
  secondaryLabel?: string;
}) {
  return (
    <div className="boot-screen" data-testid="boot-screen">
      <div className={`boot-card card${tone === 'error' ? ' boot-card--error' : ''}`} role={tone === 'error' ? 'alert' : 'status'}>
        <span className="brand-mark boot-mark" aria-hidden="true">
          <Icon name="brand" size={26} />
        </span>
        <h1 className="boot-title">{title}</h1>
        <p className="boot-message">{message}</p>
        {tone === 'loading' && (
          <span className="boot-bar" aria-hidden="true">
            <span />
          </span>
        )}
        {(primaryLabel !== undefined || secondaryHref !== undefined) && (
          <div className="boot-actions">
            {primaryLabel !== undefined && onPrimary !== undefined && (
              <button type="button" className="btn btn--primary" onClick={onPrimary}>
                <Icon name="refresh" size={16} />
                {primaryLabel}
              </button>
            )}
            {secondaryHref !== undefined && secondaryLabel !== undefined && (
              <a className="btn btn--secondary" href={secondaryHref}>
                {secondaryLabel}
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * App shell: hash routing (Lobby / Table / Profiles / Settings), wasm boot,
 * local profiles + named opponents, multi-table session + autosave, hardware
 * display, and the documented `?seed=`/`?fixture=` QA seams.
 *
 * The platform bridge is created before mount (main.tsx) so every store's
 * initial synchronous read sees the already-loaded SQLite snapshot on Tauri
 * or localStorage on the web.
 */
export default function App({ bridge }: { bridge: PlatformBridge }) {
  const route: Route = useHashRoute();
  const query: AppQuery = useMemo(
    () => parseQuery(typeof window === 'undefined' ? '' : window.location.search),
    [],
  );

  const [settings, setSettings] = useState<SettingsState>(() => loadSettings(bridge.storage));
  // One shared probe per page load; the scene uses the same cached profile.
  const [hardware] = useState(() => detectHardware());
  const [adaptiveQuality, setAdaptiveQuality] = useState<AdaptiveQualityState | null>(null);
  const [profiles, setProfiles] = useState<ProfilesStore>(() => loadProfiles(bridge.storage).store);
  const profilesRef = useRef(profiles);
  const [tables, setTables] = useState<TablesStore>(() => loadTables(bridge.storage).store);
  const tablesRef = useRef(tables);
  const [results, setResults] = useState<ResultsStore>(() => loadResults(bridge.storage).store);
  const resultsRef = useRef(results);

  const [controller, setController] = useState<TableController | null>(null);
  const controllerRef = useRef<TableController | null>(null);
  const view = useControllerView(controller);
  const viewRef = useRef<TableView | null>(view);
  const settingsRef = useRef(settings);
  const [liveTableId, setLiveTableId] = useState<string | null>(null);
  const liveTableIdRef = useRef<string | null>(null);

  const [wasmState, setWasmState] = useState<WasmState>('loading');
  const [wasmError, setWasmError] = useState<string | null>(null);
  const [bootChecked, setBootChecked] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [storeNotice, setStoreNotice] = useState<string | null>(null);
  const [tableNotice, setTableNotice] = useState<string | null>(null);
  const autoStartGuard = useRef(false);

  // A failed native SQLite write must be visible, not a silently lost change.
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handleStorageError = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : 'unknown error';
      setStoreNotice(
        `Saving to the local database failed: ${String(detail)}. Recent changes may not persist.`,
      );
    };
    window.addEventListener(STORAGE_ERROR_EVENT, handleStorageError);
    return () => window.removeEventListener(STORAGE_ERROR_EVENT, handleStorageError);
  }, []);

  // Latest-value refs for callbacks that run outside the render that produced them.
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    profilesRef.current = profiles;
  }, [profiles]);
  useEffect(() => {
    tablesRef.current = tables;
  }, [tables]);
  useEffect(() => {
    resultsRef.current = results;
  }, [results]);

  // ------------------------------------------------------------ store writers
  const applyProfiles = useCallback(
    (next: ProfilesStore) => {
      profilesRef.current = next;
      setProfiles(next);
      saveProfiles(bridge.storage, next);
    },
    [bridge.storage],
  );

  const applyTables = useCallback(
    (next: TablesStore) => {
      tablesRef.current = next;
      setTables(next);
      saveTables(bridge.storage, next);
    },
    [bridge.storage],
  );

  const applyResults = useCallback(
    (next: ResultsStore) => {
      resultsRef.current = next;
      setResults(next);
      saveResults(bridge.storage, next);
    },
    [bridge.storage],
  );

  // ---------------------------------------------------------------- wasm boot
  useEffect(() => {
    let cancelled = false;
    initGameWasm()
      .then(() => {
        if (cancelled) {
          return;
        }
        const notices: string[] = [];

        // Profiles: the initial state was read synchronously; re-read here so a
        // corrupt/partly unreadable payload is repaired, persisted and noticed.
        const profilesResult = loadProfiles(bridge.storage);
        if (profilesResult.corrupt) {
          applyProfiles(profilesResult.store);
          notices.push('Local profiles could not be read and were reset to the defaults.');
        }

        // Tables store + one-time migration from the legacy single save.
        const tablesResult = loadTables(bridge.storage);
        let nextTables = tablesResult.store;
        if (tablesResult.corrupt) {
          nextTables = emptyTablesStore();
          notices.push('Saved tables could not be read and were discarded.');
        } else if (tablesResult.repaired) {
          notices.push('Some saved tables could not be read and were removed; the rest are listed below.');
        }

        let legacyPresent: boolean;
        try {
          legacyPresent = bridge.storage.get(SAVE_KEY) !== null;
        } catch {
          legacyPresent = false;
        }
        if (!tablesResult.exists && legacyPresent) {
          const legacy = loadSave(bridge.storage);
          if (legacy.save !== null) {
            try {
              const restored = TableController.restore(legacy.save);
              const legacyView = restored.getView();
              const now = Date.now();
              const id = newTableId();
              const record = makeTableRecord({
                id,
                view: legacyView,
                save: restored.toSave(settingsRef.current),
                now,
              });
              restored.dispose();
              nextTables = setActiveTableInStore(upsertTable(nextTables, record), id);
            } catch {
              notices.push('A saved match was found but could not be restored, so it was discarded.');
            }
          } else if (legacy.corrupt) {
            notices.push('A saved match was found but its data was unreadable, so it was discarded.');
          }
          clearSave(bridge.storage);
        } else if (legacyPresent) {
          // The tables store supersedes the legacy single save; it is readable
          // only for migration, so drop the stale key.
          clearSave(bridge.storage);
        }

        // Best-effort identity attribution for legacy/imported tables that
        // were saved before ids existed (match captured names to current
        // profiles/opponents); attributed ids are persisted into the record
        // and its save extras.
        nextTables = attributeTables(nextTables, profilesResult.store);

        // Results ledger: keep every valid record; a wholly unreadable store
        // is empty and gets a discard notice, partial repairs keep the rest.
        const resultsResult = loadResults(bridge.storage);
        if (resultsResult.corrupt) {
          notices.push(
            resultsResult.store.results.length === 0
              ? 'Saved leaderboard results could not be read and were discarded.'
              : 'Some saved leaderboard results could not be read and were removed; the rest are kept.',
          );
        }
        applyResults(resultsResult.store);

        // Persist the sanitized/empty/migrated store so the next boot is clean.
        applyTables(nextTables);
        if (notices.length > 0) {
          setStoreNotice(notices.join(' '));
        }
        setWasmState('ready');
        setBootChecked(true);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        setWasmError(errorText(error));
        setWasmState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [applyProfiles, applyResults, applyTables, bridge.storage]);

  // Persist settings on every change (and on first load, harmlessly).
  useEffect(() => {
    saveSettings(bridge.storage, settings);
  }, [bridge.storage, settings]);

  // Keep the hash canonical (`#/lobby`, `#/table`, `#/profiles`, `#/settings`)
  // without destroying the query string or adding history entries.
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const hash = window.location.hash;
    const parsed = hash.replace(/^#\/?/, '').split('?')[0]?.split('/')[0]?.toLowerCase() ?? '';
    if (hash === '' || hash === '#' || hash === '#/' || !KNOWN_ROUTES.includes(parsed)) {
      replaceHash('lobby');
    } else if (parsed !== route) {
      replaceHash(route);
    }
  }, [route]);

  // Detach the live controller when the app unmounts.
  useEffect(
    () => () => {
      if (controllerRef.current !== null) {
        controllerRef.current.dispose();
        controllerRef.current = null;
      }
    },
    [],
  );

  // ----------------------------------------------------------- session helpers
  /** Persist the current live table's latest state before replacing it. */
  const flushLive = useCallback(() => {
    const current = controllerRef.current;
    const id = liveTableIdRef.current;
    const currentView = viewRef.current;
    if (current === null || id === null || currentView === null) {
      return;
    }
    const existing = tablesRef.current.tables.find((table) => table.id === id);
    const now = Date.now();
    const record: TableRecord = makeTableRecord({
      id,
      view: currentView,
      save: current.toSave(settingsRef.current),
      existing,
      now,
    });
    applyTables(upsertTable(tablesRef.current, record));
  }, [applyTables]);

  /**
   * Reconcile the live table's current game with the results ledger right now
   * (used before the controller is replaced/disposed, and by the view effect).
   * Upserts at gameover (non-fixture), removes the record for the live gameKey
   * when the ending is undone/left, and never touches other games/tables.
   */
  const syncLiveResult = useCallback(() => {
    const current = controllerRef.current;
    const id = liveTableIdRef.current;
    const currentView = viewRef.current;
    if (current === null || id === null || currentView === null) {
      return;
    }
    try {
      const outcome = reconcileResult(resultsRef.current, id, currentView);
      if (outcome.changed) {
        applyResults(outcome.store);
      }
    } catch {
      // Result reconciliation is best-effort; it must never break play.
    }
  }, [applyResults]);

  const startNewMatch = useCallback(
    (args: StartMatchArgs, options?: { auto?: boolean }): boolean => {
      const fromTableRoute = options?.auto === true || route === 'table';
      if (wasmState !== 'ready') {
        const message = 'The table is still warming up. Try Start match again in a moment.';
        setTableNotice(message);
        if (fromTableRoute) {
          setBootError(message);
        }
        return false;
      }
      if (tablesRef.current.tables.length >= MAX_TABLES) {
        const message = `Table limit reached (${MAX_TABLES}). Terminate a table to start a new match.`;
        setTableNotice(message);
        if (fromTableRoute) {
          setBootError(message);
        }
        return false;
      }
      try {
        // The previous live table is flushed (and stays in Local tables), then
        // disposed when the new controller attaches. Its result (if the game
        // was over) is recorded first.
        syncLiveResult();
        flushLive();
        const seed = query.seed ?? generateSeed();
        const next = TableController.create({
          target: args.target,
          mode: args.mode,
          seed,
          crawford: args.crawford,
          jacoby: args.jacoby,
          botLevel: args.botLevel,
          fixture: query.fixture,
          whiteName: args.whiteName,
          blackName: args.blackName,
          // Captured identities flow Lobby/auto-start -> App -> controller ->
          // TableView/save/TableRecord so finished games are attributed to
          // profiles/opponents instead of Guest.
          whiteProfileId: args.whiteProfileId,
          blackProfileId: args.blackProfileId,
          blackBotId: args.blackBotId,
        });
        const now = Date.now();
        const id = newTableId();
        const nextView = next.getView();
        const record = makeTableRecord({
          id,
          view: nextView,
          save: next.toSave(settingsRef.current),
          now,
        });
        applyTables(setActiveTableInStore(upsertTable(tablesRef.current, record), id));
        const previous = controllerRef.current;
        controllerRef.current = next;
        setController(next);
        liveTableIdRef.current = id;
        setLiveTableId(id);
        if (previous !== null) {
          previous.dispose();
        }
        setTableNotice(null);
        setStoreNotice(null);
        setBootError(null);
        if (route !== 'table') {
          window.location.hash = routeHref('table');
        }
        return true;
      } catch (error) {
        const message = `The match could not be started: ${errorText(error)}`;
        setTableNotice(message);
        if (fromTableRoute) {
          setBootError(message);
        }
        return false;
      }
    },
    [applyTables, flushLive, query.fixture, query.seed, route, syncLiveResult, wasmState],
  );

  const openTable = useCallback(
    (id: string): boolean => {
      if (liveTableIdRef.current === id && controllerRef.current !== null) {
        setTableNotice(null);
        if (route !== 'table') {
          window.location.hash = routeHref('table');
        }
        return true;
      }
      const record = tablesRef.current.tables.find((table) => table.id === id);
      if (record === undefined) {
        setTableNotice('That table is no longer available.');
        return false;
      }
      if (wasmState !== 'ready') {
        setTableNotice('The table is still warming up. Try again in a moment.');
        return false;
      }
      syncLiveResult();
      flushLive();
      let restored: TableController;
      try {
        restored = TableController.restore(record.save);
      } catch {
        // Drop only this table; keep the others and the current live session.
        const pruned = removeTable(tablesRef.current, id);
        const liveId = liveTableIdRef.current;
        applyTables(liveId !== null ? setActiveTableInStore(pruned, liveId) : pruned);
        setTableNotice('That table could not be restored and was removed. Other tables are untouched.');
        return false;
      }
      const previous = controllerRef.current;
      controllerRef.current = restored;
      setController(restored);
      liveTableIdRef.current = id;
      setLiveTableId(id);
      if (previous !== null) {
        previous.dispose();
      }
      applyTables(setActiveTableInStore(tablesRef.current, id));
      setTableNotice(null);
      setStoreNotice(null);
      setBootError(null);
      if (route !== 'table') {
        window.location.hash = routeHref('table');
      }
      return true;
    },
    [applyTables, flushLive, route, syncLiveResult, wasmState],
  );

  const terminateTable = useCallback(
    (id: string): void => {
      const wasLive = liveTableIdRef.current === id;
      if (wasLive) {
        // Ensure a finished game is in the ledger before the controller goes
        // away; results deliberately survive termination.
        syncLiveResult();
        const current = controllerRef.current;
        controllerRef.current = null;
        liveTableIdRef.current = null;
        setController(null);
        setLiveTableId(null);
        if (current !== null) {
          current.dispose();
        }
      }
      applyTables(removeTable(tablesRef.current, id));
      setTableNotice(
        wasLive
          ? 'Table terminated. The live table was closed; other tables are untouched.'
          : 'Table terminated. Other tables are untouched.',
      );
    },
    [applyResults, applyTables, syncLiveResult],
  );

  const lobbySetOpponent = useCallback(
    (id: string) => {
      const result = setActiveOpponent(profilesRef.current, id);
      if (result.ok) {
        applyProfiles(result.store);
      }
    },
    [applyProfiles],
  );

  const dismissTableNotice = useCallback(() => setTableNotice(null), []);

  // Autosave the live table after every action (and whenever settings change).
  useEffect(() => {
    if (controller === null || view === null || liveTableId === null) {
      return;
    }
    try {
      const existing = tablesRef.current.tables.find((table) => table.id === liveTableId);
      const now = Date.now();
      const record = makeTableRecord({
        id: liveTableId,
        view,
        save: controller.toSave(settings),
        existing,
        now,
      });
      applyTables(upsertTable(tablesRef.current, record));
    } catch {
      // Autosave is best-effort; the in-memory match keeps working.
    }
  }, [applyTables, controller, liveTableId, settings, view]);

  // Result ledger reconciliation on every live view change. This is separate
  // from table autosave: a finished game is recorded even if the user then
  // returns to the Lobby and terminates the table; undoing the ending removes
  // the record again; redoing it re-adds the same canonical id.
  useEffect(() => {
    if (controller === null || view === null || liveTableId === null) {
      return;
    }
    try {
      const outcome = reconcileResult(resultsRef.current, liveTableId, view);
      if (outcome.changed) {
        applyResults(outcome.store);
      }
    } catch {
      // Result reconciliation is best-effort; it must never break play.
    }
  }, [applyResults, controller, liveTableId, view]);

  // `#/table` with no live session:
  //   ?seed= -> always a fresh deterministic table (as before)
  //   otherwise -> open the persisted active table / most recent table
  //   (removing any table that fails to restore), else start a fresh default.
  useEffect(() => {
    if (route !== 'table' || wasmState !== 'ready' || !bootChecked || controllerRef.current !== null) {
      autoStartGuard.current = false;
      return;
    }
    if (autoStartGuard.current) {
      return;
    }
    autoStartGuard.current = true;

    if (query.seed === null && tablesRef.current.tables.length > 0) {
      let candidate = pickTableToOpen(tablesRef.current);
      while (candidate !== null) {
        try {
          const restored = TableController.restore(candidate.save);
          controllerRef.current = restored;
          setController(restored);
          liveTableIdRef.current = candidate.id;
          setLiveTableId(candidate.id);
          applyTables(setActiveTableInStore(tablesRef.current, candidate.id));
          setTableNotice(null);
          return;
        } catch {
          const next = removeTable(tablesRef.current, candidate.id);
          applyTables(next);
          setTableNotice('A saved table could not be restored and was removed. Other tables are untouched.');
          candidate = pickTableToOpen(next);
        }
      }
    }

    const mode = modeFromQuery(query);
    const setup = defaultSetupForMode(profilesRef.current, mode);
    startNewMatch(
      {
        target: targetFromQuery(query),
        mode,
        whiteName: setup.whiteName,
        blackName: setup.blackName,
        whiteProfileId: setup.whiteProfileId,
        blackProfileId: setup.blackProfileId,
        blackBotId: setup.blackBotId,
      },
      { auto: true },
    );
  }, [applyTables, bootChecked, controller, query, route, startNewMatch, wasmState]);

  const updateSettings = useCallback((patch: Partial<SettingsState>) => {
    setSettings((previous) => ({ ...previous, ...patch }));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings({ ...DEFAULT_SETTINGS });
  }, []);

  const navigate = useCallback((next: Route) => {
    if (window.location.hash !== routeHref(next)) {
      window.location.hash = routeHref(next);
    }
  }, []);

  const reloadToSettings = useCallback(() => {
    if (window.location.hash !== routeHref('settings')) {
      window.location.hash = routeHref('settings');
    }
    window.location.reload();
  }, []);

  const activeProfileName = activeProfile(profiles).name;

  let screen: ReactNode;
  if (route === 'lobby') {
    screen = (
      <Lobby
        query={query}
        profiles={profiles}
        tables={tables}
        liveTableId={liveTableId}
        notice={storeNotice}
        tableNotice={tableNotice}
        onDismissTableNotice={dismissTableNotice}
        onStart={startNewMatch}
        onOpenTable={openTable}
        onTerminateTable={terminateTable}
        onSetActiveOpponent={lobbySetOpponent}
        heroImage={HERO_IMAGE}
        hardware={hardware}
      />
    );
  } else if (route === 'leaderboard') {
    screen = <Leaderboard results={results} profiles={profiles} activeProfileName={activeProfileName} />;
  } else if (route === 'profiles') {
    screen = <Profiles profiles={profiles} onChange={applyProfiles} notice={storeNotice} />;
  } else if (route === 'settings') {
    screen = (
      <Settings
        settings={settings}
        onChange={updateSettings}
        onReset={resetSettings}
        heroImage={HERO_IMAGE}
        activeProfileName={activeProfileName}
        hardware={hardware}
        adaptiveQuality={adaptiveQuality}
        profiles={profiles}
        tables={tables}
        results={results}
        storage={bridge.storage}
        onReload={reloadToSettings}
      />
    );
  } else if (route === 'rules') {
    screen = <Rules activeProfileName={activeProfileName} />;
  } else if (route === 'about') {
    screen = <About activeProfileName={activeProfileName} />;
  } else if (wasmState === 'error') {
    screen = (
      <BootScreen
        tone="error"
        title="The table couldn't load"
        message={`The game engine (bg-wasm) failed to start: ${wasmError ?? 'unknown error'}. Build it with “just wasm”, then reload.`}
        primaryLabel="Reload"
        onPrimary={() => window.location.reload()}
        secondaryHref="#/lobby"
        secondaryLabel="Back to lobby"
      />
    );
  } else if (controller !== null && view !== null) {
    screen = (
      <Table
        controller={controller}
        view={view}
        settings={settings}
        onSettingsChange={updateSettings}
        onNavigate={navigate}
        onAdaptiveQuality={setAdaptiveQuality}
      />
    );
  } else if (bootError !== null) {
    screen = (
      <BootScreen
        tone="error"
        title="The match couldn't start"
        message={bootError}
        primaryLabel="Back to lobby"
        onPrimary={() => {
          setBootError(null);
          window.location.hash = routeHref('lobby');
        }}
        secondaryHref="#/lobby"
        secondaryLabel="Open Local tables"
      />
    );
  } else {
    const startingFixture = query.fixture !== null && query.seed !== null;
    screen = (
      <BootScreen
        title="Lighting the table…"
        message={
          startingFixture
            ? 'Setting up the deterministic QA table. This only takes a moment.'
            : 'Setting up the opening roll. This only takes a moment.'
        }
      />
    );
  }

  return (
    <div className="app-shell" data-testid="app-shell">
      <div className="app-backdrop" aria-hidden="true" />
      <div className="app-content">{screen}</div>
    </div>
  );
}
