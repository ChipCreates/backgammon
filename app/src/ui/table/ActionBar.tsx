import type { TableView } from '../../game/controller';
import type { Move } from '../../game/types';
import { Icon } from '../Icon';
import type { PrimaryAction } from './tableUi';

interface BearOffButtonProps {
  offMoves: Move[];
  onBearOff: (move: Move) => void;
  block?: boolean;
}

/** Prominent bear-off action shown whenever the selected source has an off move. */
export function BearOffButton({ offMoves, onBearOff, block = false }: BearOffButtonProps) {
  if (offMoves.length === 0) {
    return null;
  }
  const first = offMoves[0];
  return (
    <button
      type="button"
      className={`btn btn--bearoff${block ? ' btn--block' : ''}`}
      data-testid="bear-off-action"
      onClick={() => onBearOff(first)}
      aria-label={`Bear off from ${first.from.kind === 'point' ? `point ${first.from.point}` : 'the bar'} — or press B`}
      title="Bear this checker off (keyboard: B)"
    >
      <Icon name="bearOff" size={18} />
      <span>Bear off</span>
      <span className="mono bear-off-die">· {first.die}</span>
    </button>
  );
}

interface ActionButtonsProps {
  view: TableView;
  primary: PrimaryAction;
  movesOpen: boolean;
  offMoves: Move[];
  onBearOff: (move: Move) => void;
  onUndo: () => void;
  onToggleMoves: () => void;
  onPrimary: () => void;
  onHint?: () => void;
  showBearOff?: boolean;
  /** Hide the visible "Moves"/"Undo" words on very narrow action bars. */
  iconsOnlyUndo?: boolean;
}

/** Shared action row: optional Bear off, Undo, Moves, contextual primary CTA. */
export function ActionButtons({
  view,
  primary,
  movesOpen,
  offMoves,
  onBearOff,
  onUndo,
  onToggleMoves,
  onPrimary,
  onHint,
  showBearOff = true,
  iconsOnlyUndo = false,
}: ActionButtonsProps) {
  const moveCount = view.phase.kind === 'moving' ? view.legalMoves.length : 0;
  const canHint = onHint !== undefined && view.phase.kind === 'moving' && !view.botTurn && view.legalMoves.length > 0;
  return (
    <>
      {showBearOff && <BearOffButton offMoves={offMoves} onBearOff={onBearOff} />}
      <button
        type="button"
        className="btn btn--secondary"
        data-testid="undo-action"
        disabled={!view.canUndo}
        onClick={onUndo}
        title="Undo the last action (computer mode also undoes its replies)"
        aria-label="Undo last action"
      >
        <Icon name="undo" size={17} />
        {!iconsOnlyUndo && <span>Undo</span>}
      </button>
      <button
        type="button"
        className={`btn btn--secondary moves-toggle${movesOpen ? ' is-open' : ''}`}
        data-testid="moves-toggle"
        aria-expanded={movesOpen}
        aria-controls="moves-panel"
        onClick={onToggleMoves}
        title="Show every legal move (keyboard: M)"
      >
        <Icon name="list" size={17} />
        <span>Moves</span>
        {moveCount > 0 && (
          <span className="count-badge mono" aria-hidden="true">
            {moveCount}
          </span>
        )}
      </button>
      {canHint && (
        <button
          type="button"
          className="btn btn--secondary hint-action"
          data-testid="hint-action"
          onClick={onHint}
          title="Show the engine's best play — optional analysis hint"
          aria-label="Show best move (hint)"
        >
          <Icon name="info" size={17} />
          <span>Hint</span>
        </button>
      )}
      <button
        type="button"
        className={`btn btn--primary primary-action${primary.enabled ? '' : ' is-disabled'}`}
        data-testid="primary-action"
        disabled={!primary.enabled}
        onClick={onPrimary}
        title={primary.hint}
      >
        <Icon name={primary.icon} size={18} />
        <span className="primary-label">{primary.label}</span>
      </button>
    </>
  );
}
