import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Self-hosted variable fonts (bundled from @fontsource-variable; no runtime CDN).
import '@fontsource-variable/red-hat-display';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/source-code-pro';
import './styles/global.css';
import App, { BootScreen } from './App';
import { migrateLegacyStorage } from './game/storageMigration';
import { createPlatformBridge } from './platform';

const root = document.getElementById('root');
if (!root) {
  throw new Error('root element missing');
}
const container = root;

/**
 * Pick the storage backend before any store reads state: SQLite inside the
 * Tauri shell, localStorage in the web app. The bridge is loaded once, above
 * React, so the synchronous store initializers see the full snapshot.
 */
async function bootstrap(): Promise<void> {
  try {
    const bridge = await createPlatformBridge();
    migrateLegacyStorage(bridge.storage);
    createRoot(container).render(
      <StrictMode>
        <App bridge={bridge} />
      </StrictMode>,
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    createRoot(container).render(
      <StrictMode>
        <BootScreen
          tone="error"
          title="Local data couldn't be opened"
          message={`Tabula could not open its local storage: ${detail}`}
          primaryLabel="Reload"
          onPrimary={() => window.location.reload()}
        />
      </StrictMode>,
    );
  }
}

void bootstrap();
