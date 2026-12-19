/**
 * Interaction rules shared by the renderer and the unit tests.
 *
 * The scene owns hit-testing + selection gestures; the UI owns game rules.
 * `legalMoves` is authoritative: we never offer a source that has no legal
 * move, and a destination always beats a source when a point is both.
 *
 * Off / bear-off: when a selected checker has a legal off move, clicking the
 * highlighted tray (the right-edge bear-off zone) emits that move through the
 * same `onMove` path as every other move. The UI's Bear off button and `B`
 * shortcut remain available as alternate actions.
 */

import type { LocationDto, MoveDto, PositionDto } from './types';
import { locationKey } from './types';
import type { PickTarget } from './picking';

export type ClickResolution =
  | { type: 'select'; from: LocationDto | null }
  | { type: 'move'; move: MoveDto }
  | { type: 'none' };

export function sameLocation(
  a: LocationDto | null | undefined,
  b: LocationDto | null | undefined,
): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return locationKey(a) === locationKey(b);
}

/** Unique legal source locations, in first-seen order. */
export function legalSources(legalMoves: readonly MoveDto[]): LocationDto[] {
  const seen = new Set<string>();
  const out: LocationDto[] = [];
  for (const move of legalMoves) {
    const key = locationKey(move.from);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(move.from);
    }
  }
  return out;
}

export function isLegalSource(legalMoves: readonly MoveDto[], from: LocationDto): boolean {
  const key = locationKey(from);
  return legalMoves.some((m) => locationKey(m.from) === key);
}

export function movesFrom(legalMoves: readonly MoveDto[], from: LocationDto): MoveDto[] {
  const key = locationKey(from);
  return legalMoves.filter((m) => locationKey(m.from) === key);
}

export function offMoveFrom(legalMoves: readonly MoveDto[], from: LocationDto): MoveDto | null {
  const key = locationKey(from);
  return legalMoves.find((m) => locationKey(m.from) === key && m.to.kind === 'off') ?? null;
}

/**
 * Resolve one click/tap on the board.
 *  - source (point with ≥1 legal move, or the bar with a legal entry) → select
 *  - same source again → deselect
 *  - with a selection, a legal destination → onMove (destination beats source)
 *  - click outside the playable board / on another non-source → deselect
 *  - off tray: with a selection that has a legal bear-off, emits that off move
 *    (the tray is the bear-off destination, just like a highlighted point);
 *    otherwise clears the selection. No selection → no callback.
 */
export function resolveClick(
  target: PickTarget,
  legalMoves: readonly MoveDto[],
  selectedFrom: LocationDto | null,
): ClickResolution {
  const selected = selectedFrom !== null;

  if (target.kind === 'off') {
    const offMove = selected && selectedFrom !== null ? offMoveFrom(legalMoves, selectedFrom) : null;
    if (offMove !== null) return { type: 'move', move: offMove };
    return selected ? { type: 'select', from: null } : { type: 'none' };
  }

  if (target.kind !== 'point' && target.kind !== 'bar') {
    return selected ? { type: 'select', from: null } : { type: 'none' };
  }

  const loc: LocationDto = target.kind === 'bar' ? { kind: 'bar' } : { kind: 'point', point: target.point };

  if (selectedFrom !== null) {
    if (target.kind === 'point') {
      const destination = legalMoves.find(
        (m) => sameLocation(m.from, selectedFrom) && m.to.kind === 'point' && m.to.point === target.point,
      );
      if (destination !== undefined) return { type: 'move', move: destination };
    }
    if (isLegalSource(legalMoves, loc)) {
      if (sameLocation(selectedFrom, loc)) return { type: 'select', from: null };
      return { type: 'select', from: loc };
    }
    return { type: 'select', from: null };
  }

  if (isLegalSource(legalMoves, loc)) return { type: 'select', from: loc };
  return { type: 'none' };
}

/** Number of checkers a side has on a point (0..15). */
export function sideCount(position: PositionDto, point: number, side: 'white' | 'black'): number {
  const v = position.points[point - 1] ?? 0;
  return side === 'white' ? Math.max(0, v) : Math.max(0, -v);
}

export interface HighlightState {
  /** Points with at least one legal move from them. */
  sources: number[];
  /** Legal destination points for the current selection. */
  destinations: number[];
  /** Bar has a legal entry (bar is a selectable source). */
  barSource: boolean;
  /** The bar is currently selected (and valid). */
  barSelected: boolean;
  /** The selected point, if it is a valid source. */
  selectedPoint: number | null;
  /** A bear-off move is legal for the current selection. */
  offAvailable: boolean;
  /** Which player can bear off (their tray half is highlighted). */
  offPlayer: 'white' | 'black' | null;
}

const EMPTY_HIGHLIGHTS: HighlightState = {
  sources: [],
  destinations: [],
  barSource: false,
  barSelected: false,
  selectedPoint: null,
  offAvailable: false,
  offPlayer: null,
};

/**
 * Derive what to glow from the controlled state. `enabled` is false when the
 * scene is non-interactive or the user turned highlights off.
 */
export function computeHighlights(
  legalMoves: readonly MoveDto[],
  selectedFrom: LocationDto | null,
  mover: 'white' | 'black',
  enabled: boolean,
): HighlightState {
  if (!enabled) return EMPTY_HIGHLIGHTS;

  const sourcePoints = new Set<number>();
  let barSource = false;
  for (const move of legalMoves) {
    if (move.from.kind === 'point') sourcePoints.add(move.from.point);
    else if (move.from.kind === 'bar') barSource = true;
  }

  let selectedPoint: number | null = null;
  let barSelected = false;
  if (selectedFrom !== null) {
    if (selectedFrom.kind === 'point' && sourcePoints.has(selectedFrom.point)) {
      selectedPoint = selectedFrom.point;
    } else if (selectedFrom.kind === 'bar' && barSource) {
      barSelected = true;
    }
  }

  const destinations: number[] = [];
  let offAvailable = false;
  if (selectedPoint !== null || barSelected) {
    const from: LocationDto = barSelected ? { kind: 'bar' } : { kind: 'point', point: selectedPoint ?? 1 };
    const seen = new Set<number>();
    for (const move of legalMoves) {
      if (!sameLocation(move.from, from)) continue;
      if (move.to.kind === 'point') {
        if (!seen.has(move.to.point)) {
          seen.add(move.to.point);
          destinations.push(move.to.point);
        }
      } else if (move.to.kind === 'off') {
        offAvailable = true;
      }
    }
  }

  return {
    sources: [...sourcePoints].sort((a, b) => a - b),
    destinations: destinations.sort((a, b) => a - b),
    barSource,
    barSelected,
    selectedPoint,
    offAvailable,
    offPlayer: offAvailable ? mover : null,
  };
}
