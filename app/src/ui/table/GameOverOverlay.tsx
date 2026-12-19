import { useEffect, useRef } from 'react';
import type { TableView } from '../../game/controller';
import { playerDisplayName } from '../../game/notation';
import type { GameMode, Player } from '../../game/types';
import { DiceFace } from '../Dice';
import { Icon } from '../Icon';
import { resultCopyFor } from './tableUi';

interface GameOverOverlayProps {
  view: TableView;
  mode: GameMode;
  onNextGame: () => void;
  onReview: () => void;
  onLobby: () => void;
}

function TallySide({
  player,
  view,
  mode,
  winner,
}: {
  player: Player;
  view: TableView;
  mode: GameMode;
  winner: Player;
}) {
  const name = player === 'white' ? 'Elena' : mode === 'computer' ? 'Computer' : 'Marcus';
  const score = view.match.score[player === 'white' ? 0 : 1];
  return (
    <span className={`tally-side tally-side--${player}${winner === player ? ' is-winner' : ''}`}>
      <span className={`checker-disc checker-disc--${player}`} aria-hidden="true" />
      <span className="tally-name">{name}</span>
      <span className="tally-score mono">{score}</span>
    </span>
  );
}

/**
 * Game-over / match-over overlay. The primary button always carries
 * `data-testid="next-game"` (label "Next game" or, after a finished match,
 * "New match"). "Review board" dismisses the overlay without changing state.
 */
export function GameOverOverlay({ view, mode, onNextGame, onReview, onLobby }: GameOverOverlayProps) {
  const nextRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => nextRef.current?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, []);

  const result = view.result;
  if (result === null) {
    return null;
  }
  const copy = resultCopyFor(view, mode);
  const winner = result.winner;
  const winnerName = playerDisplayName(winner, mode);
  const lastRoll = view.lastRoll;

  return (
    <div className="modal-backdrop" role="presentation">
      <section
        className="game-over card"
        data-testid="game-over"
        role="dialog"
        aria-modal="true"
        aria-labelledby="game-over-title"
        aria-describedby="game-over-detail"
      >
        <span className="game-over-icon" aria-hidden="true">
          <Icon name={view.matchOver ? 'trophy' : 'check'} size={26} />
        </span>
        <p className="eyebrow game-over-eyebrow">{copy.eyebrow}</p>
        <h2 className="game-over-title" id="game-over-title">
          {view.matchOver ? copy.headline : `${winnerName} wins`}
        </h2>
        <p className="game-over-detail" id="game-over-detail">
          {copy.detail}
        </p>

        <div className="game-over-tally" aria-label={`Match score: Elena ${view.match.score[0]}, ${
          mode === 'computer' ? 'Computer' : 'Marcus'
        } ${view.match.score[1]}. Match to ${view.target}.`}>
          <TallySide player="white" view={view} mode={mode} winner={winner} />
          <span className="tally-sep mono" aria-hidden="true">
            —
          </span>
          <TallySide player="black" view={view} mode={mode} winner={winner} />
        </div>

        {lastRoll !== null && (
          <div className="game-over-dice" aria-hidden="true">
            <span className="game-over-dice-label mono">LAST ROLL</span>
            <DiceFace value={lastRoll[0]} size="sm" />
            <DiceFace value={lastRoll[1]} size="sm" />
          </div>
        )}

        <p className="game-over-note">
          {view.matchOver
            ? 'The match is complete. A new match starts fresh at the same length.'
            : 'Scores carry into the next game of this match.'}
        </p>

        <div className="game-over-actions">
          <button
            type="button"
            className="btn btn--primary btn--lg"
            data-testid="next-game"
            ref={nextRef}
            onClick={onNextGame}
          >
            <Icon name={view.matchOver ? 'refresh' : 'arrowRight'} size={18} />
            {view.matchOver ? 'New match' : 'Next game'}
          </button>
          <button type="button" className="btn btn--secondary btn--lg" data-testid="game-over-review" onClick={onReview}>
            Review board
          </button>
        </div>
        <button type="button" className="game-over-lobby" data-testid="game-over-lobby" onClick={onLobby}>
          Back to lobby
        </button>
      </section>
    </div>
  );
}
