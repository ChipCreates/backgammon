/**
 * Procedural fallback art and table dressing.
 *
 * - `buildFallbackBoard` / `buildFallbackChecker` / `buildFallbackDie` /
 *   `buildFallbackCube`: a tasteful minimal stand-in used only when the Blender
 *   GLBs have not loaded (or a piece is missing). Not a parallel art product —
 *   the real board is always board.glb/pieces.glb when they exist.
 * - `buildOffTray`: our procedural walnut "off" tray (the GLBs intentionally do
 *   not include one).
 * - `makePoolTexture` / `makeContactShadowTexture` / `makeFallbackLinenTexture`:
 *   the studio light pool, grounding contact shadow and a woven linen fallback.
 * - Canvas pip / numeral textures for the fallback dice and cube.
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Layout } from './layout';
import type { MaterialLibrary } from './materials';

/* ------------------------------------------------------------------ */
/* Canvas helpers (browser only)                                       */
/* ------------------------------------------------------------------ */

export function canvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  srgb = true,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx !== null) draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function roundedRectPath(target: THREE.Shape | THREE.Path, halfW: number, halfD: number, r: number): void {
  const radius = Math.min(r, halfW, halfD);
  target.moveTo(-halfW + radius, -halfD);
  target.lineTo(halfW - radius, -halfD);
  target.quadraticCurveTo(halfW, -halfD, halfW, -halfD + radius);
  target.lineTo(halfW, halfD - radius);
  target.quadraticCurveTo(halfW, halfD, halfW - radius, halfD);
  target.lineTo(-halfW + radius, halfD);
  target.quadraticCurveTo(-halfW, halfD, -halfW, halfD - radius);
  target.lineTo(-halfW, -halfD + radius);
  target.quadraticCurveTo(-halfW, -halfD, -halfW + radius, -halfD);
}

/* ------------------------------------------------------------------ */
/* Soft textures for the table                                         */
/* ------------------------------------------------------------------ */

/** Soft radial warm light pool (additive) that sits on the linen. */
export function makePoolTexture(): THREE.CanvasTexture {
  return canvasTexture(512, 512, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255, 236, 208, 0.42)');
    g.addColorStop(0.4, 'rgba(255, 230, 198, 0.24)');
    g.addColorStop(0.74, 'rgba(255, 226, 190, 0.08)');
    g.addColorStop(1, 'rgba(255, 226, 190, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

/** Soft black radial falloff (normal blending) to ground the board. */
export function makeContactShadowTexture(): THREE.CanvasTexture {
  return canvasTexture(512, 512, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.92)');
    g.addColorStop(0.5, 'rgba(0, 0, 0, 0.7)');
    g.addColorStop(0.78, 'rgba(0, 0, 0, 0.3)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

/** Woven dark linen, used only when the user's backdrop texture is unavailable. */
export function makeFallbackLinenTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#1b1e1b';
    ctx.fillRect(0, 0, w, h);
    // Woven fibres: alternating horizontal and vertical strokes with noise.
    let seed = 0x2f6e2b1;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const v = 22 + Math.floor(rnd() * 22);
        const warm = rnd() < 0.5 ? 1 : 2;
        ctx.fillStyle = `rgb(${v + warm},${v + 2},${v})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
    // Over/under threads.
    for (let y = 2; y < h; y += 8) {
      ctx.fillStyle = 'rgba(10, 12, 10, 0.35)';
      ctx.fillRect(0, y, w, 2);
    }
    for (let x = 2; x < w; x += 8) {
      ctx.fillStyle = 'rgba(70, 74, 68, 0.10)';
      ctx.fillRect(x, 0, 2, h);
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/* ------------------------------------------------------------------ */
/* Off tray (always procedural)                                        */
/* ------------------------------------------------------------------ */

/**
 * The off rack: a compact, shallow walnut tray inlaid on the right frame rail,
 * with a brass border and an emerald felt well. Off checkers pile up on it (5
 * pile slots per player). The scene hides the whole tray when nothing is off
 * and no bear-off is being highlighted.
 */
export function buildOffTray(layout: Layout, materials: MaterialLibrary): THREE.Group {
  const group = new THREE.Group();
  group.name = 'OffRack';
  const { off } = layout;
  const width = off.x1 - off.x0;
  const length = off.z1 - off.z0;
  const height = off.topY - off.baseY;
  const midY = off.baseY + height / 2;

  const wood = materials.get('FrameWalnut');
  const brass = materials.get('Brass');
  const felt = materials.get('EmeraldFelt');

  const body = new THREE.Mesh(
    new RoundedBoxGeometry(width, height, length, 3, Math.min(0.035, height / 2.4)),
    wood ?? new THREE.MeshStandardMaterial({ color: 0x6b442a, roughness: 0.55 }),
  );
  body.position.set(off.xCenter, midY, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Felt-lined well (the tray body is solid, so the lining sits just on top).
  const well = new THREE.Mesh(
    new THREE.PlaneGeometry(width - 0.2, length - 0.16),
    felt ?? new THREE.MeshStandardMaterial({ color: 0x1f5c3a, roughness: 0.95 }),
  );
  well.rotation.x = -Math.PI / 2;
  well.position.set(off.xCenter, off.topY + 0.0012, 0);
  well.receiveShadow = true;
  group.add(well);

  // Brass frame: two long inlay strips plus short end caps.
  if (brass !== null) {
    const stripGeo = new RoundedBoxGeometry(0.034, 0.014, length - 0.12, 2, 0.005);
    for (const x of [off.x0 + 0.07, off.x1 - 0.07]) {
      const strip = new THREE.Mesh(stripGeo, brass);
      strip.position.set(x, off.topY + 0.001, 0);
      strip.receiveShadow = true;
      group.add(strip);
    }
    const capGeo = new RoundedBoxGeometry(width - 0.11, 0.014, 0.034, 2, 0.005);
    for (const z of [off.z0 + 0.07, off.z1 - 0.07]) {
      const cap = new THREE.Mesh(capGeo, brass);
      cap.position.set(off.xCenter, off.topY + 0.001, z);
      cap.receiveShadow = true;
      group.add(cap);
    }
  }
  return group;
}

/* ------------------------------------------------------------------ */
/* Fallback board                                                      */
/* ------------------------------------------------------------------ */

function fallbackPointGeometry(layout: Layout, materialKey: 'honey' | 'walnut'): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const halfBase = layout.baseWidth / 2 - 0.025;
  const halfTip = 0.03;
  const span = layout.baseZ - layout.tipZ;
  let vi = 0;
  for (let p = 1; p <= 24; p += 1) {
    const honey = layout.honey.has(p);
    if ((materialKey === 'honey') !== honey) continue;
    const { row, col } = pointToColumnSafe(p);
    const sign = row === 'top' ? -1 : 1;
    const cx = layout.columnsX[col];
    const zBase = sign * (layout.baseZ - 0.03);
    const zTip = sign * (layout.tipZ + 0.04);
    const bl: [number, number, number] = [cx - halfBase, 0, zBase];
    const br: [number, number, number] = [cx + halfBase, 0, zBase];
    const tr: [number, number, number] = [cx + halfTip, 0, zTip];
    const tl: [number, number, number] = [cx - halfTip, 0, zTip];
    // Vertex order chosen so the triangle normal is +Y (viewed from above).
    const quad = sign > 0 ? [bl, br, tr, tl] : [br, bl, tl, tr];
    const uvFor = (x: number, z: number): [number, number] => [
      0.5 + ((x - cx) / layout.baseWidth) * 0.9 + 0.5 * col,
      (Math.abs(z) - layout.tipZ) / span,
    ];
    for (const v of quad) {
      positions.push(v[0], v[1], v[2]);
      const uv = uvFor(v[0], v[2]);
      uvs.push(uv[0], uv[1]);
    }
    indices.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
    vi += 4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function pointToColumnSafe(point: number): { row: 'top' | 'bottom'; col: number } {
  return point >= 13 ? { row: 'top', col: point - 13 } : { row: 'bottom', col: 12 - point };
}

/**
 * Minimal fallback board built from the manifest dimensions: rounded walnut
 * ring, emerald field, inlaid point triangles, bar block and brass hinges.
 */
export function buildFallbackBoard(layout: Layout, materials: MaterialLibrary): THREE.Group {
  const group = new THREE.Group();
  group.name = 'FallbackBoard';
  const fallback = (color: number, roughness = 0.6, metalness = 0): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const frameMat = materials.get('FrameWalnut') ?? fallback(0x6b442a, 0.55);
  const feltMat = materials.get('EmeraldFelt') ?? fallback(0x1f5c3a, 0.95);
  const oakMat = materials.get('OakPoint') ?? fallback(0xb98a58, 0.5);
  const darkMat = materials.get('DarkPoint') ?? fallback(0x4a2e1e, 0.5);
  const barMat = materials.get('BarWalnut') ?? fallback(0x6b442a, 0.55);
  const brassMat = materials.get('Brass') ?? fallback(0xc8a258, 0.3, 1);

  // Frame: rounded ring, extruded with a soft bevel.
  const bevel = 0.035;
  const outer = new THREE.Shape();
  roundedRectPath(outer, layout.width / 2 - 0.001, layout.depth / 2 - 0.001, 0.34);
  const inner = new THREE.Path();
  roundedRectPath(inner, layout.fieldHalfX, layout.baseZ, 0.1);
  outer.holes.push(inner);
  const frameGeo = new THREE.ExtrudeGeometry(outer, {
    depth: layout.frameTopY - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 10,
  });
  frameGeo.rotateX(-Math.PI / 2);
  frameGeo.translate(0, bevel, 0);
  const frame = new THREE.Mesh(frameGeo, frameMat);
  frame.castShadow = true;
  frame.receiveShadow = true;
  group.add(frame);

  // Field.
  const field = new THREE.Mesh(
    new THREE.PlaneGeometry(layout.fieldHalfX * 2, layout.baseZ * 2),
    feltMat,
  );
  field.rotation.x = -Math.PI / 2;
  field.position.y = layout.feltY;
  field.receiveShadow = true;
  group.add(field);

  // Point veneers: raised inlaid plates (two triangles each), y = pointTopY.
  const pointY = layout.pointTopY - 0.0005;
  for (const key of ['honey', 'walnut'] as const) {
    const points = new THREE.Mesh(
      fallbackPointGeometry(layout, key),
      key === 'honey' ? oakMat : darkMat,
    );
    points.position.y = pointY;
    points.receiveShadow = true;
    group.add(points);
  }

  // Bar block.
  const barH = layout.barTopY - layout.feltY;
  const bar = new THREE.Mesh(
    new RoundedBoxGeometry(layout.barWidth * 0.96, barH, layout.baseZ * 2, 3, 0.025),
    barMat,
  );
  bar.position.set(0, layout.feltY + barH / 2, 0);
  bar.castShadow = true;
  bar.receiveShadow = true;
  group.add(bar);

  // Two brass hinges on the bar top.
  for (const z of [-2.85, 2.85]) {
    const hinge = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.02, 0.26, 2, 0.008), brassMat);
    hinge.position.set(0, layout.barTopY + 0.006, z);
    hinge.castShadow = true;
    hinge.receiveShadow = true;
    group.add(hinge);
  }
  return group;
}

/* ------------------------------------------------------------------ */
/* Fallback pieces                                                     */
/* ------------------------------------------------------------------ */

/** Lathe-turned resin disc matching the manifest's radius/height. */
export function buildFallbackCheckerGeometry(layout: Layout): THREE.LatheGeometry {
  const r = layout.checkerRadius;
  const h = layout.checkerHeight;
  const profile: [number, number][] = [
    [0.0, 0.0],
    [0.8, 0.0],
    [0.93, 0.06],
    [0.985, 0.22],
    [1.0, 0.45],
    [1.0, 0.72],
    [0.975, 0.86],
    [0.92, 0.95],
    [0.84, 1.0],
    [0.76, 1.0],
    [0.72, 0.9],
    [0.66, 0.9],
    [0.62, 1.0],
    [0.54, 1.0],
    [0.5, 0.965],
    [0.46, 0.955],
    [0.0, 0.955],
  ];
  const points = profile.map(([u, v]) => new THREE.Vector2(u * r, v * h));
  const geo = new THREE.LatheGeometry(points, 48);
  geo.computeVertexNormals();
  return geo;
}

/* ---- fallback dice / cube face textures ---- */

function pipPositions(value: number): [number, number][] {
  const a = 0.27;
  const b = 0.5;
  switch (value) {
    case 1:
      return [[b, b]];
    case 2:
      return [[1 - a, a], [a, 1 - a]];
    case 3:
      return [[1 - a, a], [b, b], [a, 1 - a]];
    case 4:
      return [[a, a], [1 - a, a], [a, 1 - a], [1 - a, 1 - a]];
    case 5:
      return [[a, a], [1 - a, a], [b, b], [a, 1 - a], [1 - a, 1 - a]];
    default:
      return [[a, a], [1 - a, a], [a, b], [1 - a, b], [a, 1 - a], [1 - a, 1 - a]];
  }
}

function makePipFaceTexture(value: number): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#f1e9d7');
    bg.addColorStop(0.55, '#e6dcc4');
    bg.addColorStop(1, '#d6c8ac');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    // Soft edge shading so the rounded fallback die reads as one piece.
    const edge = ctx.createRadialGradient(w / 2, h / 2, w * 0.28, w / 2, h / 2, w * 0.72);
    edge.addColorStop(0, 'rgba(0,0,0,0)');
    edge.addColorStop(1, 'rgba(60,42,22,0.28)');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);
    for (const [px, py] of pipPositions(value)) {
      const cx = px * w;
      const cy = py * h;
      const rr = w * 0.095;
      const pip = ctx.createRadialGradient(cx - rr * 0.3, cy - rr * 0.35, rr * 0.1, cx, cy, rr);
      pip.addColorStop(0, '#3a2d1e');
      pip.addColorStop(0.65, '#1d150e');
      pip.addColorStop(1, '#120c08');
      ctx.fillStyle = pip;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 245, 220, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, rr + 2, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
    }
  });
}

function makeNumeralTexture(value: number): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#c9a45c');
    bg.addColorStop(0.45, '#b08a45');
    bg.addColorStop(1, '#8f6c32');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    // Brushed metal streaks.
    for (let i = 0; i < 90; i += 1) {
      const y = (i / 90) * h + (i % 3);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,240,200,0.06)' : 'rgba(50,35,10,0.07)';
      ctx.fillRect(0, y, w, 1.5);
    }
    const edge = ctx.createRadialGradient(w / 2, h / 2, w * 0.3, w / 2, h / 2, w * 0.74);
    edge.addColorStop(0, 'rgba(0,0,0,0)');
    edge.addColorStop(1, 'rgba(40,28,8,0.45)');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);
    const label = String(value);
    const size = label.length >= 2 ? 112 : 150;
    ctx.font = `700 ${size}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Engraved look: light lower-right lip, dark fill.
    ctx.fillStyle = 'rgba(255, 236, 190, 0.55)';
    ctx.fillText(label, w / 2 + 4, h / 2 + 5);
    ctx.fillStyle = '#2a1c0c';
    ctx.fillText(label, w / 2, h / 2);
  });
}

/** Six pip-face materials in BoxGeometry group order [+X, -X, +Y, -Y, +Z, -Z]. */
function fallbackDieMaterials(): THREE.Material[] {
  // Fallback die face normals: 1=+Y, 6=-Y, 2=+Z, 5=-Z, 3=+X, 4=-X.
  const order = [3, 4, 1, 6, 2, 5];
  return order.map((value) => {
    const mat = new THREE.MeshPhysicalMaterial({
      map: makePipFaceTexture(value),
      roughness: 0.34,
      metalness: 0,
      clearcoat: 0.4,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1,
    });
    mat.name = `FallbackDieFace${value}`;
    return mat;
  });
}

/** Six numeral-face materials in BoxGeometry group order [+X, -X, +Y, -Y, +Z, -Z]. */
function fallbackCubeMaterials(): THREE.Material[] {
  // Fallback cube face normals: 64=+Y, 2=-Y, 4=+Z, 32=-Z, 8=+X, 16=-X.
  const order = [8, 16, 64, 2, 4, 32];
  return order.map((value) => {
    const mat = new THREE.MeshPhysicalMaterial({
      map: makeNumeralTexture(value),
      roughness: 0.32,
      metalness: 0.85,
      clearcoat: 0.2,
      clearcoatRoughness: 0.25,
      envMapIntensity: 1.05,
    });
    mat.name = `FallbackCubeFace${value}`;
    return mat;
  });
}

export function buildFallbackDie(layout: Layout): THREE.Mesh {
  const size = layout.dieSize;
  const geo = new RoundedBoxGeometry(size, size, size, 4, size * 0.1);
  const mesh = new THREE.Mesh(geo, fallbackDieMaterials());
  mesh.name = 'FallbackDie';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildFallbackCube(layout: Layout): THREE.Mesh {
  const size = layout.cubeSize;
  const geo = new RoundedBoxGeometry(size, size, size, 4, size * 0.085);
  const mesh = new THREE.Mesh(geo, fallbackCubeMaterials());
  mesh.name = 'FallbackCube';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildFallbackChecker(layout: Layout, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(buildFallbackCheckerGeometry(layout), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
