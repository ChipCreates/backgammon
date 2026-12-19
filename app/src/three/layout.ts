/**
 * Pure board layout / camera-fit math for the Tavla 3D scene.
 *
 * Everything here is deterministic and Node-safe (no DOM, no WebGL): the
 * renderer, the math picker and the unit tests all share these helpers so the
 * visual board, the rules' point numbering and hit-testing cannot drift apart.
 *
 * Coordinate conventions (docs/3d-art-direction.md §3):
 *   Y up, board centred on the origin, long axis X, depth Z, camera from +Z.
 *   TOP row (far, -Z):    points 13..18 | 19..24  → columns 0..5 | 6..11
 *   BOTTOM row (near,+Z): points 12..7  |  6..1   → columns 0..5 | 6..11
 */

import type { SceneManifest } from './manifest';

export type Row = 'top' | 'bottom';
export type PresetName = 'iso' | 'top' | 'low';

/** Checkers shown in a single row before a second layer starts. */
export const CHECKERS_PER_ROW = 5;
/** Off-tray capacity: 5 pile slots × 3 checkers. */
export const OFF_SLOTS = 5;
export const OFF_PER_SLOT = 3;

export interface OffTrayLayout {
  x0: number;
  x1: number;
  xCenter: number;
  z0: number;
  z1: number;
  /** Surface the tray sits on (the right frame rail top). */
  baseY: number;
  /** Tray top = where off checkers rest. */
  topY: number;
  /** World Z of the five pile slots per player (white = +Z home, black = -Z). */
  slotZ: { white: number[]; black: number[] };
}

export interface Layout {
  width: number;
  depth: number;
  frameTopY: number;
  feltY: number;
  barTopY: number;
  barWidth: number;
  /** Rail thickness in X / Z (derived; the manifest gives the field extents). */
  rail: number;
  /** Half extents of the inner field (X) and of the point run (Z). */
  fieldHalfX: number;
  baseZ: number;
  tipZ: number;
  baseWidth: number;
  /** Raised point-plate height (checkers rest here on points). */
  pointTopY: number;
  columnsX: number[];
  colPitch: number;
  honey: ReadonlySet<number>;
  checkerRadius: number;
  checkerHeight: number;
  firstCenterZAbs: number;
  spacing: number;
  /** Checker rest heights. */
  baseY: number;
  barBaseY: number;
  barHalfWidth: number;
  barZ: number;
  off: OffTrayLayout;
  dieSize: number;
  cubeSize: number;
  diceSlots: { x: number; z: number }[];
  cubeBarPos: [number, number, number];
  cubeRailPos: [number, number, number];
  /** Camera frame the board (plus off tray) is fitted into. */
  fit: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
    targetX: number;
    targetY: number;
  };
}

export interface StackSlot {
  x: number;
  y: number;
  z: number;
  layer: number;
  slot: number;
}

/** Build the scene layout from a normalised manifest. */
export function buildLayout(manifest: SceneManifest): Layout {
  const { board, points, stack } = manifest;
  const { width, depth, frameTopY, feltY, barTopY, barWidth } = board;
  const rail = Math.max(0.05, depth / 2 - points.baseZ);
  const fieldHalfX = width / 2 - rail;
  const columnsX = points.columnsX.slice();

  const checkerRadius = stack.checkerRadius;
  const checkerHeight = stack.checkerHeight;
  const allCols = columnsX.slice().sort((a, b) => a - b);
  const colPitch =
    allCols.length > 1 ? (allCols[allCols.length - 1] - allCols[0]) / (allCols.length - 1) : 1;

  // Off rack: a compact, shallow walnut tray inlaid on the right frame rail,
  // with five pile slots per player (white over the +Z home half, black over the
  // -Z home half). It is only shown when checkers are off (or bear-off is being
  // highlighted), so the empty board has no blank plank beside it, and it stays
  // inside the board's camera frame.
  const pitch = Math.max(manifest.stack.spacing + 0.025, 2 * checkerRadius + 0.06);
  const firstSlotZ = 0.62;
  const whiteSlots = Array.from({ length: OFF_SLOTS }, (_, k) => firstSlotZ + k * pitch);
  const blackSlots = whiteSlots.map((z) => -z);
  const trayHalfZ = firstSlotZ + (OFF_SLOTS - 1) * pitch + checkerRadius + 0.07;
  const trayWidth = 2 * checkerRadius + 0.2;
  const trayX1 = width / 2 + 0.3;
  const trayX0 = trayX1 - trayWidth;
  const trayBaseY = frameTopY;
  const trayTopY = frameTopY + 0.1;

  // Rest slots sit in the open centre of the right half (between the point
  // tips) so the two dice read clearly at every camera preset.
  const diceSlots = [
    { x: barWidth / 2 + 2.05, z: -0.07 },
    { x: barWidth / 2 + 2.75, z: 0.05 },
  ];

  const cubeBarPos: [number, number, number] = [0, stack.barBaseY + manifest.cube.size / 2 + 0.002, 0];
  // The cube's bar-conflict fallback parks on the left rail (the off rack uses
  // the right rail).
  const cubeRailPos: [number, number, number] = [
    -(width / 2 - rail / 2),
    frameTopY + manifest.cube.size / 2 + 0.002,
    0,
  ];

  // Camera fit frame: the board only, centred on the origin. The off rack sits
  // inside the board's frame, and the tray is hidden entirely when empty, so
  // the board is always the hero at ~90–92% usable width.
  const fit = {
    minX: -width / 2 - 0.02,
    maxX: width / 2 + 0.02,
    minY: 0,
    maxY: 0.9,
    minZ: -depth / 2 - 0.02,
    maxZ: depth / 2 + 0.02,
    targetX: 0,
    targetY: 0.36,
  };

  return {
    width,
    depth,
    frameTopY,
    feltY,
    barTopY,
    barWidth,
    rail,
    fieldHalfX,
    baseZ: points.baseZ,
    tipZ: points.tipZ,
    baseWidth: points.baseWidth,
    pointTopY: points.topY,
    columnsX,
    colPitch,
    honey: new Set(points.honey),
    checkerRadius,
    checkerHeight,
    firstCenterZAbs: stack.firstCenterZAbs,
    spacing: stack.spacing,
    baseY: stack.baseY,
    barBaseY: stack.barBaseY,
    barHalfWidth: barWidth / 2,
    barZ: points.baseZ,
    off: {
      x0: trayX0,
      x1: trayX1,
      xCenter: (trayX0 + trayX1) / 2,
      z0: -trayHalfZ,
      z1: trayHalfZ,
      baseY: trayBaseY,
      topY: trayTopY,
      slotZ: { white: whiteSlots, black: blackSlots },
    },
    dieSize: manifest.die.size,
    cubeSize: manifest.cube.size,
    diceSlots,
    cubeBarPos,
    cubeRailPos,
    fit,
  };
}

/* ------------------------------------------------------------------ */
/* Point ↔ visual column mapping (engine numbering is authoritative)  */
/* ------------------------------------------------------------------ */

/**
 * Engine point (1..24) → visual row + column (0..11, left→right).
 * Top row is far (-Z): 13..24 → columns 0..11.
 * Bottom row is near (+Z): 12..1 → columns 0..11.
 */
export function pointToColumn(point: number): { row: Row; col: number } {
  if (!Number.isInteger(point) || point < 1 || point > 24) {
    throw new RangeError(`point out of range: ${point}`);
  }
  if (point >= 13) return { row: 'top', col: point - 13 };
  return { row: 'bottom', col: 12 - point };
}

/** Visual row + column → engine point (1..24). Inverse of pointToColumn. */
export function columnToPoint(row: Row, col: number): number {
  if (!Number.isInteger(col) || col < 0 || col > 11) {
    throw new RangeError(`column out of range: ${col}`);
  }
  return row === 'top' ? col + 13 : 12 - col;
}

/** Row sign: top row is at -Z (sign -1), bottom row at +Z (sign +1). */
export function pointRowSign(point: number): -1 | 1 {
  return point >= 13 ? -1 : 1;
}

export function isHoneyPoint(layout: Layout, point: number): boolean {
  return layout.honey.has(point);
}

/** True when the point is visually in the top (far) row. */
export function isTopRowPoint(point: number): boolean {
  return point >= 13;
}

/**
 * Map a position on the felt (x,z) to the engine point under it. Used for the
 * analytic felt-plane fallback and for tests. Returns null outside the field or
 * over the bar.
 */
export function pointAtBoardXZ(layout: Layout, x: number, z: number): number | null {
  if (Math.abs(x) > layout.fieldHalfX + 1e-6) return null;
  if (Math.abs(z) > layout.baseZ + 1e-6) return null;
  if (Math.abs(x) <= layout.barWidth / 2) return null;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < layout.columnsX.length; i += 1) {
    const d = Math.abs(layout.columnsX[i] - x);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return columnToPoint(z < 0 ? 'top' : 'bottom', best);
}

/* ------------------------------------------------------------------ */
/* Stack placement                                                     */
/* ------------------------------------------------------------------ */

/** Positions for `count` checkers on a point (outer field edge → centre). */
export function pointStackPositions(layout: Layout, point: number, count: number): StackSlot[] {
  const n = Math.max(0, Math.min(15, Math.trunc(count)));
  const { row, col } = pointToColumn(point);
  const sign = row === 'top' ? -1 : 1;
  const x = layout.columnsX[col];
  const out: StackSlot[] = [];
  for (let i = 0; i < n; i += 1) {
    const layer = Math.floor(i / CHECKERS_PER_ROW);
    const slot = i % CHECKERS_PER_ROW;
    out.push({
      x,
      y: layout.baseY + layer * layout.checkerHeight,
      z: sign * (layout.firstCenterZAbs - slot * layout.spacing),
      layer,
      slot,
    });
  }
  return out;
}

/**
 * Positions for bar checkers: white from the far (-Z) end, black from the near
 * (+Z) end, single file on x=0, five per layer.
 */
export function barStackPositions(
  layout: Layout,
  player: 'white' | 'black',
  count: number,
): StackSlot[] {
  const n = Math.max(0, Math.min(15, Math.trunc(count)));
  const sign = player === 'white' ? -1 : 1;
  const out: StackSlot[] = [];
  for (let i = 0; i < n; i += 1) {
    const layer = Math.floor(i / CHECKERS_PER_ROW);
    const slot = i % CHECKERS_PER_ROW;
    out.push({
      x: 0,
      y: layout.barBaseY + layer * layout.checkerHeight,
      z: sign * (layout.firstCenterZAbs - slot * layout.spacing),
      layer,
      slot,
    });
  }
  return out;
}

/**
 * Positions for off checkers: stacked into up to five piles per player on the
 * off tray (white on the +Z half, black on the -Z half).
 */
export function offStackPositions(
  layout: Layout,
  player: 'white' | 'black',
  count: number,
): StackSlot[] {
  const n = Math.max(0, Math.min(15, Math.trunc(count)));
  const zs = layout.off.slotZ[player];
  const out: StackSlot[] = [];
  for (let i = 0; i < n; i += 1) {
    const layer = Math.floor(i / OFF_SLOTS);
    const slot = i % OFF_SLOTS;
    out.push({
      x: layout.off.xCenter,
      y: layout.off.topY + layer * layout.checkerHeight,
      z: zs[slot],
      layer,
      slot,
    });
  }
  return out;
}

/**
 * Where a checker would come to rest on `point` given `ownCount` friendly
 * checkers already there (0..15). Returns the top of the landing spot — used
 * for destination rings and hover feedback.
 */
export function landingSpot(
  layout: Layout,
  point: number,
  ownCount: number,
): { x: number; y: number; z: number } {
  const n = Math.max(0, Math.min(14, Math.trunc(ownCount)));
  const { row, col } = pointToColumn(point);
  const sign = row === 'top' ? -1 : 1;
  const layer = Math.floor(n / CHECKERS_PER_ROW);
  const slot = n % CHECKERS_PER_ROW;
  return {
    x: layout.columnsX[col],
    y: layout.baseY + layer * layout.checkerHeight + 0.012,
    z: sign * (layout.firstCenterZAbs - slot * layout.spacing),
  };
}

/**
 * Ring centre for the top of a source stack (outer-most slot of the top layer),
 * so a selection ring sits on the checkers rather than under them.
 */
export function stackTopSpot(
  layout: Layout,
  point: number,
  count: number,
): { x: number; y: number; z: number } {
  const n = Math.max(1, Math.min(15, Math.trunc(count)));
  const { row, col } = pointToColumn(point);
  const sign = row === 'top' ? -1 : 1;
  const layers = Math.ceil(n / CHECKERS_PER_ROW);
  return {
    x: layout.columnsX[col],
    y: layout.baseY + layers * layout.checkerHeight + 0.02,
    z: sign * layout.firstCenterZAbs,
  };
}

/** Ring centre for the top of a bar stack (white far, black near). */
export function barTopSpot(
  layout: Layout,
  player: 'white' | 'black',
  count: number,
): { x: number; y: number; z: number } {
  const n = Math.max(1, Math.min(15, Math.trunc(count)));
  const sign = player === 'white' ? -1 : 1;
  const layers = Math.ceil(n / CHECKERS_PER_ROW);
  return {
    x: 0,
    y: layout.barBaseY + layers * layout.checkerHeight + 0.02,
    z: sign * layout.firstCenterZAbs,
  };
}

/**
 * The doubling cube stays at bar centre unless bar checkers would collide with
 * it; then it parks on the right frame rail. Returns true when it must move.
 */
export function cubeNeedsRail(
  layout: Layout,
  bar: readonly [number, number] | readonly number[],
): boolean {
  const halfCube = layout.cubeSize / 2 + 0.03;
  for (const count of [bar[0] ?? 0, bar[1] ?? 0]) {
    const n = Math.max(0, Math.min(15, Math.trunc(count)));
    if (n === 0) continue;
    const used = Math.min(n, CHECKERS_PER_ROW);
    const nearestEdge = layout.firstCenterZAbs - (used - 1) * layout.spacing - layout.checkerRadius;
    if (nearestEdge < halfCube) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Camera presets and fitting                                          */
/* ------------------------------------------------------------------ */

export interface PresetPose {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  distance: number;
}

const DEG = Math.PI / 180;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Camera direction for a preset. Narrow/portrait stages steepen the view so the
 * board's projected width stays the hero; wide stages keep the 3/4 hero look.
 * The returned vector points from the target toward the camera.
 */
export function presetDirection(preset: PresetName, aspect: number): [number, number, number] {
  const wide = smoothstep(0.8, 1.25, aspect);
  if (preset === 'top') {
    const phi = 0.05; // a hair off vertical so OrbitControls' polar angle is well-defined
    return [0, Math.cos(phi), Math.sin(phi)];
  }
  if (preset === 'low') {
    // Not lower than ~34°: with the frame rail at 0.72 and a single checker
    // topping out at ~0.47, anything flatter hides the near row behind the rail
    // (and would make its checkers unclickable).
    const elev = lerp(41, 34, wide) * DEG;
    const az = lerp(5, 11, wide) * DEG;
    return [Math.sin(az) * Math.cos(elev), Math.sin(elev), Math.cos(az) * Math.cos(elev)];
  }
  // iso: a high three-quarter. Steeper on narrow stages so the board fills the
  // stage height instead of sitting in a thin band.
  const elev = lerp(57, 44, wide) * DEG;
  const az = lerp(3, 8, wide) * DEG;
  return [Math.sin(az) * Math.cos(elev), Math.sin(elev), Math.cos(az) * Math.cos(elev)];
}

const PRESET_FOV: Record<PresetName, number> = { iso: 34, top: 30, low: 38 };
const FIT_MARGIN = 0.95;

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot3(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Compute the camera pose that frames the fit box (board + off tray) for a
 * preset at the given viewport aspect. Pure math: project every corner with
 * the same basis `lookAt` uses and pick the distance so all corners land inside
 * the viewport with the fit margin.
 */
export function computePresetPose(
  preset: PresetName,
  layout: Layout,
  aspect: number,
): PresetPose {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.05 ? aspect : 1;
  const dir = normalize3(presetDirection(preset, safeAspect));
  const fov = PRESET_FOV[preset];
  const halfTanV = Math.tan((fov * DEG) / 2);
  const halfTanH = halfTanV * safeAspect;

  const target: [number, number, number] = [layout.fit.targetX, layout.fit.targetY, 0];
  const forward: [number, number, number] = [-dir[0], -dir[1], -dir[2]];
  // lookAt basis: right = normalize(cross(forward, worldUp)); up = cross(right, forward)
  const right = normalize3(cross3(forward, [0, 1, 0]));
  const up = cross3(right, forward);

  const xs = [layout.fit.minX, layout.fit.maxX];
  const ys = [layout.fit.minY, layout.fit.maxY];
  const zs = [layout.fit.minZ, layout.fit.maxZ];

  let D = 0;
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        const rel: [number, number, number] = [x - target[0], y - target[1], z - target[2]];
        const d = dot3(rel, dir); // + toward the camera
        const h = Math.abs(dot3(rel, right));
        const v = Math.abs(dot3(rel, up));
        D = Math.max(D, d + h / (halfTanH * FIT_MARGIN), d + v / (halfTanV * FIT_MARGIN));
      }
    }
  }
  D = Math.max(D + 0.35, 3);

  return {
    position: [target[0] + dir[0] * D, target[1] + dir[1] * D, target[2] + dir[2] * D],
    target,
    fov,
    distance: D,
  };
}

/**
 * Normalised device coordinates of a fit-box corner for a pose, used by tests
 * and by debug tooling to confirm framing.
 */
export function projectPointForPose(
  pose: PresetPose,
  aspect: number,
  point: [number, number, number],
): [number, number] {
  const dir = normalize3([
    pose.position[0] - pose.target[0],
    pose.position[1] - pose.target[1],
    pose.position[2] - pose.target[2],
  ]);
  const forward: [number, number, number] = [-dir[0], -dir[1], -dir[2]];
  const right = normalize3(cross3(forward, [0, 1, 0]));
  const up = cross3(right, forward);
  const rel: [number, number, number] = [
    point[0] - pose.target[0],
    point[1] - pose.target[1],
    point[2] - pose.target[2],
  ];
  const depth = pose.distance - dot3(rel, dir);
  const halfTanV = Math.tan((pose.fov * DEG) / 2);
  const halfTanH = halfTanV * aspect;
  return [dot3(rel, right) / (depth * halfTanH), dot3(rel, up) / (depth * halfTanV)];
}

/** Fit corners of the camera frame, exposed for tests. */
export function fitCorners(layout: Layout): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const x of [layout.fit.minX, layout.fit.maxX]) {
    for (const y of [layout.fit.minY, layout.fit.maxY]) {
      for (const z of [layout.fit.minZ, layout.fit.maxZ]) out.push([x, y, z]);
    }
  }
  return out;
}
