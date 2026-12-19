import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TableController, type TableView } from './game/controller';
import { parseQuery, replaceHash, routeHref, targetFromQuery, modeFromQuery, type AppQuery } from './game/router';
import { loadSave, writeSave, clearSave, type SaveFile } from './game/save';
import { generateSeed } from './game/seed';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings as SettingsState } from './game/settings';
import type { GameMode, Route } from './game/types';
import { createWebBridge } from './platform/bridge';
import { useControllerView, useHashRoute } from './ui/hooks';
import { Icon } from './ui/Icon';
import { Lobby } from './ui/Lobby';
import { Settings } from './ui/Settings';
import { Table } from './ui/Table';
import type { ResumeSummary } from './ui/types';
import { initGameWasm } from './wasm/game';

type WasmState = 'loading' | 'ready' | 'error';

/** Blender beauty render served from app/public/3d (falls back to SVG art on error). */
const HERO_IMAGE = './3d/preview_table.webp';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function relativeSavedLabel(savedAt: number, now: number = Date.now()): string {
  if (!Number.isFinite(savedAt) || savedAt <= 0) {
    return '';
  }
  const diff = Math.max(0, now - savedAt);
  if (diff < 45_000) {
    return 'just now';
  }
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} h ago`;
  }
  return `${Math.floor(hours / 24)} d ago`;
}

function summarize(view: TableView, savedAt: number, active: boolean): ResumeSummary {
  return {
    target: view.target,
    score: [view.match.score[0], view.match.score[1]],
    mode: view.mode,
    phase: view.phase.kind,
    toMove: view.position.to_move,
    gameNumber: view.gameNumber,
    savedAt,
    matchOver: view.matchOver,
    winner: view.matchWinner,
    active,
    savedLabel: active ? '' : relativeSavedLabel(savedAt),
  };
}

/** Branded full-screen state for boot / fatal wasm errors / table setup. */
function BootScreen({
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
 * App shell: hash routing (Lobby / Table / Settings), wasm boot, persisted
 * settings, autosave/resume and the (optional) deterministic `?seed=` table.
 */
export default function App() {
  const bridge = useMemo(() => createWebBridge(), []);
  const route: Route = useHashRoute();
  const query: AppQuery = useMemo(
    () => parseQuery(typeof window === 'undefined' ? '' : window.location.search),
    [],
  );

  const [settings, setSettings] = useState<SettingsState>(() => loadSettings(bridge.storage));
  const [controller, setController] = useState<TableController | null>(null);
  const controllerRef = useRef<TableController | null>(null);
  const view = useControllerView(controller);

  const [wasmState, setWasmState] = useState<WasmState>('loading');
  const [wasmError, setWasmError] = useState<string | null>(null);
  const [bootChecked, setBootChecked] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const [resumeInfo, setResumeInfo] = useState<{ save: SaveFile; summary: ResumeSummary } | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const autoStartGuard = useRef(false);

  // ---------------------------------------------------------------- wasm boot
  useEffect(() => {
    let cancelled = false;
    initGameWasm()
      .then(() => {
        if (cancelled) {
          return;
        }
        const { save, corrupt } = loadSave(bridge.storage);
        if (save !== null) {
          try {
            const restored = TableController.restore(save);
            const summary = summarize(restored.getView(), save.savedAt, false);
            restored.dispose();
            setResumeInfo({ save, summary });
          } catch {
            clearSave(bridge.storage);
            setResumeInfo(null);
            setSaveNotice(
              'A saved match was found but could not be restored, so it was discarded. Start a new match below.',
            );
          }
        } else if (corrupt) {
          clearSave(bridge.storage);
          setSaveNotice(
            'A saved match was found but its data was unreadable, so it was discarded. Start a new match below.',
          );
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
  }, [bridge.storage]);

  // Persist settings on every change (and on first load, harmlessly).
  useEffect(() => {
    saveSettings(bridge.storage, settings);
  }, [bridge.storage, settings]);

  // Keep the hash canonical (`#/lobby`, `#/table`, `#/settings`) without
  // destroying the query string or adding history entries.
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const hash = window.location.hash;
    const parsed = hash.replace(/^#\/?/, '').split('?')[0]?.split('/')[0]?.toLowerCase() ?? '';
    if (hash === '' || hash === '#' || hash === '#/' || !['lobby', 'table', 'settings'].includes(parsed)) {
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

  const setActiveController = useCallback((next: TableController | null) => {
    const previous = controllerRef.current;
    if (previous !== null && previous !== next) {
      previous.dispose();
    }
    controllerRef.current = next;
    setController(next);
  }, []);

  const startNewMatch = useCallback(
    (target: number, mode: GameMode) => {
      if (wasmState !== 'ready') {
        setSaveNotice('The table is still warming up. Try Start match again in a moment.');
        return;
      }
      try {
        const seed = query.seed ?? generateSeed();
        const next = TableController.create({ target, mode, seed, fixture: query.fixture });
        setActiveController(next);
        setResumeInfo(null);
        setSaveNotice(null);
        setBootError(null);
        if (route !== 'table') {
          window.location.hash = routeHref('table');
        }
      } catch (error) {
        setBootError(errorText(error));
        if (route === 'table') {
          setSaveNotice(`The match could not be started: ${errorText(error)}`);
        }
      }
    },
    [query.fixture, query.seed, route, setActiveController, wasmState],
  );

  const resumeMatch = useCallback(() => {
    if (controllerRef.current !== null) {
      if (route !== 'table') {
        window.location.hash = routeHref('table');
      }
      return;
    }
    if (resumeInfo === null) {
      return;
    }
    try {
      const restored = TableController.restore(resumeInfo.save);
      setActiveController(restored);
      setResumeInfo(null);
      setSaveNotice(null);
      setBootError(null);
      if (route !== 'table') {
        window.location.hash = routeHref('table');
      }
    } catch {
      clearSave(bridge.storage);
      setResumeInfo(null);
      autoStartGuard.current = false;
      setSaveNotice(
        'The saved match could not be restored and was discarded. Start a new match below.',
      );
    }
  }, [bridge.storage, resumeInfo, route, setActiveController]);

  // Autosave after every action (and whenever settings change).
  useEffect(() => {
    if (controller === null || view === null) {
      return;
    }
    try {
      writeSave(bridge.storage, controller.toSave(settings));
    } catch {
      // Autosave is best-effort; the in-memory match keeps working.
    }
  }, [bridge.storage, controller, view, settings]);

  // `#/table` with no live session: with `?seed=` always start the
  // deterministic fresh match; otherwise resume a valid save; else start fresh.
  useEffect(() => {
    if (route !== 'table' || wasmState !== 'ready' || !bootChecked || controllerRef.current !== null) {
      autoStartGuard.current = false;
      return;
    }
    if (autoStartGuard.current) {
      return;
    }
    autoStartGuard.current = true;
    if (query.seed === null && resumeInfo !== null) {
      resumeMatch();
    } else {
      startNewMatch(targetFromQuery(query), modeFromQuery(query));
    }
  }, [route, wasmState, bootChecked, controller, query, resumeInfo, startNewMatch, resumeMatch]);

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

  const resumeSummary: ResumeSummary | null = useMemo(() => {
    if (controller !== null && view !== null) {
      return summarize(view, 0, true);
    }
    return resumeInfo?.summary ?? null;
  }, [controller, resumeInfo, view]);

  let screen: ReactNode;
  if (route === 'lobby') {
    screen = (
      <Lobby
        query={query}
        resume={resumeSummary}
        onStart={startNewMatch}
        onResume={resumeMatch}
        saveNotice={saveNotice}
        heroImage={HERO_IMAGE}
      />
    );
  } else if (route === 'settings') {
    screen = (
      <Settings
        settings={settings}
        onChange={updateSettings}
        onReset={resetSettings}
        heroImage={HERO_IMAGE}
      />
    );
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
      />
    );
  } else if (bootError !== null) {
    screen = (
      <BootScreen
        tone="error"
        title="The match couldn't start"
        message={bootError}
        primaryLabel="Reload"
        onPrimary={() => window.location.reload()}
        secondaryHref="#/lobby"
        secondaryLabel="Back to lobby"
      />
    );
  } else {
    screen = (
      <BootScreen
        title="Lighting the table…"
        message="Setting up the opening roll. This only takes a moment."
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
