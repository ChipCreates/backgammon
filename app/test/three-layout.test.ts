import { describe, expect, it } from 'vitest';
import {
  buildLayout,
  barStackPositions,
  barTopSpot,
  columnToPoint,
  computePresetPose,
  cubeNeedsRail,
  fitCorners,
  landingSpot,
  offStackPositions,
  pointAtBoardXZ,
  pointRowSign,
  pointStackPositions,
  pointToColumn,
  presetDirection,
  projectPointForPose,
  stackTopSpot,
} from '../src/three/layout';
import { DEFAULT_MANIFEST, defaultColumnsX, normalizeManifest } from '../src/three/manifest';
import { basePosition, makeLayout } from './three-helpers';

const layout = makeLayout();

describe('point ↔ column mapping (engine numbering)', () => {
  it('maps every engine point to the documented visual column', () => {
    // TOP ROW (far, -Z): 13..18 → 0..5, 19..24 → 6..11
    for (let p = 13; p <= 24; p += 1) {
      expect(pointToColumn(p)).toEqual({ row: 'top', col: p - 13 });
    }
    // BOTTOM ROW (near, +Z): 12..7 → 0..5, 6..1 → 6..11
    for (let p = 1; p <= 12; p += 1) {
      expect(pointToColumn(p)).toEqual({ row: 'bottom', col: 12 - p });
    }
    // Spot checks from the art-direction table.
    expect(pointToColumn(1)).toEqual({ row: 'bottom', col: 11 });
    expect(pointToColumn(6)).toEqual({ row: 'bottom', col: 6 });
    expect(pointToColumn(7)).toEqual({ row: 'bottom', col: 5 });
    expect(pointToColumn(12)).toEqual({ row: 'bottom', col: 0 });
    expect(pointToColumn(13)).toEqual({ row: 'top', col: 0 });
    expect(pointToColumn(18)).toEqual({ row: 'top', col: 5 });
    expect(pointToColumn(19)).toEqual({ row: 'top', col: 6 });
    expect(pointToColumn(24)).toEqual({ row: 'top', col: 11 });
  });

  it('round-trips point → column → point for all 24 points', () => {
    for (let p = 1; p <= 24; p += 1) {
      const { row, col } = pointToColumn(p);
      expect(columnToPoint(row, col)).toBe(p);
    }
  });

  it('rejects out-of-range points and columns', () => {
    expect(() => pointToColumn(0)).toThrow(RangeError);
    expect(() => pointToColumn(25)).toThrow(RangeError);
    expect(() => pointToColumn(1.5)).toThrow(RangeError);
    expect(() => columnToPoint('top', 12)).toThrow(RangeError);
    expect(() => columnToPoint('bottom', -1)).toThrow(RangeError);
  });

  it('prefers the documented row: 13..24 top (-Z), 1..12 bottom (+Z)', () => {
    for (let p = 1; p <= 12; p += 1) expect(pointRowSign(p)).toBe(1);
    for (let p = 13; p <= 24; p += 1) expect(pointRowSign(p)).toBe(-1);
  });

  it('maps board (x,z) to the nearest point and rejects the bar/outside', () => {
    for (let p = 1; p <= 24; p += 1) {
      const { row, col } = pointToColumn(p);
      const z = row === 'top' ? -2.4 : 2.4;
      expect(pointAtBoardXZ(layout, layout.columnsX[col], z)).toBe(p);
    }
    // Bar strip and the frame beyond the field are not points.
    expect(pointAtBoardXZ(layout, 0, 2)).toBeNull();
    expect(pointAtBoardXZ(layout, 0, -4.0)).toBeNull();
    expect(pointAtBoardXZ(layout, layout.fieldHalfX + 0.1, 2)).toBeNull();
    expect(pointAtBoardXZ(layout, 1.0, layout.baseZ + 0.1)).toBeNull();
    // Just to the right of the bar belongs to the first right-half column.
    expect(pointAtBoardXZ(layout, 0.6, 2)).toBe(6);
    expect(pointAtBoardXZ(layout, 0.6, -2)).toBe(19);
    expect(pointAtBoardXZ(layout, -0.6, 2)).toBe(7);
    expect(pointAtBoardXZ(layout, -0.6, -2)).toBe(18);
  });
});

describe('default manifest + layout', () => {
  it('uses the documented 14 × 9.6 footprint and 12 left→right columns', () => {
    expect(DEFAULT_MANIFEST.board).toMatchObject({
      width: 14,
      depth: 9.6,
      feltY: 0.3,
      frameTopY: 0.72,
      barTopY: 0.58,
      barWidth: 0.86,
    });
    expect(DEFAULT_MANIFEST.points.baseZ).toBe(4.15);
    expect(DEFAULT_MANIFEST.points.tipZ).toBe(0.26);
    expect(layout.columnsX).toHaveLength(12);
    expect(layout.columnsX).toEqual(defaultColumnsX());
    for (let i = 1; i < 12; i += 1) expect(layout.columnsX[i]).toBeGreaterThan(layout.columnsX[i - 1]);
    // Symmetric about the bar, outside the bar strip.
    expect(layout.columnsX[0]).toBeCloseTo(-layout.columnsX[11], 9);
    expect(layout.columnsX[5]).toBeLessThan(-layout.barHalfWidth);
    expect(layout.columnsX[6]).toBeGreaterThan(layout.barHalfWidth);
    expect(layout.fieldHalfX).toBeCloseTo(6.35, 9);
    expect(layout.fieldHalfX).toBeLessThan(layout.columnsX[11] + layout.baseWidth / 2 + 0.1);
  });

  it('derives the stack defaults from the manifest values', () => {
    expect(layout.firstCenterZAbs).toBeCloseTo(3.71, 9);
    expect(layout.spacing).toBeCloseTo(0.755, 9);
    expect(layout.baseY).toBeCloseTo(0.318, 9);
    expect(layout.barBaseY).toBeCloseTo(0.58, 9);
    expect(layout.honey.has(1)).toBe(true);
    expect(layout.honey.has(2)).toBe(false);
  });

  it('honours manifest overrides and tolerates extra/unknown keys', () => {
    const m = normalizeManifest({
      board: { width: 15, depth: 10, frameTopY: 0.8, feltY: 0.32, barTopY: 0.6, barWidth: 0.9, future: 1 },
      points: { columnsX: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], honey: [2, 4], extra: true },
      stack: { checkerRadius: 0.34, checkerHeight: 0.18, firstCenterZAbs: 3.5, spacing: 0.72 },
      die: { size: 0.52, faceNormals: { '1': [0, 0, 1] } },
      cube: { size: 0.6, faceNormals: { '64': [0, 0, 1], '2': [0, 0, -1] } },
      materials: { FrameWalnut: { albedo: 'textures/walnut.webp', roughness: 0.4 } },
      unknownSection: { whatever: true },
    });
    const l = buildLayout(m);
    expect(l.width).toBe(15);
    expect(l.columnsX).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(l.checkerRadius).toBe(0.34);
    expect(l.firstCenterZAbs).toBe(3.5);
    expect(l.spacing).toBe(0.72);
    expect(l.honey.has(2)).toBe(true);
    expect(l.honey.has(1)).toBe(false);
    // Unspecified die faces keep their defaults; the supplied one is normalised.
    expect(m.die.faceNormals['1']).toEqual([0, 0, 1]);
    expect(m.die.faceNormals['6']).toEqual([0, -1, 0]);
    expect(m.cube.faceNormals['64']).toEqual([0, 0, 1]);
    expect(m.cube.faceNormals['4']).toEqual([1, 0, 0]);
    expect(m.materials.FrameWalnut.albedo).toBe('textures/walnut.webp');
    expect(m.materials.EmeraldFelt.albedo).toContain('playing_surface');
  });

  it('a missing manifest goes fully procedural (no assumed texture files)', () => {
    const m = normalizeManifest(null);
    expect(m.hasManifest).toBe(false);
    expect(m.materials.FrameWalnut).toBeUndefined();
    expect(m.die.faceNormals['1']).toEqual([0, 1, 0]);
  });
});

describe('checker stack placement', () => {
  it('starts at the outer field edge and marches toward the centre', () => {
    const top = pointStackPositions(layout, 13, 5);
    expect(top).toHaveLength(5);
    expect(top[0].x).toBe(layout.columnsX[0]);
    expect(top[0].z).toBeCloseTo(-3.71, 9);
    expect(top[4].z).toBeCloseTo(-3.71 + 4 * 0.755, 9);
    expect(top.every((s, i) => s.z === top[0].z + i * 0.755)).toBe(true);
    expect(top.every((s) => s.y === layout.baseY && s.layer === 0)).toBe(true);
    // The fifth checker still sits inside the point's painted tip.
    expect(Math.abs(top[4].z) - layout.checkerRadius).toBeGreaterThanOrEqual(layout.tipZ);

    const bottom = pointStackPositions(layout, 1, 5);
    expect(bottom[0].x).toBe(layout.columnsX[11]);
    expect(bottom[0].z).toBeCloseTo(3.71, 9);
    expect(bottom[4].z).toBeCloseTo(0.69, 9);
  });

  it('keeps >5 checkers on the point by layering, never leaving the point', () => {
    const six = pointStackPositions(layout, 6, 6);
    expect(six).toHaveLength(6);
    expect(six[5].layer).toBe(1);
    expect(six[5].slot).toBe(0);
    expect(six[5].z).toBeCloseTo(six[0].z, 9);
    expect(six[5].y).toBeCloseTo(layout.baseY + layout.checkerHeight, 9);

    const fifteen = pointStackPositions(layout, 19, 15);
    expect(fifteen).toHaveLength(15);
    expect(Math.max(...fifteen.map((s) => s.layer))).toBe(2);
    for (const s of fifteen) {
      expect(Math.abs(s.z)).toBeLessThanOrEqual(layout.baseZ);
      expect(Math.abs(s.z) - layout.checkerRadius).toBeGreaterThanOrEqual(layout.tipZ - 1e-9);
      // Same column throughout, on the far row.
      expect(s.x).toBe(layout.columnsX[6]);
      expect(s.z).toBeLessThan(0);
    }
    expect(pointStackPositions(layout, 4, 99)).toHaveLength(15);
    expect(pointStackPositions(layout, 4, 0)).toHaveLength(0);
  });

  it('honey points are the odd engine numbers by default', () => {
    for (let p = 1; p <= 24; p += 1) expect(layout.honey.has(p)).toBe(p % 2 === 1);
  });
});

describe('bar / off / landing helpers', () => {
  it('places white from the far (-Z) end and black from the near (+Z) end, single file', () => {
    const white = barStackPositions(layout, 'white', 5);
    const black = barStackPositions(layout, 'black', 5);
    expect(white[0]).toMatchObject({ x: 0, y: layout.barBaseY });
    expect(white[0].z).toBeCloseTo(-3.71, 9);
    expect(white[4].z).toBeCloseTo(-0.69, 9);
    expect(black[0].z).toBeCloseTo(3.71, 9);
    expect(black[4].z).toBeCloseTo(0.69, 9);
    // Colours never collide: their closest edges leave a gap at the centre.
    expect(white[4].z + layout.checkerRadius).toBeLessThan(black[4].z - layout.checkerRadius);
    // 15 on the bar uses a second/third layer at the same z slots.
    const fifteen = barStackPositions(layout, 'black', 15);
    expect(fifteen).toHaveLength(15);
    expect(Math.max(...fifteen.map((s) => s.layer))).toBe(2);
    expect(fifteen.every((s) => s.x === 0)).toBe(true);
    expect(fifteen[10].z).toBeCloseTo(3.71, 9);
  });

  it('keeps the cube on the bar with these dimensions and moves it to the rail on conflict', () => {
    expect(cubeNeedsRail(layout, [0, 0])).toBe(false);
    expect(cubeNeedsRail(layout, [5, 5])).toBe(false);
    expect(cubeNeedsRail(layout, [15, 15])).toBe(false);
    // A fatter checker makes the fifth bar checker crowd the cube footprint.
    const crowded = { ...layout, checkerRadius: 0.41 };
    expect(cubeNeedsRail(crowded, [5, 0])).toBe(true);
    expect(cubeNeedsRail(crowded, [4, 0])).toBe(false);
    expect(cubeNeedsRail(crowded, [0, 0])).toBe(false);
  });

  it('stacks off checkers into five piles per player on the tray', () => {
    const white = offStackPositions(layout, 'white', 6);
    expect(white).toHaveLength(6);
    expect(white[0]).toMatchObject({ x: layout.off.xCenter, layer: 0, slot: 0 });
    expect(white[0].y).toBeCloseTo(layout.off.topY, 9);
    expect(white[0].z).toBeGreaterThan(0);
    expect(white[5].layer).toBe(1);
    expect(white[5].slot).toBe(0);
    expect(white[5].y).toBeCloseTo(layout.off.topY + layout.checkerHeight, 9);
    const black = offStackPositions(layout, 'black', 15);
    expect(black).toHaveLength(15);
    expect(black.every((s) => s.z < 0)).toBe(true);
    for (const s of black) {
      expect(s.z).toBeGreaterThanOrEqual(layout.off.z0 + layout.checkerRadius);
      expect(s.z).toBeLessThanOrEqual(layout.off.z1 - layout.checkerRadius);
    }
    // White piles occupy the +Z half, black the -Z half, with a gap at the centre.
    const whiteMin = Math.min(...offStackPositions(layout, 'white', 15).map((s) => s.z));
    const blackMax = Math.max(...offStackPositions(layout, 'black', 15).map((s) => s.z));
    expect(blackMax + layout.checkerRadius).toBeLessThan(whiteMin - layout.checkerRadius);
  });

  it('computes landing and stack-top spots', () => {
    const empty = landingSpot(layout, 6, 0);
    expect(empty.z).toBeCloseTo(3.71, 9);
    expect(empty.y).toBeCloseTo(layout.baseY + 0.012, 9);
    const fourth = landingSpot(layout, 6, 4);
    expect(fourth.z).toBeCloseTo(3.71 - 4 * 0.755, 9);
    const sixth = landingSpot(layout, 6, 5);
    expect(sixth.z).toBeCloseTo(3.71, 9);
    expect(sixth.y).toBeCloseTo(layout.baseY + layout.checkerHeight + 0.012, 9);
    const top = stackTopSpot(layout, 24, 2);
    expect(top.x).toBe(layout.columnsX[11]);
    expect(top.z).toBeCloseTo(-3.71, 9);
    expect(top.y).toBeCloseTo(layout.baseY + layout.checkerHeight + 0.02, 9);
    const topSix = stackTopSpot(layout, 24, 6);
    expect(topSix.y).toBeCloseTo(layout.baseY + 2 * layout.checkerHeight + 0.02, 9);
    const barTop = barTopSpot(layout, 'white', 3);
    expect(barTop).toMatchObject({ x: 0 });
    expect(barTop.z).toBeCloseTo(-3.71, 9);
    expect(barTop.y).toBeCloseTo(layout.barBaseY + layout.checkerHeight + 0.02, 9);
  });
});

describe('camera presets and per-aspect framing', () => {
  const aspects = [0.974, 1.35, 1.77, 0.44, 2.2];

  it('fits every fit-box corner inside NDC for all presets and aspect ratios', () => {
    for (const aspect of aspects) {
      for (const preset of ['iso', 'top', 'low'] as const) {
        const pose = computePresetPose(preset, layout, aspect);
        expect(pose.distance).toBeGreaterThan(3);
        expect(pose.position[1]).toBeGreaterThan(2); // never below the table
        for (const corner of fitCorners(layout)) {
          const [nx, ny] = projectPointForPose(pose, aspect, corner);
          expect(Math.abs(nx)).toBeLessThanOrEqual(0.951);
          expect(Math.abs(ny)).toBeLessThanOrEqual(0.951);
        }
      }
    }
  });

  it('uses the whole frame in the limiting dimension (not a tiny board)', () => {
    // Desktop 990×560 stage: width or height should use most of the frame.
    for (const aspect of [1.77, 0.974]) {
      const pose = computePresetPose('iso', layout, aspect);
      let maxX = 0;
      let maxY = 0;
      for (const corner of fitCorners(layout)) {
        const [nx, ny] = projectPointForPose(pose, aspect, corner);
        maxX = Math.max(maxX, Math.abs(nx));
        maxY = Math.max(maxY, Math.abs(ny));
      }
      expect(Math.max(maxX, maxY)).toBeGreaterThan(0.89);
    }
  });

  it('steepens the narrow-stage iso view and keeps the board centre as target', () => {
    const narrow = presetDirection('iso', 0.8);
    const wide = presetDirection('iso', 1.4);
    expect(narrow[1]).toBeGreaterThan(wide[1]);
    expect(narrow[2]).toBeLessThan(wide[2]);
    const top = presetDirection('top', 1.0);
    expect(top[1]).toBeGreaterThan(0.99);
    const low = presetDirection('low', 1.4);
    // Low is lower than iso but high enough to keep the near row above the rail.
    expect(low[1]).toBeLessThan(wide[1]);
    expect(low[1]).toBeGreaterThan(0.45);
    for (const preset of ['iso', 'top', 'low'] as const) {
      for (const aspect of aspects) {
        const pose = computePresetPose(preset, layout, aspect);
        expect(pose.target[0]).toBeCloseTo((layout.fit.minX + layout.fit.maxX) / 2, 9);
        expect(pose.target[1]).toBeCloseTo(layout.fit.targetY, 9);
        expect(pose.target[2]).toBe(0);
      }
    }
  });

  it('never places the top-view camera below the table and stays above the board', () => {
    for (const aspect of aspects) {
      const top = computePresetPose('top', layout, aspect);
      const low = computePresetPose('low', layout, aspect);
      expect(top.position[1]).toBeGreaterThan(low.position[1]);
      expect(top.position[1]).toBeGreaterThanOrEqual(low.target[1] + top.distance * 0.99);
      expect(low.position[1]).toBeGreaterThan(3);
    }
  });

  it('keeps the off rack (on the right rail) inside the frame at every preset/aspect', () => {
    const { off, width, frameTopY } = layout;
    // Four top corners of a max-height (3-layer) pile at the outer slots.
    const topY = off.topY + 3 * layout.checkerHeight;
    const pts: [number, number, number][] = [];
    for (const x of [off.x0, off.x1]) {
      for (const z of [off.z0, off.z1]) pts.push([x, topY, z]);
    }
    for (const aspect of [0.86, 0.974, 1.2, 1.35, 1.6, 1.77]) {
      for (const preset of ['iso', 'top', 'low'] as const) {
        const pose = computePresetPose(preset, layout, aspect);
        for (const p of pts) {
          const [nx, ny] = projectPointForPose(pose, aspect, p);
          // The rack may reach close to the edge, but must not be clipped.
          expect(Math.abs(nx)).toBeLessThanOrEqual(1.0);
          expect(Math.abs(ny)).toBeLessThanOrEqual(1.0);
        }
      }
    }
    expect(off.x1).toBeLessThanOrEqual(width / 2 + 0.35);
    expect(off.baseY).toBeCloseTo(frameTopY, 9);
    expect(off.topY).toBeGreaterThan(off.baseY);
  });

  it('frames the board itself (not the off rack) as the hero, centred at x=0', () => {
    expect(layout.fit.targetX).toBe(0);
    expect(layout.fit.minX).toBeCloseTo(-layout.fit.maxX, 9);
    expect(layout.fit.maxX).toBeLessThan(layout.off.x1);
    for (const aspect of [0.9, 1.2, 1.35, 1.6, 1.77]) {
      for (const preset of ['iso', 'top', 'low'] as const) {
        const pose = computePresetPose(preset, layout, aspect);
        let maxX = 0;
        let maxY = 0;
        for (const corner of fitCorners(layout)) {
          const [nx, ny] = projectPointForPose(pose, aspect, corner);
          maxX = Math.max(maxX, Math.abs(nx));
          maxY = Math.max(maxY, Math.abs(ny));
        }
        // The limiting dimension uses ~93% of the frame.
        expect(Math.max(maxX, maxY)).toBeGreaterThan(0.92);
        expect(Math.max(maxX, maxY)).toBeLessThanOrEqual(0.951);

        // The actual board (14 × 9.6, frame 0..0.72) must be fully inside the
        // frame and stay the hero: ~87–90% of the width in the iso/low hero
        // views, and at least ~76% in the height-limited top view.
        let minBx = Infinity;
        let maxBx = -Infinity;
        let maxBy = 0;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            for (const y of [0, layout.frameTopY]) {
              const [bx, by] = projectPointForPose(pose, aspect, [
                (sx * layout.width) / 2,
                y,
                (sz * layout.depth) / 2,
              ]);
              minBx = Math.min(minBx, bx);
              maxBx = Math.max(maxBx, bx);
              maxBy = Math.max(maxBy, Math.abs(by));
            }
          }
        }
        expect(maxBy).toBeLessThanOrEqual(1.0);
        expect(minBx).toBeGreaterThanOrEqual(-1.0);
        expect(maxBx).toBeLessThanOrEqual(1.0);
        const widthFraction = (maxBx - minBx) / 2;
        if (preset === 'top') {
          expect(widthFraction).toBeGreaterThan(0.72);
        } else {
          expect(widthFraction).toBeGreaterThan(0.84);
        }
        // The board is centred on the origin, so the frame is symmetric.
        expect(Math.abs(minBx + maxBx)).toBeLessThan(0.35);
      }
    }
    // Desktop and tablet stages: the board fills >= 87% of the width in iso.
    for (const aspect of [1.35, 1.6]) {
      const pose = computePresetPose('iso', layout, aspect);
      let minBx = Infinity;
      let maxBx = -Infinity;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const [bx] = projectPointForPose(pose, aspect, [
            (sx * layout.width) / 2,
            0.36,
            (sz * layout.depth) / 2,
          ]);
          minBx = Math.min(minBx, bx);
          maxBx = Math.max(maxBx, bx);
        }
      }
      expect((maxBx - minBx) / 2).toBeGreaterThan(0.86);
    }
  });

  it('framing is deterministic for the same inputs', () => {
    expect(computePresetPose('iso', layout, 1.77)).toEqual(computePresetPose('iso', layout, 1.77));
    // And a layout built from a fresh default manifest is identical.
    expect(buildLayout(DEFAULT_MANIFEST).columnsX).toEqual(layout.columnsX);
  });
});

describe('layout sanity against the initial position', () => {
  it('places 30 checkers without any two sharing a slot', () => {
    const pos = basePosition();
    let total = 0;
    let white = 0;
    let black = 0;
    for (let p = 1; p <= 24; p += 1) {
      const v = pos.points[p - 1];
      total += Math.abs(v);
      white += Math.max(0, v);
      black += Math.max(0, -v);
      const slots = pointStackPositions(layout, p, Math.abs(v));
      const zs = slots.map((s) => s.z.toFixed(4));
      expect(new Set(zs).size).toBe(zs.length);
    }
    expect(total).toBe(30);
    expect(white).toBe(15);
    expect(black).toBe(15);
    // Nobody starts on the bar or off.
    expect(pos.bar).toEqual([0, 0]);
    expect(pos.off).toEqual([0, 0]);
  });
});
