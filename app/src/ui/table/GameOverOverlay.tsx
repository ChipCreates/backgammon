import { useEffect, useRef } from 'react';
import type { TableView } from '../../game/controller';
import type { GameMode, Player } from '../../game/types';
import { DiceFace } from '../Dice';
import { Icon } from '../Icon';
import { nameFor, resultCopyFor } from './tableUi';

interface GameOverOverlayProps {
  view: TableView;
  mode: GameMode;
  onNextGame: () => void;
  onReview: () => void;
  onReplay: () => void;
  onLobby: () => void;
}

function TallySide({
  player,
  view,
  winner,
}: {
  player: Player;
  view: TableView;
  winner: Player;
}) {
  const name = nameFor(view, player);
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
export function GameOverOverlay({ view, mode, onNextGame, onReview, onReplay, onLobby }: GameOverOverlayProps) {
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
  const winnerName = nameFor(view, winner);
  const lastRoll = view.lastRoll;
  const reviews = view.review ?? [];
  const blunders = reviews.filter((review) => review.blunder);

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

        <div
          className="game-over-tally"
          aria-label={`Match score: ${view.whiteName} ${view.match.score[0]}, ${view.blackName} ${view.match.score[1]}. Match to ${view.target}.`}
        >
          <TallySide player="white" view={view} winner={winner} />
          <span className="tally-sep mono" aria-hidden="true">
            —
          </span>
          <TallySide player="black" view={view} winner={winner} />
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

        {reviews.length > 0 && (
          <div className="review-block" data-testid="move-review">
            <p className="review-title">
              Move review ·{' '}
              {blunders.length === 0
                ? `no blunders flagged across ${reviews.length} reviewed turn${reviews.length === 1 ? '' : 's'}`
                : `${blunders.length} blunder${blunders.length === 1 ? '' : 's'} flagged`}
            </p>
            {blunders.length > 0 && (
              <ul className="review-list">
                {blunders.map((review) => (
                  <li key={`${review.turnNo}-${review.player}`}>
                    <span className="mono">Turn {review.turnNo} · {nameFor(view, review.player)}</span>{' '}
                    played <span className="mono">{review.actual}</span>; best{' '}
                    <span className="mono">{review.best}</span> (−{review.loss.toFixed(1)})
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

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
          <button type="button" className="btn btn--secondary btn--lg" data-testid="game-over-replay" onClick={onReplay}>
            <Icon name="play" size={18} />
            Replay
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
