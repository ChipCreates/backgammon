import { useEffect, useRef, useState } from 'react';
import type { Phase } from '../game/types';

/** Pip layout per die face on a 3×3 grid (row-major indices). */
const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

interface DiceFaceProps {
  value: number;
  size?: 'sm' | 'md';
  muted?: boolean;
}

/** A crisp CSS die face, used in the HUD dice readout and game-over cards. */
export function DiceFace({ value, size = 'md', muted = false }: DiceFaceProps) {
  const pips = PIPS[value] ?? [];
  return (
    <span
      className={`die die--${size}${muted ? ' die--muted' : ''}`}
      role="img"
      aria-label={`Die showing ${value}`}
      data-value={value}
    >
      {Array.from({ length: 9 }, (_, index) => (
        <span key={index} className={`die-cell${pips.includes(index) ? ' has-pip' : ''}`}>
          {pips.includes(index) && <span className="die-pip" />}
        </span>
      ))}
    </span>
  );
}

interface DiceReadoutProps {
  dice: [number, number] | null;
  remaining: number[] | null;
  phase: Phase;
  animate: boolean;
  nonce: number;
}

/**
 * The HUD dice cluster: the last rolled pair + how many dice are still
 * unplayed this turn. `data-dice` / `data-remaining` are stable test hooks.
 */
export function DiceReadout({ dice, remaining, phase, animate, nonce }: DiceReadoutProps) {
  const [tumbling, setTumbling] = useState(false);
  const lastNonce = useRef(nonce);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (nonce === lastNonce.current) {
      return;
    }
    lastNonce.current = nonce;
    if (!animate) {
      return;
    }
    setTumbling(true);
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
    }
    timer.current = window.setTimeout(() => setTumbling(false), 480);
    return () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [nonce, animate]);

  useEffect(
    () => () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
      }
    },
    [],
  );

  const moving = phase.kind === 'moving';
  const values = remaining ?? [];
  const left = moving ? values.length : 0;
  const diceAttr = dice === null ? '' : `${dice[0]},${dice[1]}`;
  const remainingAttr = left > 0 ? values.join(',') : '';
  const label =
    dice === null
      ? 'Dice not rolled yet'
      : `Dice ${dice[0]} and ${dice[1]}${left > 0 ? `, ${left} ${left === 1 ? 'die' : 'dice'} left to play` : ''}`;

  return (
    <div
      className={`dice-readout${tumbling ? ' is-tumbling' : ''}`}
      data-testid="dice-readout"
      data-dice={diceAttr}
      data-remaining={remainingAttr}
      role="group"
      aria-label={label}
    >
      <span className="dice-pair" aria-hidden="true">
        {dice === null ? (
          <>
            <DiceFace value={1} size="sm" muted />
            <DiceFace value={1} size="sm" muted />
          </>
        ) : (
          <>
            <DiceFace value={dice[0]} size="sm" />
            <DiceFace value={dice[1]} size="sm" />
          </>
        )}
      </span>
      <span className="dice-meta">
        <span className="dice-values mono">
          {dice === null ? '—' : `${dice[0]} · ${dice[1]}`}
        </span>
        {moving && left > 0 && (
          <span className="dice-remaining">
            {left} to play
          </span>
        )}
      </span>
    </div>
  );
}
