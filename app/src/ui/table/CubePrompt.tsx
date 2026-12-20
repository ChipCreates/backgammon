import type { TableView } from '../../game/controller';
import type { GameMode } from '../../game/types';
import { cubeOfferState, cubeOwnerLabel, nameFor } from './tableUi';
import { Icon } from '../Icon';

interface CubeCardProps {
  view: TableView;
  mode: GameMode;
  onOffer: () => void;
}

/** Full doubling-cube card for the desktop inspector. */
export function CubeCard({ view, mode, onOffer }: CubeCardProps) {
  const state = cubeOfferState(view, mode);
  const value = view.position.cube.value;
  const offered = view.phase.kind === 'cubeoffered';
  const jacobyNote =
    view.match.jacoby === true
      ? value === 1
        ? ' · Jacoby: gammons count single until the cube turns'
        : ' · Jacoby: cube turned, normal gammons'
      : '';
  const subtitle = offered
    ? `Offered to ${value * 2} · awaiting reply`
    : value === 1
      ? `Stakes: 1 point · centred, face 64${jacobyNote}`
      : `Stakes: ${value} points · ${cubeOwnerLabel(view, mode).toLowerCase()}${jacobyNote}`;

  return (
    <article className="card cube-card" aria-label="Doubling cube">
      <header className="cube-head">
        <div>
          <h3 className="cube-title">Doubling cube</h3>
          <p className="cube-sub">{subtitle}</p>
        </div>
        <span className="cube-tile" data-testid="cube-value" aria-label={`Doubling cube value ${value}`}>
          {value}
        </span>
      </header>
      <button
        type="button"
        className="btn btn--brass btn--block cube-offer-btn"
        data-testid="cube-offer"
        disabled={!state.enabled}
        onClick={onOffer}
        title={state.reason}
        aria-label={state.enabled ? state.reason : `Offer double — ${state.reason}`}
      >
        <Icon name={state.enabled ? 'dice' : 'locked'} size={16} />
        {state.enabled ? state.reason : 'Offer double'}
      </button>
      {!state.enabled && <p className="cube-hint">{state.reason}</p>}
    </article>
  );
}

interface CubeOfferTileProps {
  view: TableView;
  mode: GameMode;
  onOffer: () => void;
}

/**
 * Compact brass cube tile for tablet/phone. The tile itself is the offer
 * button (`cube-offer`); it shows ×2 and comes alive when a double is legal.
 */
export function CubeOfferTile({ view, mode, onOffer }: CubeOfferTileProps) {
  const state = cubeOfferState(view, mode);
  const label = state.enabled
    ? state.reason
    : `Doubling cube at ${state.value} — ${state.reason}`;
  return (
    <button
      type="button"
      className={`cube-tile cube-tile--button${state.enabled ? ' is-live' : ''}`}
      data-testid="cube-offer"
      disabled={!state.enabled}
      onClick={onOffer}
      title={label}
      aria-label={label}
    >
      <span className="cube-tile-face" data-testid="cube-value">
        {state.value}
      </span>
      <span className="cube-tile-x2" aria-hidden="true">
        ×2
      </span>
    </button>
  );
}

interface CubePromptProps {
  view: TableView;
  mode: GameMode;
  onAccept: () => void;
  onDecline: () => void;
}

/** The double offer that sits over the stage while a reply is pending. */
export function CubePrompt({ view, onAccept, onDecline }: CubePromptProps) {
  if (view.phase.kind !== 'cubeoffered') {
    return null;
  }
  const offerer = view.position.to_move;
  const decider = offerer === 'white' ? 'black' : 'white';
  const value = view.position.cube.value;
  const next = value * 2;
  const deciding = view.botTurn;
  const deciderName = nameFor(view, decider);
  const offererName = nameFor(view, offerer);
  return (
    <div className="cube-prompt" data-testid="cube-prompt" role="group" aria-label="Double offered">
      <span className="cube-prompt-tile" aria-hidden="true">
        {next}
      </span>
      <div className="cube-prompt-copy">
        <p className="cube-prompt-title">
          {offererName} offers a double to {next}
        </p>
        <p className="cube-prompt-sub">
          {deciding
            ? `${view.blackName} is deciding…`
            : `${deciderName}: accept to play on at ${next} points, or decline and concede ${value} point${value === 1 ? '' : 's'}.`}
        </p>
      </div>
      <div className="cube-prompt-actions">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          data-testid="cube-accept"
          disabled={deciding}
          onClick={onAccept}
        >
          <Icon name="check" size={16} />
          Accept double
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          data-testid="cube-decline"
          disabled={deciding}
          onClick={onDecline}
        >
          Decline
        </button>
      </div>
    </div>
  );
}
