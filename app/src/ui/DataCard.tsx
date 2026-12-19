import { useRef, useState, type ChangeEvent } from 'react';
import {
  applyBackup,
  backupFileName,
  buildBackup,
  clearAllLocalData,
  parseBackup,
  serializeBackup,
  type BackupPayload,
} from '../game/backup';
import type { ProfilesStore } from '../game/profiles';
import type { ResultsStore } from '../game/results';
import type { Settings as SettingsState } from '../game/settings';
import type { TablesStore } from '../game/tables';
import type { StorageAdapter } from '../platform/bridge';
import { APP_VERSION } from './appInfo';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';

interface DataCardProps {
  profiles: ProfilesStore;
  tables: TablesStore;
  results: ResultsStore;
  settings: SettingsState;
  storage: StorageAdapter;
  /** Reload the app at #/settings so all in-memory state resets. */
  onReload: () => void;
}

interface PendingImport {
  fileName: string;
  payload: BackupPayload;
  warnings: string[];
  appName: string;
  appVersion: string;
  exportedAt: string;
  counts: { players: number; opponents: number; tables: number; results: number };
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function formatExportLabel(iso: string): string {
  if (iso === '') {
    return '';
  }
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) {
    return '';
  }
  try {
    return date.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

/**
 * Settings → "Your data": export a portable JSON backup, import (replace all
 * local data + settings, with confirmation), or clear everything. Export/import
 * use the Lead-owned game/backup.ts helpers; import/clear reload the app at
 * #/settings so the live controller can never autosave over restored data.
 */
export function DataCard({ profiles, tables, results, settings, storage, onReload }: DataCardProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [showClear, setShowClear] = useState(false);

  const counts = {
    players: profiles.profiles.length,
    opponents: profiles.opponents.length,
    tables: tables.tables.length,
    results: results.results.length,
  };
  const summaryText = `${plural(counts.players, 'player', 'players')} · ${plural(counts.opponents, 'opponent', 'opponents')} · ${plural(counts.tables, 'saved table', 'saved tables')} · ${plural(counts.results, 'result', 'results')}`;

  const handleExport = () => {
    setImportError(null);
    try {
      const backup = buildBackup({ profiles, tables, results, settings, appVersion: APP_VERSION });
      const text = serializeBackup(backup);
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = backupFileName(new Date());
      link.rel = 'noopener';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setStatus(`Backup downloaded (${summaryText}).`);
    } catch {
      setStatus(null);
      setImportError('The backup could not be created in this browser. No data was changed.');
    }
  };

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Allow choosing the same file again later.
    event.target.value = '';
    if (file === undefined) {
      return;
    }
    setStatus(null);
    void file
      .text()
      .then((text) => {
        const parsed = parseBackup(text);
        if (!parsed.ok) {
          setPendingImport(null);
          setImportError(parsed.error);
          return;
        }
        setImportError(null);
        setPendingImport({
          fileName: file.name,
          payload: parsed.payload,
          warnings: parsed.warnings,
          appName: parsed.backup.app.name,
          appVersion: parsed.backup.app.version,
          exportedAt: parsed.backup.exportedAt,
          counts: {
            players: parsed.payload.profiles.profiles.length,
            opponents: parsed.payload.profiles.opponents.length,
            tables: parsed.payload.tables.tables.length,
            results: parsed.payload.results.results.length,
          },
        });
      })
      .catch(() => {
        setPendingImport(null);
        setImportError('That file could not be read. Choose a JSON backup exported from Tavla 3D.');
      });
  };

  const confirmImport = () => {
    if (pendingImport === null) {
      return;
    }
    try {
      applyBackup(storage, pendingImport.payload);
      setPendingImport(null);
      onReload();
    } catch {
      setPendingImport(null);
      setImportError('The backup could not be written to this browser. No data was changed.');
    }
  };

  const confirmClear = () => {
    setShowClear(false);
    clearAllLocalData(storage);
    onReload();
  };

  return (
    <article className="card data-card" data-testid="data-card" aria-labelledby="data-card-title">
      <header className="data-head">
        <div className="data-title-row">
          <span className="data-icon" aria-hidden="true">
            <Icon name="locked" size={18} />
          </span>
          <div>
            <h2 className="card-title" id="data-card-title">
              Your data
            </h2>
            <p className="card-sub">Stored in this browser on this device. Nothing is uploaded.</p>
          </div>
        </div>
      </header>

      <p className="data-summary" data-testid="data-summary" data-players={counts.players} data-opponents={counts.opponents} data-tables={counts.tables} data-results={counts.results}>
        {summaryText}
      </p>

      <p className="data-text">
        <strong>Export backup</strong> downloads a portable JSON file with your players, opponents, saved tables,
        results and settings. <strong>Import backup</strong> replaces all local data and settings. <strong>Clear all</strong>{' '}
        removes everything and returns to the defaults (Elena V., Marcus K., Computer; no tables or results).
      </p>

      <div className="data-actions">
        <button type="button" className="btn btn--secondary btn--sm" data-testid="data-export" onClick={handleExport}>
          <Icon name="arrowRight" size={15} />
          Export backup
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          data-testid="data-import"
          onClick={() => {
            setImportError(null);
            setStatus(null);
            fileRef.current?.click();
          }}
        >
          <Icon name="refresh" size={15} />
          Import backup
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm data-danger"
          data-testid="data-clear"
          onClick={() => {
            setImportError(null);
            setStatus(null);
            setShowClear(true);
          }}
        >
          <Icon name="trash" size={15} />
          Clear all local data
        </button>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        data-testid="data-import-input"
        aria-label="Choose a backup file to import"
        tabIndex={-1}
        onChange={handleFile}
      />

      {status !== null && (
        <p className="data-status" data-testid="data-status" role="status">
          <Icon name="check" size={14} />
          {status}
        </p>
      )}
      {importError !== null && (
        <p className="form-error" data-testid="data-import-error" role="alert" aria-live="assertive">
          {importError}
        </p>
      )}

      <p className="data-footnote">
        Import and clear reload the app to Settings so the live table cannot save over restored data. A backup file is
        plain JSON — keep it somewhere safe; anyone with it can read your local names and results.
      </p>

      {pendingImport !== null && (
        <ConfirmDialog
          title="Replace all local data?"
          icon="refresh"
          tone="danger"
          testId="data-import-confirm-dialog"
          aliasTestId="import-confirm-dialog"
          confirmTestId="data-import-confirm"
          cancelTestId="data-import-cancel"
          confirmLabel="Import & replace"
          cancelLabel="Keep current data"
          onConfirm={confirmImport}
          onCancel={() => setPendingImport(null)}
          body={
            <>
              <p>
                <strong>{pendingImport.fileName}</strong>
              </p>
              <p>
                {pendingImport.appName}
                {pendingImport.appVersion !== '' ? ` v${pendingImport.appVersion}` : ''}
                {pendingImport.exportedAt !== '' ? ` · exported ${formatExportLabel(pendingImport.exportedAt)}` : ''}
                {' · '}
                {plural(pendingImport.counts.players, 'player', 'players')},{' '}
                {plural(pendingImport.counts.opponents, 'opponent', 'opponents')},{' '}
                {plural(pendingImport.counts.tables, 'saved table', 'saved tables')},{' '}
                {plural(pendingImport.counts.results, 'result', 'results')}.
              </p>
              <p className="confirm-hint">
                Importing replaces <strong>all</strong> current local data and settings on this device: players,
                opponents, saved tables, leaderboards and preferences. This cannot be undone. The app reloads after
                importing.
              </p>
              {pendingImport.warnings.length > 0 && (
                <ul className="confirm-warnings">
                  {pendingImport.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
            </>
          }
        />
      )}

      {showClear && (
        <ConfirmDialog
          title="Clear all local data?"
          icon="trash"
          tone="danger"
          testId="data-clear-dialog"
          aliasTestId="clear-data-dialog"
          confirmTestId="data-clear-confirm"
          cancelTestId="data-clear-cancel"
          confirmLabel="Clear everything"
          cancelLabel="Keep my data"
          onConfirm={confirmClear}
          onCancel={() => setShowClear(false)}
          body={
            <>
              <p>
                This permanently removes <strong>all</strong> local players and opponents, saved tables, leaderboard
                results, settings and any legacy saved match from this browser.
              </p>
              <p className="confirm-hint">
                This cannot be undone. Export a backup first if you want to keep anything. The app reloads with the
                defaults: Elena V., Marcus K. and Computer, with no tables or results.
              </p>
            </>
          }
        />
      )}
    </article>
  );
}
