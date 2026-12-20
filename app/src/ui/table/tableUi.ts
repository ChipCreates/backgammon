import type { TableView } from '../../game/controller';
import { offMovesFrom } from '../../game/notation';
import type { GameMode, Location, Move, Player } from '../../game/types';
import type { IconName } from '../Icon';

export type PrimaryKind = 'roll-opening' | 'roll' | 'pass' | 'accept' | 'next' | 'disabled';

export interface PrimaryAction {
  label: string;
  icon: IconName;
  enabled: boolean;
  kind: PrimaryKind;
  hint: string;
}

/** Captured display name for a side (names live on TableView, never hardcoded here). */
export function nameFor(view: TableView, player: Player): string {
  return player === 'white' ? view.whiteName : view.blackName;
}

/** The contextual primary CTA (never an inert "Confirm move"). */
export function primaryActionFor(view: TableView, _mode: GameMode): PrimaryAction {
  const phase = view.phase.kind;
  if (phase === 'gameover') {
    if (view.matchOver) {
      return {
        label: 'New match',
        icon: 'refresh',
        enabled: true,
        kind: 'next',
        hint: 'Start a fresh match at the same length',
      };
    }
    return {
      label: 'Next game',
      icon: 'arrowRight',
      enabled: true,
      kind: 'next',
      hint: 'Start the next game of this match',
    };
  }
  if (view.botTurn) {
    if (phase === 'cubeoffered') {
      return {
        label: `${view.blackName} is deciding…`,
        icon: 'cpu',
        enabled: false,
        kind: 'disabled',
        hint: `${view.blackName} is answering your double`,
      };
    }
    if (phase === 'preroll') {
      return {
        label: `${view.blackName} is rolling…`,
        icon: 'cpu',
        enabled: false,
        kind: 'disabled',
        hint: `${view.blackName} rolls automatically`,
      };
    }
    return {
      label: `${view.blackName} is moving…`,
      icon: 'cpu',
      enabled: false,
      kind: 'disabled',
      hint: `${view.blackName} is a casual local opponent`,
    };
  }
  if (phase === 'cubeoffered') {
    return {
      label: 'Accept double',
      icon: 'check',
      enabled: true,
      kind: 'accept',
      hint: `Accept the double to ${view.position.cube.value * 2} points`,
    };
  }
  if (phase === 'openingroll') {
    return {
      label: 'Roll to start',
      icon: 'dice',
      enabled: true,
      kind: 'roll-opening',
      hint: 'Roll one die each; the higher roll plays both dice',
    };
  }
  if (phase === 'preroll') {
    const who = nameFor(view, view.position.to_move);
    return {
      label: 'Roll dice',
      icon: 'dice',
      enabled: true,
      kind: 'roll',
      hint: `Roll the dice for ${who}${view.canOfferDouble ? ' — or offer a double first' : ''}`,
    };
  }
  // Moving.
  if (view.legalMoves.length === 0) {
    return {
      label: 'Pass turn',
      icon: 'arrowRight',
      enabled: true,
      kind: 'pass',
      hint: 'No legal move with these dice',
    };
  }
  return {
    label: 'Choose a move',
    icon: 'check',
    enabled: false,
    kind: 'disabled',
    hint: 'Tap a checker then a highlighted point — or open Moves',
  };
}

/** Legal bear-off moves available from the selected source (if any). */
export function offMovesFor(view: TableView, selectedFrom: Location | null): Move[] {
  return offMovesFrom(view.legalMoves, selectedFrom);
}

/** Short live status line for the stage pill. */
export function statusTextFor(view: TableView, mode: GameMode, selectedFrom: Location | null): string {
  const phase = view.phase.kind;
  const toMove = view.position.to_move;
  const name = nameFor(view, toMove);
  const isHumanTurn = mode === 'computer' && toMove === 'white';

  if (phase === 'gameover') {
    if (view.result !== null) {
      const winnerName = nameFor(view, view.result.winner);
      if (view.matchOver) {
        return `${winnerName} wins the match, ${view.match.score[0]}–${view.match.score[1]}.`;
      }
      return `${winnerName} wins ${view.result.points} point${view.result.points === 1 ? '' : 's'} — next game?`;
    }
    return 'Game over.';
  }
  if (view.botTurn) {
    if (phase === 'cubeoffered') {
      return `${view.blackName} is deciding on the double…`;
    }
    if (phase === 'preroll') {
      return `${view.blackName} is rolling…`;
    }
    if (view.legalMoves.length === 0) {
      return `${view.blackName} has no legal move — passing…`;
    }
    return `${view.blackName} is moving…`;
  }
  if (phase === 'openingroll') {
    return 'Opening roll — roll one die each.';
  }
  if (phase === 'cubeoffered') {
    const offerer = nameFor(view, toMove);
    const decider = nameFor(view, toMove === 'white' ? 'black' : 'white');
    const next = view.position.cube.value * 2;
    return `${offerer} offers a double to ${next}. ${decider}, accept or decline.`;
  }
  if (phase === 'preroll') {
    if (isHumanTurn) {
      return view.canOfferDouble ? 'Your turn — roll, or offer a double first.' : 'Your turn — roll the dice.';
    }
    return view.canOfferDouble ? `${name} to roll — a double is still possible.` : `${name} to roll.`;
  }
  // Moving.
  if (view.legalMoves.length === 0) {
    return isHumanTurn ? 'No legal move with these dice — pass the turn.' : `${name} has no legal move — pass the turn.`;
  }
  if (selectedFrom !== null) {
    const offMoves = offMovesFrom(view.legalMoves, selectedFrom);
    if (offMoves.length > 0) {
      return 'Bear off available — tap the highlighted tray or press B.';
    }
    const where = selectedFrom.kind === 'point' ? `point ${selectedFrom.point}` : 'the bar';
    if (isHumanTurn) {
      return `Selected ${where} — choose a destination.`;
    }
    return `${name} selected ${where} — choose a destination.`;
  }
  if (isHumanTurn) {
    const left = view.phase.dice_remaining?.length ?? 0;
    return left > 0
      ? `Your turn — ${left} ${left === 1 ? 'die' : 'dice'} left. Select a checker.`
      : 'Your turn — select a checker.';
  }
  return `${name} to move — select a checker.`;
}

/** Active player shown on the player cards, or null when nobody "owns" the turn. */
export function activePlayerFor(view: TableView): Player | null {
  const phase = view.phase.kind;
  if (view.botTurn || phase === 'preroll' || phase === 'moving') {
    return view.position.to_move;
  }
  return null;
}

/** Badge text for the active player card (null when not active). */
export function turnBadgeFor(view: TableView, mode: GameMode, player: Player): string | null {
  if (activePlayerFor(view) !== player) {
    return null;
  }
  if (view.botTurn) {
    return 'Bot';
  }
  if (view.phase.kind === 'preroll') {
    return mode === 'computer' && player === 'white' ? 'Your turn' : 'To roll';
  }
  if (view.phase.kind === 'moving') {
    return mode === 'computer' && player === 'white' ? 'Your turn' : 'Moving';
  }
  return null;
}

export interface CubeOfferState {
  enabled: boolean;
  nextValue: number;
  value: number;
  reason: string;
}

/** Whether the cube may be offered right now, and an honest reason when not. */
export function cubeOfferState(view: TableView, mode: GameMode): CubeOfferState {
  const value = view.position.cube.value;
  const owner = view.position.cube.owner;
  const nextValue = Math.min(128, value * 2);
  const deny = (reason: string): CubeOfferState => ({ enabled: false, nextValue, value, reason });
  if (view.phase.kind === 'gameover') {
    return deny(view.matchOver ? 'Match complete' : 'Game over');
  }
  if (view.phase.kind === 'cubeoffered') {
    return deny('Double on the table');
  }
  if (view.phase.kind !== 'preroll') {
    return deny('Offer before rolling');
  }
  if (view.crawfordGame === true) {
    return deny('Crawford game — cube out of play');
  }
  if (value >= 64) {
    return deny('Cube at 64 — no redouble');
  }
  if (view.botTurn) {
    return deny(`${view.blackName}'s turn`);
  }
  if (mode === 'computer' && view.position.to_move === 'black') {
    return deny(`${view.blackName}'s turn`);
  }
  if (!view.canOfferDouble) {
    if (owner !== null && owner !== view.position.to_move) {
      return deny(`Only ${nameFor(view, owner)} may redouble`);
    }
    return deny('Not available this turn');
  }
  return { enabled: true, nextValue, value, reason: `Offer double to ${nextValue}` };
}

/** Cube ownership / centre description. */
export function cubeOwnerLabel(view: TableView, _mode: GameMode): string {
  const owner = view.position.cube.owner;
  return owner === null ? 'Cube centred' : `${nameFor(view, owner)} owns the cube`;
}

export interface ResultCopy {
  headline: string;
  detail: string;
  eyebrow: string;
}

/** Copy for the game-over overlay. */
export function resultCopyFor(view: TableView, _mode: GameMode): ResultCopy {
  const result = view.result;
  if (result === null) {
    return { headline: 'Game over', detail: '', eyebrow: 'Game over' };
  }
  const winner = nameFor(view, result.winner);
  const kind = view.resultKind ?? 'Single game';
  const score = `Match ${view.match.score[0]}–${view.match.score[1]}`;
  const declined = view.gameOverReason === 'decline';
  if (view.matchOver) {
    return {
      eyebrow: `Match to ${view.target}`,
      headline: `${winner} wins the match`,
      detail: `${score} · game ${view.gameNumber} · ${result.points} point${result.points === 1 ? '' : 's'}${declined ? ' (double declined)' : ` · ${kind.toLowerCase()}`}`,
    };
  }
  return {
    eyebrow: `Game ${view.gameNumber} · ${kind}`,
    headline: `${winner} wins ${result.points} point${result.points === 1 ? '' : 's'}`,
    detail: `${declined ? 'Double declined · ' : ''}${score} · to ${view.target}`,
  };
}

/** Short label for the player's side ("Ivory" / "Ebony"). */
export function sideLabel(player: Player): string {
  return player === 'white' ? 'Ivory' : 'Ebony';
}
