import { useEffect, useMemo, useState } from 'react';
import { createWebBridge } from './platform/bridge';
import { checkPrngParity, type ParityResult } from './wasm/parity';
import { SmokeCube } from './three/SmokeCube';

export default function App() {
  const [parity, setParity] = useState<ParityResult | null>(null);
  const [parityError, setParityError] = useState<string | null>(null);
  const bridge = useMemo(() => createWebBridge(), []);

  useEffect(() => {
    checkPrngParity()
      .then(setParity)
      .catch((err: unknown) =>
        setParityError(err instanceof Error ? err.message : String(err)),
      );
  }, []);

  return (
    <main
      style={{
        fontFamily: 'system-ui, sans-serif',
        maxWidth: 640,
        margin: '2rem auto',
        padding: '0 1rem',
      }}
    >
      <h1>Backgammon — scaffold</h1>

      <section>
        <h2>PRNG parity (single execution path)</h2>
        {parityError !== null && <p role="alert">Parity check failed: {parityError}</p>}
        {parity !== null && (
          <p>
            {parity.mode === 'tauri'
              ? parity.match
                ? 'Native and wasm PRNG streams match.'
                : 'MISMATCH between native and wasm PRNG streams.'
              : 'Web-only: wasm PRNG stream computed (native IPC unavailable).'}
          </p>
        )}
        {parity === null && parityError === null && <p>Checking…</p>}
      </section>

      <section>
        <h2>Platform bridge</h2>
        <ul>
          <li>storage: {bridge.storage.available ? 'available' : 'unavailable'}</li>
          <li>haptics: {bridge.haptics.supported ? 'supported' : 'unsupported'}</li>
          <li>share: {bridge.share.supported ? 'supported' : 'unsupported'}</li>
          <li>deep links: {bridge.deepLinks.supported ? 'supported' : 'unsupported'}</li>
          <li>notifications: {bridge.notifications.supported ? 'supported' : 'unsupported'}</li>
        </ul>
      </section>

      <section>
        <h2>WebGL smoke cube (R3F)</h2>
        <SmokeCube />
      </section>
    </main>
  );
}
