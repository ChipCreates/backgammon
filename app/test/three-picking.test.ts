import { describe, expect, it } from 'vitest';
import {
  countsFromPosition,
  rayBox,
  resolvePick,
  type PickCounts,
  type PickTarget,
} from '../src/three/picking';
import {
  computeHighlights,
  isLegalSource,
  legalSources,
  offMoveFrom,
  resolveClick,
  sameLocation,
  sideCount,
} from '../src/three/selection';
import {
  buildLayout,
  computePresetPose,
  pointToColumn,
  stackTopSpot,
} from '../src/three/layout';
import { DEFAULT_MANIFEST } from '../src/three/manifest';
import type { LocationDto, MoveDto, PositionDto } from '../src/three/types';
import { basePosition, cameraFor, makeLayout, rayThroughWorld } from './three-helpers';

const layout = makeLayout();
const pos = basePosition();
const counts = countsFromPosition(pos);
const ASPECT = 1.77;

function expectPick(target: PickTarget, expected: PickTarget): void {
  expect(target).toEqual(expected);
}

describe('analytic picking — no mesh raycasting', () => {
  it('rayBox finds the entry face and rejects misses', () => {
    // Straight down onto the unit box centred at the origin.
    expect(rayBox({ origin: [0, 5, 0], direction: [0, -1, 0] }, -1, -1, -1, 1, 1, 1)).toBe(4);
    // From the front.
    expect(rayBox({ origin: [0, 0, 5], direction: [0, 0, -1] }, -1, -1, -1, 1, 1, 1)).toBe(4);
    // Miss.
    expect(rayBox({ origin: [3, 5, 0], direction: [0, -1, 0] }, -1, -1, -1, 1, 1, 1)).toBeNull();
    // Parallel ray outside the slab.
    expect(rayBox({ origin: [0, 5, 2], direction: [0, -1, 0] }, -1, -1, -1, 1, 1, 1)).toBeNull();
    // Ray pointing away from the box.
    expect(rayBox({ origin: [0, 5, 0], direction: [0, 1, 0] }, -1, -1, -1, 1, 1, 1)).toBeNull();
  });

  it('maps straight-down rays to every point exactly (empty and occupied)', () => {
    for (let p = 1; p <= 24; p += 1) {
      const { row, col } = pointToColumn(p);
      const sign = row === 'top' ? -1 : 1;
      // Aim at the visible top of whatever is there: stack top if occupied,
      // otherwise the point plate.
      const n = Math.abs(pos.points[p - 1]);
      const y = n > 0 ? layout.baseY + layout.checkerHeight : layout.baseY;
      const hit = resolvePick(
        { origin: [layout.columnsX[col], y + 5, sign * 2.4], direction: [0, -1, 0] },
        layout,
        counts,
      );
      expectPick(hit, { kind: 'point', point: p });
    }
  });

  it('picks the bar and off tray, and never treats frame/table as playable', () => {
    const withBar: PickCounts = countsFromPosition({
      ...pos,
      points: pos.points.map((v) => Math.sign(v) * Math.max(0, Math.abs(v) - 1)),
      bar: [3, 2],
      off: [4, 2],
    });
    const barHit = resolvePick(
      { origin: [0, 3, -2.5], direction: [0, -1, 0] },
      layout,
      withBar,
    );
    expectPick(barHit, { kind: 'bar' });
    expect(
      resolvePick(
        { origin: [layout.off.xCenter, layout.off.topY + 3, 1.2], direction: [0, -1, 0] },
        layout,
        withBar,
      ),
    ).toEqual({ kind: 'off' });
    // Frame rail (near side, away from the field).
    expect(
      resolvePick(
        { origin: [3, 3, layout.baseZ + 0.32], direction: [0, -1, 0] },
        layout,
        counts,
      ),
    ).toEqual({ kind: 'frame' });
    // Left rail.
    expect(
      resolvePick(
        { origin: [-layout.fieldHalfX - 0.3, 3, 2], direction: [0, -1, 0] },
        layout,
        counts,
      ),
    ).toEqual({ kind: 'frame' });
    // The right rail is 'frame' too while the off rack is hidden ...
    expect(
      resolvePick(
        { origin: [layout.fieldHalfX + 0.3, 3, 2], direction: [0, -1, 0] },
        layout,
        counts,
        false,
      ),
    ).toEqual({ kind: 'frame' });
    // ... and 'off' while the rack is visible (checkers off / bear-off offered).
    expect(
      resolvePick(
        { origin: [layout.fieldHalfX + 0.3, 3, 2], direction: [0, -1, 0] },
        layout,
        counts,
        true,
      ),
    ).toEqual({ kind: 'off' });
    // Table beside the board.
    expect(
      resolvePick({ origin: [12, 3, 2], direction: [0, -1, 0] }, layout, counts),
    ).toEqual({ kind: 'table' });
    // Table in front of the board.
    expect(
      resolvePick({ origin: [2, 3, layout.depth / 2 + 2], direction: [0, -1, 0] }, layout, counts),
    ).toEqual({ kind: 'table' });
    // Horizon ray.
    expect(
      resolvePick({ origin: [0, 5, 10], direction: [0, 1, 0.1] }, layout, counts),
    ).toEqual({ kind: 'none' });
  });

  it('picks correctly at every camera preset and stage aspect (incl. low angle)', () => {
    const aspects = [1.77, 1.35, 0.974];
    for (const aspect of aspects) {
      for (const preset of ['iso', 'top', 'low'] as const) {
        for (let p = 1; p <= 24; p += 1) {
          const n = Math.abs(pos.points[p - 1]);
          const target =
            n > 0
              ? stackTopSpot(layout, p, n)
              : (() => {
                  const { row, col } = pointToColumn(p);
                  const sign = row === 'top' ? -1 : 1;
                  return { x: layout.columnsX[col], y: layout.baseY, z: sign * 2.2 };
                })();
          const ray = rayThroughWorld(layout, preset, aspect, [target.x, target.y, target.z]);
          const hit = resolvePick(ray, layout, counts);
          expectPick(hit, { kind: 'point', point: p });
        }
      }
    }
  });

  it('low-angle top-row stack picks its own point, not the nearer row (fixed-plane bug)', () => {
    // Stack a tall pile on a far-row point and a near-row point directly in
    // front of it. A felt-plane-only picker would map the far stack's top to
    // the near row at a 18° camera. The AABB picker must not.
    const points = new Array<number>(24).fill(0);
    points[12] = -5; // point 13, far row, col 0 (tall 5-stack)
    points[0] = 2; // point 1, near row, col 11
    const tall = { ...pos, points, bar: [0, 0], off: [0, 0] } as PositionDto;
    const c = countsFromPosition(tall);
    for (const preset of ['low', 'iso', 'top'] as const) {
      const spot = stackTopSpot(layout, 13, 5);
      const ray = rayThroughWorld(layout, preset, 1.77, [spot.x, spot.y, spot.z]);
      expect(resolvePick(ray, layout, c)).toEqual({ kind: 'point', point: 13 });
      // And the middle of the near-row stack still picks the near point.
      const near = stackTopSpot(layout, 1, 2);
      expect(
        resolvePick(rayThroughWorld(layout, preset, 1.77, [near.x, near.y, near.z]), layout, c),
      ).toEqual({ kind: 'point', point: 1 });
    }
  });

  it('picks the bar and off tray through the real presets too', () => {
    const withBar = countsFromPosition({ ...pos, bar: [2, 3], off: [3, 1] });
    for (const preset of ['iso', 'top', 'low'] as const) {
      // Bar checker top centre (black on the +Z end).
      expect(
        resolvePick(
          rayThroughWorld(layout, preset, 1.77, [0, layout.barBaseY + 0.1, 3.5]),
          layout,
          withBar,
        ),
      ).toEqual({ kind: 'bar' });
      // Off tray: the top of the tray strip between piles.
      expect(
        resolvePick(
          rayThroughWorld(layout, preset, 1.77, [layout.off.xCenter, layout.off.topY, 0.0]),
          layout,
          withBar,
        ),
      ).toEqual({ kind: 'off' });
    }
  });

  it('countsFromPosition uses absolute counts (signs are side, not magnitude)', () => {
    const c = countsFromPosition({
      ...pos,
      bar: [-2, 3],
      off: [-4, 1],
    });
    expect(c.bar).toEqual([2, 3]);
    expect(c.off).toEqual([4, 1]);
    expect(c.points.every((n) => n >= 0)).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Selection / highlight rules                                         */
/* ------------------------------------------------------------------ */

const P = (point: number): LocationDto => ({ kind: 'point', point });
const BAR: LocationDto = { kind: 'bar' };
const OFF: LocationDto = { kind: 'off' };
const mv = (from: LocationDto, to: LocationDto, die = 3): MoveDto => ({ from, to, die });

// White: 2 on point 1 (0). Black: 1 on point 4 (1). Bar has 1 white checker.
const selectionPosition: PositionDto = {
  points: [2, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bar: [1, 0],
  off: [1, 0],
  cube: { value: 2, owner: 'white' },
  to_move: 'white',
};
const legalMoves: MoveDto[] = [
  mv(P(1), P(4), 3), // hit
  mv(P(1), P(3), 2),
  mv(BAR, P(19), 1), // white re-enters on 19
  mv(P(4), P(7), 3), // impossible while black is there, but legalMoves is authoritative in tests
  mv(P(1), OFF, 1),
];

describe('selection rules (legalMoves is authoritative)', () => {
  it('derives sources, destinations and off availability', () => {
    const sources = legalSources(legalMoves.map((m, i) => (i === 3 ? mv(P(2), P(5)) : m)));
    expect(sources.map((s) => (s.kind === 'point' ? s.point : s.kind))).toEqual([1, 'bar', 2]);
    expect(isLegalSource(legalMoves, P(3))).toBe(false);
    expect(isLegalSource(legalMoves, BAR)).toBe(true);
    expect(offMoveFrom(legalMoves, P(1))?.to).toEqual(OFF);
    expect(offMoveFrom(legalMoves, BAR)).toBeNull();
    // An empty point that is not a source cannot be selected.
    expect(resolveClick({ kind: 'point', point: 20 }, legalMoves, null)).toEqual({ type: 'none' });
    // A point with checkers but no legal moves cannot be selected either.
    const onlyFromPoint1 = legalMoves.filter((m) => m.from.kind === 'point' && m.from.point === 1);
    expect(resolveClick({ kind: 'point', point: 4 }, onlyFromPoint1, null)).toEqual({ type: 'none' });
    expect(resolveClick({ kind: 'bar' }, legalMoves, null)).toEqual({
      type: 'select',
      from: { kind: 'bar' },
    });
    // No bar entry move → bar is not selectable.
    expect(resolveClick({ kind: 'bar' }, [mv(P(1), P(4))], null)).toEqual({ type: 'none' });
  });

  it('selects, re-selects and deselects sources', () => {
    expect(resolveClick({ kind: 'point', point: 1 }, legalMoves, null)).toEqual({
      type: 'select',
      from: { kind: 'point', point: 1 },
    });
    // Same source again deselects.
    expect(resolveClick({ kind: 'point', point: 1 }, legalMoves, P(1))).toEqual({
      type: 'select',
      from: null,
    });
    // Another source switches the selection.
    expect(resolveClick({ kind: 'point', point: 4 }, [mv(P(4), P(7)), mv(P(1), P(3))], P(1))).toEqual({
      type: 'select',
      from: P(4),
    });
    // Bar switch.
    expect(resolveClick({ kind: 'bar' }, legalMoves, P(1))).toEqual({
      type: 'select',
      from: { kind: 'bar' },
    });
    // Nothing selected and nothing legal → no callback.
    expect(resolveClick({ kind: 'table' }, legalMoves, null)).toEqual({ type: 'none' });
    expect(resolveClick({ kind: 'frame' }, legalMoves, null)).toEqual({ type: 'none' });
  });

  it('moves to a legal destination and lets destination beat source', () => {
    // 1 → 4 is both a legal destination and (in these synthetic moves) a source: move wins.
    expect(resolveClick({ kind: 'point', point: 4 }, legalMoves, P(1))).toEqual({
      type: 'move',
      move: legalMoves[0],
    });
    expect(resolveClick({ kind: 'point', point: 3 }, legalMoves, P(1))).toEqual({
      type: 'move',
      move: legalMoves[1],
    });
    // Bar entry destination.
    expect(resolveClick({ kind: 'point', point: 19 }, legalMoves, BAR)).toEqual({
      type: 'move',
      move: legalMoves[2],
    });
    // Non-destination, non-source point click clears the selection.
    expect(resolveClick({ kind: 'point', point: 20 }, legalMoves, P(1))).toEqual({
      type: 'select',
      from: null,
    });
    // Clicking the table/frame clears too.
    expect(resolveClick({ kind: 'table' }, legalMoves, P(1))).toEqual({
      type: 'select',
      from: null,
    });
    expect(resolveClick({ kind: 'frame' }, legalMoves, P(1))).toEqual({
      type: 'select',
      from: null,
    });
  });

  it('emits the legal bear-off when the highlighted off tray is clicked, and never emits illegal moves', () => {
    // Off is available from the selected point: the tray is a destination like
    // any highlighted point and emits the matching legal off move.
    expect(resolveClick({ kind: 'off' }, legalMoves, P(1))).toEqual({ type: 'move', move: legalMoves[4] });
    // The off move uses the selected source; a selection without an off move
    // clears when the tray is clicked.
    expect(resolveClick({ kind: 'off' }, legalMoves, P(4))).toEqual({ type: 'select', from: null });
    // Off is not available from the bar: clicking the tray clears.
    expect(resolveClick({ kind: 'off' }, legalMoves, BAR)).toEqual({ type: 'select', from: null });
    expect(resolveClick({ kind: 'off' }, legalMoves, null)).toEqual({ type: 'none' });
    // No legal move from the current selection → destination click never moves.
    expect(resolveClick({ kind: 'point', point: 7 }, [mv(P(1), P(4))], P(6))).toEqual({
      type: 'select',
      from: null,
    });
    // Bar click with no legal bar entry just clears.
    expect(resolveClick({ kind: 'bar' }, [mv(P(1), P(4))], P(1))).toEqual({
      type: 'select',
      from: null,
    });
  });

  it('compares locations structurally', () => {
    expect(sameLocation(P(1), P(1))).toBe(true);
    expect(sameLocation(P(1), P(2))).toBe(false);
    expect(sameLocation(BAR, BAR)).toBe(true);
    expect(sameLocation(BAR, P(1))).toBe(false);
    expect(sameLocation(null, null)).toBe(false);
    expect(sameLocation(P(1), null)).toBe(false);
  });
});

describe('highlight model', () => {
  it('is empty when disabled (non-interactive or highlights=false)', () => {
    expect(computeHighlights(legalMoves, P(1), 'white', false)).toEqual({
      sources: [],
      destinations: [],
      barSource: false,
      barSelected: false,
      selectedPoint: null,
      offAvailable: false,
      offPlayer: null,
    });
  });

  it('shows legal sources, destinations of the selection and bear-off availability', () => {
    const noSelection = computeHighlights(legalMoves, null, 'white', true);
    expect(noSelection.sources).toEqual([1, 4]);
    expect(noSelection.barSource).toBe(true);
    expect(noSelection.destinations).toEqual([]);
    expect(noSelection.selectedPoint).toBeNull();
    expect(noSelection.offAvailable).toBe(false);

    const selected = computeHighlights(legalMoves, P(1), 'white', true);
    expect(selected.selectedPoint).toBe(1);
    expect(selected.sources).toEqual([1, 4]);
    expect(selected.destinations).toEqual([3, 4]);
    expect(selected.offAvailable).toBe(true);
    expect(selected.offPlayer).toBe('white');

    const barSelected = computeHighlights(legalMoves, BAR, 'white', true);
    expect(barSelected.barSelected).toBe(true);
    expect(barSelected.selectedPoint).toBeNull();
    expect(barSelected.destinations).toEqual([19]);
    expect(barSelected.offAvailable).toBe(false);
    expect(barSelected.offPlayer).toBeNull();
  });

  it('ignores a stale selection that is no longer a legal source', () => {
    // Point 13 has no legal move → selection contributes nothing.
    const stale = computeHighlights(legalMoves, P(13), 'white', true);
    expect(stale.selectedPoint).toBeNull();
    expect(stale.destinations).toEqual([]);
    expect(stale.offAvailable).toBe(false);
    // Bar without a bar entry move cannot be selected either.
    const staleBar = computeHighlights([mv(P(1), P(4))], BAR, 'white', true);
    expect(staleBar.barSelected).toBe(false);
    expect(staleBar.destinations).toEqual([]);
  });

  it('reports the mover as offPlayer for the highlighted tray half', () => {
    const blackMoves = [mv(P(24), P(21)), mv(P(24), OFF)];
    const h = computeHighlights(blackMoves, P(24), 'black', true);
    expect(h.offAvailable).toBe(true);
    expect(h.offPlayer).toBe('black');
    expect(h.destinations).toEqual([21]);
  });

  it('sideCount reads signed engine positions', () => {
    expect(sideCount(selectionPosition, 1, 'white')).toBe(2);
    expect(sideCount(selectionPosition, 1, 'black')).toBe(0);
    expect(sideCount(selectionPosition, 4, 'black')).toBe(1);
    expect(sideCount(selectionPosition, 4, 'white')).toBe(0);
    expect(sideCount(selectionPosition, 24, 'black')).toBe(0);
  });
});

describe('manifest/layout edge cases used by the picker', () => {
  it('still picks with a shifted board (manifest override)', () => {
    const wide = buildLayout({
      ...DEFAULT_MANIFEST,
      board: { ...DEFAULT_MANIFEST.board, width: 16, depth: 10, barWidth: 0.9 },
      points: { ...DEFAULT_MANIFEST.points, baseZ: 4.3 },
      stack: { ...DEFAULT_MANIFEST.stack, baseY: 0.34, firstCenterZAbs: 3.86 },
    });
    const c: PickCounts = { points: new Array(24).fill(0), bar: [0, 0], off: [0, 0] };
    for (const p of [1, 6, 12, 13, 19, 24] as const) {
      const { row, col } = pointToColumn(p);
      const sign = row === 'top' ? -1 : 1;
      const hit = resolvePick(
        { origin: [wide.columnsX[col], wide.baseY + 4, sign * 2.2], direction: [0, -1, 0] },
        wide,
        c,
      );
      expect(hit).toEqual({ kind: 'point', point: p });
    }
  });

  it('cameraFor helper matches computePresetPose (sanity of the test rig)', () => {
    const { camera, pose } = cameraFor(layout, 'iso', ASPECT);
    expect(camera.position.x).toBeCloseTo(pose.position[0], 6);
    expect(new Set(pose.position.map((v) => v.toFixed(4))).size).toBeGreaterThan(1);
    const p = computePresetPose('iso', layout, ASPECT);
    expect(p.position).toEqual(pose.position);
  });
});
