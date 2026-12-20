import { useEffect, useState } from 'react';
import type { ReplayFrame } from '../../game/types';
import { Icon } from '../Icon';
import { BoardStage } from './BoardStage';

interface ReplayOverlayProps {
  frames: readonly ReplayFrame[];
  onClose: () => void;
  shadows: boolean;
  toneMapping: boolean;
  reduceMotion: boolean;
}

function noop(): void {}

/**
 * Finished-game replay from the engine's operation log. Step 0 is the starting
 * position; each later frame is one logged operation. Read-only.
 */
export function ReplayOverlay({
  frames,
  onClose,
  shadows,
  toneMapping,
  reduceMotion,
}: ReplayOverlayProps): React.JSX.Element | null {
  const last = Math.max(0, frames.length - 1);
  const [step, setStep] = useState(0);
  const frame = frames[step] ?? frames[0];

  useEffect(() => {
    setStep(0);
  }, [frames]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setStep((current) => Math.max(0, current - 1));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setStep((current) => Math.min(last, current + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [last, onClose]);

  if (frame === undefined) return null;

  return (
    <div
      className="modal-backdrop replay-backdrop"
      role="presentation"
      data-testid="replay-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="card replay-dialog"
        data-testid="replay-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="replay-title"
      >
        <header className="replay-head">
          <div>
            <p className="tutorial-eyebrow mono">Operation-log replay</p>
            <h2 className="replay-title" id="replay-title">
              Game replay
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            data-testid="replay-close"
            aria-label="Close replay"
            title="Close replay"
            onClick={onClose}
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="replay-stage" data-testid="replay-stage">
          <BoardStage
            position={frame.position}
            legalMoves={[]}
            selectedFrom={null}
            onSelect={noop}
            onMove={noop}
            dice={frame.dice}
            diceNonce={step}
            cubeValue={frame.position.cube.value}
            cameraPreset="iso"
            interactive={false}
            shadows={shadows}
            toneMapping={toneMapping}
            highlights={false}
            reduceMotion={reduceMotion}
          />
        </div>

        <p className="replay-label" data-testid="replay-label" aria-live="polite">
          <span className="mono">
            Step {step + 1} of {frames.length}
          </span>{' '}
          · {frame.label}
        </p>

        <div className="replay-controls">
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            data-testid="replay-prev"
            disabled={step === 0}
            onClick={() => setStep((current) => Math.max(0, current - 1))}
          >
            Previous
          </button>
          <input
            className="replay-range"
            type="range"
            min={0}
            max={last}
            step={1}
            value={step}
            aria-label="Replay step"
            aria-valuetext={`Step ${step + 1} of ${frames.length}: ${frame.label}`}
            data-testid="replay-range"
            onChange={(event) => setStep(Number(event.currentTarget.value))}
          />
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            data-testid="replay-next"
            disabled={step >= last}
            onClick={() => setStep((current) => Math.min(last, current + 1))}
          >
            Next
            <Icon name="arrowRight" size={16} />
          </button>
        </div>
      </section>
    </div>
  );
}
