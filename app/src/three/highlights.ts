/**
 * Legal-move highlight kit: additive point fills/outlines, source/selection/
 * destination rings, a bar overlay and a bear-off tray-zone overlay.
 *
 * Purely visual; visibility is driven by `computeHighlights` + the scene's
 * controlled state. Rings sit on top of the checker stacks (sources/selection)
 * or at the landing spot (destinations) so they stay readable even when
 * checkers cover the point veneer.
 */

import * as THREE from 'three';
import { pointToColumn, type Layout } from './layout';

export const HIGHLIGHT_COLORS = {
  primary: 0x8dd6a5,
  accent: 0xe8bb6a,
  hover: 0xf4fff8,
} as const;

interface PulsingMaterial {
  material: THREE.MeshBasicMaterial;
  base: number;
  speed: number;
  phase: number;
  min: number;
}

export interface HighlightKit {
  group: THREE.Group;
  pointFill: THREE.Mesh[];
  pointEdge: THREE.Mesh[];
  pointRing: THREE.Mesh[];
  barFill: THREE.Mesh;
  barRing: THREE.Mesh;
  offFill: THREE.Mesh;
  offEdge: THREE.Mesh;
  hoverRing: THREE.Mesh;
  ringRadius: number;
  materials: {
    fillSource: THREE.MeshBasicMaterial;
    fillDest: THREE.MeshBasicMaterial;
    fillSelected: THREE.MeshBasicMaterial;
    edgeSource: THREE.MeshBasicMaterial;
    edgeDest: THREE.MeshBasicMaterial;
    edgeSelected: THREE.MeshBasicMaterial;
    ringSource: THREE.MeshBasicMaterial;
    ringDest: THREE.MeshBasicMaterial;
    ringSelected: THREE.MeshBasicMaterial;
    ringHover: THREE.MeshBasicMaterial;
    barFillSource: THREE.MeshBasicMaterial;
    barFillSelected: THREE.MeshBasicMaterial;
    offFill: THREE.MeshBasicMaterial;
    offEdge: THREE.MeshBasicMaterial;
  };
  pulsing: PulsingMaterial[];
  dispose(): void;
}

function additive(color: number, opacity: number, side: THREE.Side = THREE.DoubleSide): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
    fog: false,
    side,
  });
}

/** Filled point triangle (slightly inset from the veneer edges). */
function pointFillGeometry(layout: Layout, sign: 1 | -1): THREE.BufferGeometry {
  const halfBase = layout.baseWidth / 2 - 0.05;
  const halfTip = 0.025;
  const zBase = sign * (layout.baseZ - 0.045);
  const zTip = sign * (layout.tipZ + 0.06);
  const bl: [number, number, number] = [-halfBase, 0, zBase];
  const br: [number, number, number] = [halfBase, 0, zBase];
  const tr: [number, number, number] = [halfTip, 0, zTip];
  const tl: [number, number, number] = [-halfTip, 0, zTip];
  const quad = sign > 0 ? [bl, br, tr, tl] : [br, bl, tl, tr];
  const positions: number[] = [];
  for (const v of quad) positions.push(v[0], v[1], v[2]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

/** Soft edge ribbon around the point triangle (additive, XZ plane). */
function pointEdgeGeometry(layout: Layout, sign: 1 | -1): THREE.BufferGeometry {
  const halfBase = layout.baseWidth / 2 - 0.045;
  const zBase = sign * (layout.baseZ - 0.04);
  const zTip = sign * (layout.tipZ + 0.055);
  const hw = 0.022;
  const a: [number, number] = [-halfBase, zBase];
  const b: [number, number] = [halfBase, zBase];
  const t: [number, number] = [0, zTip];
  const edges: [[number, number], [number, number]][] = [
    [a, t],
    [b, t],
    [a, b],
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  let vi = 0;
  for (const [p, q] of edges) {
    const dx = q[0] - p[0];
    const dz = q[1] - p[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * hw;
    const nz = (dx / len) * hw;
    const corners: [number, number][] = [
      [p[0] - nx, p[1] - nz],
      [p[0] + nx, p[1] + nz],
      [q[0] + nx, q[1] + nz],
      [q[0] - nx, q[1] - nz],
    ];
    for (const c of corners) positions.push(c[0], 0, c[1]);
    indices.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
    vi += 4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  return geo;
}

function unitPlane(): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export function buildHighlightKit(layout: Layout): HighlightKit {
  const group = new THREE.Group();
  group.name = 'Highlights';

  const fillSource = additive(HIGHLIGHT_COLORS.primary, 0.1);
  const fillDest = additive(HIGHLIGHT_COLORS.primary, 0.26);
  const fillSelected = additive(HIGHLIGHT_COLORS.accent, 0.2);
  const edgeSource = additive(HIGHLIGHT_COLORS.primary, 0.42);
  const edgeDest = additive(HIGHLIGHT_COLORS.primary, 0.9);
  const edgeSelected = additive(HIGHLIGHT_COLORS.accent, 0.9);
  const ringSource = additive(HIGHLIGHT_COLORS.primary, 0.72);
  const ringDest = additive(HIGHLIGHT_COLORS.primary, 0.95);
  const ringSelected = additive(HIGHLIGHT_COLORS.accent, 0.95);
  const ringHover = additive(HIGHLIGHT_COLORS.hover, 0.55);
  const barFillSource = additive(HIGHLIGHT_COLORS.primary, 0.16);
  const barFillSelected = additive(HIGHLIGHT_COLORS.accent, 0.24);
  const offFill = additive(HIGHLIGHT_COLORS.primary, 0.2);
  const offEdge = additive(HIGHLIGHT_COLORS.primary, 0.7);

  const fillGeo: Record<'-1' | '1', THREE.BufferGeometry> = {
    '-1': pointFillGeometry(layout, -1),
    '1': pointFillGeometry(layout, 1),
  };
  const edgeGeo: Record<'-1' | '1', THREE.BufferGeometry> = {
    '-1': pointEdgeGeometry(layout, -1),
    '1': pointEdgeGeometry(layout, 1),
  };
  const ringGeo = new THREE.RingGeometry(0.84, 1.0, 56);
  ringGeo.rotateX(-Math.PI / 2);

  const pointFill: THREE.Mesh[] = [];
  const pointEdge: THREE.Mesh[] = [];
  const pointRing: THREE.Mesh[] = [];
  const ringRadius = layout.checkerRadius * 1.3;
  const { pointTopY } = layout;

  for (let p = 1; p <= 24; p += 1) {
    const { col } = pointToColumn(p);
    const sign: '-1' | '1' = p >= 13 ? '-1' : '1';
    const cx = layout.columnsX[col];

    const fill = new THREE.Mesh(fillGeo[sign], fillSource);
    fill.position.set(cx, pointTopY + 0.012, 0);
    fill.renderOrder = 2;
    fill.visible = false;
    fill.matrixAutoUpdate = false;
    fill.updateMatrix();
    group.add(fill);

    const edge = new THREE.Mesh(edgeGeo[sign], edgeSource);
    edge.position.set(cx, pointTopY + 0.014, 0);
    edge.renderOrder = 3;
    edge.visible = false;
    edge.matrixAutoUpdate = false;
    edge.updateMatrix();
    group.add(edge);

    const ring = new THREE.Mesh(ringGeo, ringSource);
    ring.scale.setScalar(ringRadius);
    ring.renderOrder = 6;
    ring.visible = false;
    group.add(ring);

    pointFill.push(fill);
    pointEdge.push(edge);
    pointRing.push(ring);
  }

  // Bar overlay + ring.
  const barFill = new THREE.Mesh(unitPlane(), barFillSource);
  barFill.scale.set(layout.barWidth * 0.94, layout.barZ * 2 * 0.97, 1);
  barFill.position.set(0, layout.barBaseY + 0.012, 0);
  barFill.renderOrder = 2;
  barFill.visible = false;
  group.add(barFill);

  const barRing = new THREE.Mesh(ringGeo, ringSource);
  barRing.scale.setScalar(ringRadius);
  barRing.renderOrder = 6;
  barRing.visible = false;
  group.add(barRing);

  // Bear-off tray-zone overlay (positioned per player in the scene).
  const offFillMesh = new THREE.Mesh(unitPlane(), offFill);
  offFillMesh.renderOrder = 4;
  offFillMesh.visible = false;
  group.add(offFillMesh);

  const offEdgeMesh = new THREE.Mesh(unitPlane(), offEdge);
  offEdgeMesh.renderOrder = 5;
  offEdgeMesh.visible = false;
  // A thin outline plate is simulated by a slightly larger, dimmer plane behind
  // the fill; keep it simple: one fill plane plus a subtle rim plane.
  group.add(offEdgeMesh);

  // Hover ring (thin white-ish ring on the actionable target).
  const hoverRing = new THREE.Mesh(ringGeo, ringHover);
  hoverRing.scale.setScalar(ringRadius * 0.86);
  hoverRing.renderOrder = 7;
  hoverRing.visible = false;
  group.add(hoverRing);

  const pulsing: PulsingMaterial[] = [
    { material: fillSource, base: 0.1, speed: 2.6, phase: 0, min: 0.72 },
    { material: edgeSource, base: 0.42, speed: 2.6, phase: 0.5, min: 0.72 },
    { material: ringSource, base: 0.72, speed: 2.6, phase: 0.9, min: 0.72 },
    { material: fillDest, base: 0.26, speed: 4.2, phase: 0, min: 0.66 },
    { material: edgeDest, base: 0.9, speed: 4.2, phase: 0.4, min: 0.7 },
    { material: ringDest, base: 0.95, speed: 4.2, phase: 0.8, min: 0.7 },
    { material: fillSelected, base: 0.2, speed: 3.0, phase: 0.2, min: 0.75 },
    { material: edgeSelected, base: 0.9, speed: 3.0, phase: 0.6, min: 0.78 },
    { material: ringSelected, base: 0.95, speed: 3.0, phase: 1.0, min: 0.78 },
    { material: barFillSource, base: 0.16, speed: 2.6, phase: 0.2, min: 0.72 },
    { material: barFillSelected, base: 0.24, speed: 3.0, phase: 0.4, min: 0.75 },
    { material: offFill, base: 0.2, speed: 4.2, phase: 0.3, min: 0.66 },
    { material: offEdge, base: 0.7, speed: 4.2, phase: 0.7, min: 0.7 },
  ];

  const materials = {
    fillSource,
    fillDest,
    fillSelected,
    edgeSource,
    edgeDest,
    edgeSelected,
    ringSource,
    ringDest,
    ringSelected,
    ringHover,
    barFillSource,
    barFillSelected,
    offFill,
    offEdge,
  };

  return {
    group,
    pointFill,
    pointEdge,
    pointRing,
    barFill,
    barRing,
    offFill: offFillMesh,
    offEdge: offEdgeMesh,
    hoverRing,
    ringRadius,
    materials,
    pulsing,
    dispose(): void {
      fillGeo['-1'].dispose();
      fillGeo['1'].dispose();
      edgeGeo['-1'].dispose();
      edgeGeo['1'].dispose();
      ringGeo.dispose();
      barFill.geometry.dispose();
      offFillMesh.geometry.dispose();
      offEdgeMesh.geometry.dispose();
      hoverRing.geometry.dispose();
      for (const mat of Object.values(materials)) mat.dispose();
    },
  };
}
