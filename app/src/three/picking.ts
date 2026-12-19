/**
 * Analytic hit-testing — NO mesh raycasting (.rules §15).
 *
 * Clicks are resolved with pure math against the scene's known layout:
 *   1. slab (ray/AABB) tests against the frame rails, the bar block, every
 *      occupied checker stack and the off tray;
 *   2. a ray/plane test against the point-plane for the felt, mapped to an
 *      engine point via the manifest's columnsX;
 * nearest hit wins. Because the stacks are real 3D boxes, picking is exact in
 * every camera preset (including the low three-quarter view) without ever
 * touching scene geometry.
 */

import {
  CHECKERS_PER_ROW,
  OFF_SLOTS,
  pointAtBoardXZ,
  pointToColumn,
  pointRowSign,
  type Layout,
} from './layout';
import type { PositionDto } from './types';

export type Vec3T = readonly [number, number, number];

export interface RayLike {
  origin: Vec3T;
  direction: Vec3T;
}

export interface PickCounts {
  /** absolute checker count on points 1..24 */
  points: readonly number[];
  /** [white, black] on the bar */
  bar: readonly [number, number];
  /** [white, black] off the board */
  off: readonly [number, number];
}

export type PickTarget =
  | { kind: 'point'; point: number }
  | { kind: 'bar' }
  | { kind: 'off' }
  /** The wooden frame/rail: not a playable target. */
  | { kind: 'frame' }
  /** Table linen / anything off the board. */
  | { kind: 'table' }
  /** A ray that hits nothing at all (e.g. pointing above the horizon). */
  | { kind: 'none' };

export function countsFromPosition(position: PositionDto): PickCounts {
  return {
    points: position.points.map((v) => Math.abs(v)),
    bar: [Math.abs(position.bar[0] ?? 0), Math.abs(position.bar[1] ?? 0)],
    off: [Math.abs(position.off[0] ?? 0), Math.abs(position.off[1] ?? 0)],
  };
}

/** Ray / axis-aligned box slab test; returns the entry distance or null. */
export function rayBox(
  ray: RayLike,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): number | null {
  const o = ray.origin;
  const d = ray.direction;
  const mins = [minX, minY, minZ];
  const maxs = [maxX, maxY, maxZ];
  let tmin = -Infinity;
  let tmax = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const oi = o[i];
    const di = d[i];
    if (Math.abs(di) < 1e-9) {
      if (oi < mins[i] || oi > maxs[i]) return null;
      continue;
    }
    let t1 = (mins[i] - oi) / di;
    let t2 = (maxs[i] - oi) / di;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (tmax < 0) return null;
  return tmin >= 0 ? tmin : 0;
}

interface Aabb {
  target: PickTarget;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/** Build the static + state-dependent hit boxes. Exported for tests/debug. */
export function pickBoxes(layout: Layout, counts: PickCounts, showOffTray = true): Aabb[] {
  const boxes: Aabb[] = [];
  const { width, depth, baseZ, fieldHalfX, frameTopY, checkerRadius: r, baseY, spacing } = layout;

  // Frame rails (outer ring around the field).
  boxes.push({
    target: { kind: 'frame' },
    minX: -width / 2,
    minY: 0,
    minZ: baseZ,
    maxX: width / 2,
    maxY: frameTopY,
    maxZ: depth / 2,
  });
  boxes.push({
    target: { kind: 'frame' },
    minX: -width / 2,
    minY: 0,
    minZ: -depth / 2,
    maxX: width / 2,
    maxY: frameTopY,
    maxZ: -baseZ,
  });
  boxes.push({
    target: { kind: 'frame' },
    minX: -width / 2,
    minY: 0,
    minZ: -baseZ,
    maxX: -fieldHalfX,
    maxY: frameTopY,
    maxZ: baseZ,
  });
  boxes.push({
    target: { kind: 'frame' },
    minX: fieldHalfX,
    minY: 0,
    minZ: -baseZ,
    maxX: width / 2,
    maxY: frameTopY,
    maxZ: baseZ,
  });

  // Bar block (covers its checkers too).
  const barLayers = Math.ceil(
    Math.max(counts.bar[0] ?? 0, counts.bar[1] ?? 0) / CHECKERS_PER_ROW,
  );
  boxes.push({
    target: { kind: 'bar' },
    minX: -layout.barHalfWidth,
    minY: 0,
    minZ: -layout.barZ,
    maxX: layout.barHalfWidth,
    maxY: layout.barBaseY + barLayers * layout.checkerHeight + 0.004,
    maxZ: layout.barZ,
  });

  // Occupied point stacks.
  for (let p = 1; p <= 24; p += 1) {
    const n = Math.max(0, Math.trunc(counts.points[p - 1] ?? 0));
    if (n === 0) continue;
    const { col } = pointToColumn(p);
    const sign = pointRowSign(p);
    const cx = layout.columnsX[col];
    const used = Math.min(n, CHECKERS_PER_ROW);
    const layers = Math.ceil(n / CHECKERS_PER_ROW);
    const zFirst = sign * layout.firstCenterZAbs;
    const zLast = sign * (layout.firstCenterZAbs - (used - 1) * spacing);
    boxes.push({
      target: { kind: 'point', point: p },
      minX: cx - r,
      minY: baseY,
      minZ: Math.min(zFirst, zLast) - r,
      maxX: cx + r,
      maxY: baseY + layers * layout.checkerHeight + 0.002,
      maxZ: Math.max(zFirst, zLast) + r,
    });
  }

  // Off rack (including its checker piles). The rack is hidden while nothing
  // is off and no bear-off is highlighted, so it must not swallow rail clicks.
  if (showOffTray) {
    const offLayers = Math.ceil(
      Math.max(counts.off[0] ?? 0, counts.off[1] ?? 0) / OFF_SLOTS,
    );
    boxes.push({
      target: { kind: 'off' },
      minX: layout.off.x0,
      minY: layout.off.baseY,
      minZ: layout.off.z0,
      maxX: layout.off.x1,
      maxY: layout.off.topY + offLayers * layout.checkerHeight + 0.004,
      maxZ: layout.off.z1,
    });
  }

  return boxes;
}

/**
 * Resolve a world-space ray (origin + normalised direction) to a board target.
 * `counts` are absolute per-location checker counts (see countsFromPosition).
 */
export function resolvePick(
  ray: RayLike,
  layout: Layout,
  counts: PickCounts,
  showOffTray = true,
): PickTarget {
  const o = ray.origin;
  const d = ray.direction;
  let bestT = Infinity;
  let best: PickTarget | null = null;

  const consider = (t: number | null, target: PickTarget): void => {
    if (t !== null && t > 1e-6 && t < bestT) {
      bestT = t;
      best = target;
    }
  };

  for (const box of pickBoxes(layout, counts, showOffTray)) {
    consider(
      rayBox(ray, box.minX, box.minY, box.minZ, box.maxX, box.maxY, box.maxZ),
      box.target,
    );
  }

  // Point plane: the raised point plates (felt is 18mm lower; irrelevant here).
  const dy = d[1];
  if (dy < -1e-6) {
    const t = (layout.baseY - o[1]) / dy;
    if (t > 1e-6) {
      const hx = o[0] + d[0] * t;
      const hz = o[2] + d[2] * t;
      if (Math.abs(hx) <= layout.fieldHalfX && Math.abs(hz) <= layout.baseZ) {
        if (Math.abs(hx) <= layout.barHalfWidth) {
          consider(t, { kind: 'bar' });
        } else {
          const point = pointAtBoardXZ(layout, hx, hz);
          if (point !== null) consider(t, { kind: 'point', point });
        }
      }
    }
  }

  if (best !== null) return best;
  return dy < -1e-6 ? { kind: 'table' } : { kind: 'none' };
}
