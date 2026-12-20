/**
 * <BoardScene/> — React shell around the imperative Three.js table.
 *
 * Owns: the sized container (fills its parent), the canvas (created by
 * TableScene), the loading/error overlay, a soft vignette and the data-* test
 * hooks. All scene state is pushed into TableScene through `setState`; the
 * scene never unmounts on prop changes.
 *
 * Hooks for E2E (per lead):
 *   data-testid="board-scene", data-board-ready="true" once assets loaded and a
 *   frame rendered, data-board-error on fatal failure, data-board-camera=<preset>,
 *   data-gpu-class/tier/renderer/quality from the hardware probe (reconciled
 *   with the real renderer).
 */

import { useEffect, useRef, useState } from 'react';
import { TableScene } from './TableScene';
import { detectHardware, hardwareQuality, type HardwareProfile } from '../platform/hardware';
import type { AdaptiveQualityState } from '../platform/adaptiveQuality';
import type { BoardSceneProps, BoardSceneState } from './types';

const SCENE_CSS = `
.tv3d-scene {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: #070a08;
  isolation: isolate;
}
.tv3d-scene canvas.tv3d-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  outline: none;
}
.tv3d-vignette {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background:
    radial-gradient(ellipse at 50% 46%, rgba(0, 0, 0, 0) 42%, rgba(2, 4, 3, 0.3) 74%, rgba(2, 4, 3, 0.68) 100%);
}
.tv3d-loading {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 24px;
  text-align: center;
  pointer-events: none;
  background: radial-gradient(ellipse at 50% 46%, rgba(11, 15, 12, 0.72) 0%, rgba(6, 9, 7, 0.94) 100%);
  color: #e0e3de;
  font-family: "Instrument Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  transition: opacity 380ms ease;
}
.tv3d-loading[data-hidden="true"] {
  opacity: 0;
  visibility: hidden;
  transition: opacity 380ms ease, visibility 0s linear 380ms;
}
.tv3d-spinner {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 2px solid rgba(212, 168, 83, 0.22);
  border-top-color: #d4a853;
  animation: tv3d-spin 0.9s linear infinite;
}
@keyframes tv3d-spin {
  to { transform: rotate(360deg); }
}
.tv3d-loading-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: #a9b4aa;
}
.tv3d-error {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px;
  text-align: center;
  pointer-events: none;
  background: radial-gradient(ellipse at 50% 46%, rgba(11, 15, 12, 0.86) 0%, rgba(6, 9, 7, 0.97) 100%);
  color: #e0e3de;
  font-family: "Instrument Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
}
.tv3d-error-title {
  font-family: "Red Hat Display", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.tv3d-error-body {
  max-width: 400px;
  font-size: 13px;
  line-height: 1.55;
  color: #bfc9bf;
}
.tv3d-error-hint {
  font-size: 12px;
  color: #89938a;
}
@media (prefers-reduced-motion: reduce) {
  .tv3d-spinner { animation: none; }
  .tv3d-loading { transition: none; }
}
`;

function buildState(props: BoardSceneProps): BoardSceneState {
  return {
    position: props.position,
    legalMoves: props.legalMoves,
    selectedFrom: props.selectedFrom,
    dice: props.dice,
    diceNonce: props.diceNonce,
    cubeValue: props.cubeValue,
    cameraPreset: props.cameraPreset,
    interactive: props.interactive,
    shadows: props.shadows,
    toneMapping: props.toneMapping,
    highlights: props.highlights,
    reduceMotion: props.reduceMotion,
  };
}

export function BoardScene(props: BoardSceneProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<TableScene | null>(null);
  const callbacksRef = useRef({
    onReady: props.onReady,
    onError: props.onError,
    onSelect: props.onSelect,
    onMove: props.onMove,
    onHardware: props.onHardware,
    onAdaptiveQuality: props.onAdaptiveQuality,
  });
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [adaptiveQuality, setAdaptiveQuality] = useState<AdaptiveQualityState | null>(null);
  // onReady fires once per BoardScene instance (even under StrictMode's
  // double-mount in dev); a real unmount/remount gets a fresh ref.
  const readyNotifiedRef = useRef(false);

  // Callbacks may change every render; never rebuild the scene for them.
  useEffect(() => {
    callbacksRef.current = {
      onReady: props.onReady,
      onError: props.onError,
      onSelect: props.onSelect,
      onMove: props.onMove,
      onHardware: props.onHardware,
      onAdaptiveQuality: props.onAdaptiveQuality,
    };
  });

  const state = buildState(props);
  // The mount effect intentionally runs once; it captures the first-render state.
  const initialStateRef = useRef(state);
  initialStateRef.current = state;

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return undefined;
    setStatus('loading');
    setErrorMessage('');
    // Probe hardware before the scene creates its WebGL context (shared cache
    // with the scene + UI). This also surfaces data-gpu-* if the context fails.
    const probe = detectHardware();
    setHardware(probe);
    let scene: TableScene | null = null;
    try {
      scene = new TableScene(container, {
        state: initialStateRef.current,
        calls: {
          onReady: () => {
            setStatus('ready');
            if (!readyNotifiedRef.current) {
              readyNotifiedRef.current = true;
              callbacksRef.current.onReady?.();
            }
          },
          onError: (message) => {
            setErrorMessage(message);
            setStatus('error');
            callbacksRef.current.onError?.(message);
          },
          onSelect: (from) => callbacksRef.current.onSelect(from),
          onMove: (move) => callbacksRef.current.onMove(move),
          onHardware: (profile) => {
            setHardware(profile);
            callbacksRef.current.onHardware?.(profile);
          },
          onAdaptiveQuality: (quality) => {
            setAdaptiveQuality(quality);
            callbacksRef.current.onAdaptiveQuality?.(quality);
          },
        },
      });
      controllerRef.current = scene;
      // Dev always exposes the scene; a production build exposes it only on
      // the labelled `?fixture=` QA pages so the interaction E2E can exercise
      // real canvas clicks against the production bundle. Ordinary pages never
      // expose it.
      if (import.meta.env.DEV || new URLSearchParams(window.location.search).has('fixture')) {
        (window as unknown as Record<string, unknown>).__tabulaTableScene = scene;
      }
    } catch (error) {
      const message =
        error instanceof Error && error.message.length > 0
          ? error.message
          : 'WebGL is not available in this browser.';
      setErrorMessage(message);
      setStatus('error');
      // The renderer never came up: report the probe result (software /
      // unavailable) so the UI and data-gpu-* remain truthful.
      setHardware(probe);
      callbacksRef.current.onHardware?.(probe);
      callbacksRef.current.onError?.(message);
    }
    return () => {
      if (
        (import.meta.env.DEV || new URLSearchParams(window.location.search).has('fixture')) &&
        (window as unknown as Record<string, unknown>).__tabulaTableScene === scene
      ) {
        delete (window as unknown as Record<string, unknown>).__tabulaTableScene;
      }
      controllerRef.current = null;
      scene?.dispose();
    };
  }, []);

  // Push every state change into the scene (the scene diffs internally).
  useEffect(() => {
    controllerRef.current?.setState({
      position: props.position,
      legalMoves: props.legalMoves,
      selectedFrom: props.selectedFrom,
      dice: props.dice,
      diceNonce: props.diceNonce,
      cubeValue: props.cubeValue,
      cameraPreset: props.cameraPreset,
      interactive: props.interactive,
      shadows: props.shadows,
      toneMapping: props.toneMapping,
      highlights: props.highlights,
      reduceMotion: props.reduceMotion,
    });
  }, [
    props.position,
    props.legalMoves,
    props.selectedFrom,
    props.dice,
    props.diceNonce,
    props.cubeValue,
    props.cameraPreset,
    props.interactive,
    props.shadows,
    props.toneMapping,
    props.highlights,
    props.reduceMotion,
  ]);

  const ready = status === 'ready';
  const failed = status === 'error';

  return (
    <div
      ref={containerRef}
      className={`tv3d-scene${props.className !== undefined && props.className.length > 0 ? ` ${props.className}` : ''}`}
      data-testid="board-scene"
      data-board-status={status}
      data-board-ready={ready ? 'true' : undefined}
      data-board-error={failed ? errorMessage || 'true' : undefined}
      data-board-camera={props.cameraPreset}
      data-gpu-class={hardware?.class}
      data-gpu-tier={hardware?.tier}
      data-gpu-renderer={hardware?.renderer}
      data-gpu-quality={hardware !== null ? hardwareQuality(hardware) : undefined}
      data-adaptive-quality={adaptiveQuality?.mode}
      aria-busy={status === 'loading'}
    >
      <style>{SCENE_CSS}</style>
      <div className="tv3d-vignette" aria-hidden="true" />
      <div
        className="tv3d-loading"
        data-hidden={ready || failed ? 'true' : 'false'}
        role={ready || failed ? undefined : 'status'}
        aria-hidden={ready || failed ? true : undefined}
      >
        <div className="tv3d-spinner" aria-hidden="true" />
        <div className="tv3d-loading-label">Setting the table</div>
      </div>
      {failed && (
        <div className="tv3d-error" role="alert">
          <div className="tv3d-error-title">The 3D table could not start</div>
          <div className="tv3d-error-body">{errorMessage}</div>
          <div className="tv3d-error-hint">Reload the page to try again.</div>
        </div>
      )}
    </div>
  );
}
