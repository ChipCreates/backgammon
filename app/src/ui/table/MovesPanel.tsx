import type { ReactNode } from 'react';
import type { TableView } from '../../game/controller';
import { formatMove, locationKey, locationLabel, sameLocation } from '../../game/notation';
import type { GameMode, Location, Move } from '../../game/types';
import { Icon } from '../Icon';
import { HistoryList } from './HistoryList';
import { nameFor } from './tableUi';

interface MovesPanelProps {
  view: TableView;
  mode: GameMode;
  selectedFrom: Location | null;
  includeHistory: boolean;
  onClose: () => void;
  onMove: (move: Move) => void;
  onRollOpening: () => void;
  onRoll: () => void;
  onPass: () => void;
  onAcceptDouble: () => void;
  onDeclineDouble: () => void;
  onNextGame: () => void;
}

/**
 * The accessible "Moves" drawer. It lists every legal next move as a real
 * button (`13 → 8 · 5`) and mirrors the same action path as the 3D board, so
 * the whole game is playable from the keyboard / without seeing highlights.
 *
 * DOM note: the action buttons live inside `move-list`; the close button and
 * history sit outside it, so `[data-testid="move-list"] button` is always a
 * legal action (the E2E path depends on this).
 */
export function MovesPanel({
  view,
  mode,
  selectedFrom,
  includeHistory,
  onClose,
  onMove,
  onRollOpening,
  onRoll,
  onPass,
  onAcceptDouble,
  onDeclineDouble,
  onNextGame,
}: MovesPanelProps) {
  const phase = view.phase.kind;
  const toMoveName = nameFor(view, view.position.to_move);
  const currentTurnPlayer = view.position.to_move;

  let content: ReactNode;
  if (phase === 'openingroll') {
    content = (
      <>
        <p className="moves-note">
          Roll one die each. The higher roll plays both dice — no re-roll, no double on the opening turn.
        </p>
        <button type="button" className="move-action" data-testid="panel-roll-opening" onClick={onRollOpening}>
          <Icon name="dice" size={18} />
          Roll to start
        </button>
      </>
    );
  } else if (phase === 'preroll') {
    if (view.botTurn) {
      content = <p className="moves-note">{view.blackName} is rolling the dice…</p>;
    } else {
      content = (
        <>
          <p className="moves-note">
            {toMoveName} {mode === 'computer' && currentTurnPlayer === 'white' ? '— roll the dice.' : 'to roll.'}
            {view.canOfferDouble ? ' A double can still be offered before rolling.' : ''}
          </p>
          <button type="button" className="move-action" data-testid="panel-roll" onClick={onRoll}>
            <Icon name="dice" size={18} />
            Roll dice
          </button>
        </>
      );
    }
  } else if (phase === 'moving') {
    if (view.botTurn) {
      content = <p className="moves-note">{view.blackName} is playing its turn…</p>;
    } else if (view.legalMoves.length === 0) {
      content = (
        <>
          <p className="moves-note">No legal move with these dice. The turn passes without moving.</p>
          <button type="button" className="move-action" data-testid="panel-pass" onClick={onPass}>
            <Icon name="arrowRight" size={18} />
            Pass turn
          </button>
        </>
      );
    } else {
      const left = view.phase.dice_remaining?.length ?? 0;
      content = (
        <>
          <p className="moves-note">
            {left} {left === 1 ? 'die' : 'dice'} left · pick one legal move. The engine ends the turn when none remain.
          </p>
          <ul className="move-options">
            {view.legalMoves.map((move, index) => {
              const fromSelected = selectedFrom !== null && sameLocation(move.from, selectedFrom);
              const isOff = move.to.kind === 'off';
              return (
                <li key={`${locationKey(move.from)}-${locationKey(move.to)}-${move.die}-${index}`}>
                  <button
                    type="button"
                    className={`move-option${isOff ? ' move-option--off' : ''}${fromSelected ? ' is-source' : ''}`}
                    data-testid={`move-option-${index}`}
                    data-move={JSON.stringify(move)}
                    data-from={locationKey(move.from)}
                    data-to={locationKey(move.to)}
                    data-die={move.die}
                    aria-label={formatMove(move)}
                    onClick={() => onMove(move)}
                  >
                    <span className="move-route">
                      <span>{locationLabel(move.from)}</span>
                      <span className="move-arrow" aria-hidden="true">
                        →
                      </span>
                      <span>{locationLabel(move.to)}</span>
                    </span>
                    <span className="move-die mono" aria-hidden="true">
                      {move.die}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="moves-hint">
            On the board: select a checker, then a green destination. When a bear-off is available, tap the
            highlighted tray / right edge, press <kbd>B</kbd>, or use the Bear off button.
          </p>
        </>
      );
    }
  } else if (phase === 'cubeoffered') {
    if (view.botTurn) {
      content = <p className="moves-note">{view.blackName} is deciding on the double…</p>;
    } else {
      const offerer = nameFor(view, view.position.to_move);
      const decider = nameFor(view, view.position.to_move === 'white' ? 'black' : 'white');
      content = (
        <>
          <p className="moves-note">
            {offerer} offers a double to {view.position.cube.value * 2}. {decider} must accept or decline.
          </p>
          <div className="moves-action-row">
            <button type="button" className="move-action" data-testid="panel-accept-double" onClick={onAcceptDouble}>
              <Icon name="check" size={18} />
              Accept double
            </button>
            <button
              type="button"
              className="move-action move-action--quiet"
              data-testid="panel-decline-double"
              onClick={onDeclineDouble}
            >
              Decline
            </button>
          </div>
        </>
      );
    }
  } else {
    content = (
      <>
        <p className="moves-note">The game is over. Review the board or start the next one.</p>
        <button type="button" className="move-action" data-testid="panel-next-game" onClick={onNextGame}>
          <Icon name="arrowRight" size={18} />
          {view.matchOver ? 'New match' : 'Next game'}
        </button>
      </>
    );
  }

  return (
    <aside className="moves-panel" data-testid="moves-panel" aria-label="Moves">
      <header className="moves-head">
        <div className="moves-heading">
          <span className="moves-heading-icon" aria-hidden="true">
            <Icon name="list" size={16} />
          </span>
          <h2 className="moves-title">Moves</h2>
          <span className="moves-count mono" aria-hidden="true">
            {phase === 'moving' && view.legalMoves.length > 0 ? view.legalMoves.length : phase === 'gameover' ? 'end' : phase === 'cubeoffered' ? 'double' : phase === 'openingroll' ? 'start' : 'roll'}
          </span>
        </div>
        <button type="button" className="moves-close" data-testid="moves-close" aria-label="Close moves" onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="moves-list" data-testid="move-list" role="region" aria-label="Legal moves and actions">
        {content}
      </div>
      {includeHistory && (
        <div className="moves-history">
          <HistoryList view={view} mode={mode} limit={10} heading />
        </div>
      )}
    </aside>
  );
}
