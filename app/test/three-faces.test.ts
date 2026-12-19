import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  cubeFaceKey,
  dieFaceKey,
  topFaceQuaternion,
} from '../src/three/faces';
import {
  DEFAULT_CUBE_FACE_NORMALS,
  DEFAULT_DIE_FACE_NORMALS,
  normalizeManifest,
  resolve3dPath,
  sceneBaseUrl,
  type Vec3,
} from '../src/three/manifest';

const UP = new THREE.Vector3(0, 1, 0);

const normalsOf = (quat: THREE.Quaternion, n: Vec3): THREE.Vector3 =>
  new THREE.Vector3(n[0], n[1], n[2]).normalize().applyQuaternion(quat);

describe('die face orientation via manifest.faceNormals', () => {
  it('puts every default face on top (pip face normal → +Y)', () => {
    for (const face of Object.keys(DEFAULT_DIE_FACE_NORMALS)) {
      const n = DEFAULT_DIE_FACE_NORMALS[face];
      const q = topFaceQuaternion(DEFAULT_DIE_FACE_NORMALS, face);
      const up = normalsOf(q, n);
      expect(up.x).toBeCloseTo(0, 9);
      expect(up.y).toBeCloseTo(1, 9);
      expect(up.z).toBeCloseTo(0, 9);
      // The opposite face points straight down, so the die rests flat.
      const opposite = Object.entries(DEFAULT_DIE_FACE_NORMALS).find(
        ([, m]) => Math.abs(m[0] + n[0]) + Math.abs(m[1] + n[1]) + Math.abs(m[2] + n[2]) < 1e-9,
      );
      if (opposite !== undefined) {
        expect(Math.abs(normalsOf(q, opposite[1]).y + 1)).toBeLessThan(1e-9);
      }
    }
  });

  it('keeps an axis-aligned die axis-aligned (no tilted rest pose)', () => {
    const basis = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 1),
    ];
    for (const face of Object.keys(DEFAULT_DIE_FACE_NORMALS)) {
      const q = topFaceQuaternion(DEFAULT_DIE_FACE_NORMALS, face);
      for (const axis of basis) {
        const v = axis.clone().applyQuaternion(q);
        const components = [v.x, v.y, v.z].map((c) => Math.round(c * 1e6) / 1e6);
        // Every axis maps to ± another axis.
        expect(components.filter((c) => Math.abs(c) > 1e-6).length).toBe(1);
        expect(Math.abs(components.reduce((a, b) => a + b, 0))).toBeCloseTo(1, 6);
      }
    }
  });

  it('handles a custom manifest mapping (e.g. glTF-exported orientation)', () => {
    const custom: Record<string, Vec3> = {
      '1': [0, 0, 1],
      '6': [0, 0, -1],
      '2': [-1, 0, 0],
      '5': [1, 0, 0],
      '3': [0, -1, 0],
      '4': [0, 1, 0],
    };
    for (const face of Object.keys(custom)) {
      const q = topFaceQuaternion(custom, face);
      const up = normalsOf(q, custom[face]);
      expect(up.x).toBeCloseTo(0, 9);
      expect(up.y).toBeCloseTo(1, 9);
      expect(up.z).toBeCloseTo(0, 9);
    }
    // "3" lives on −Y in this die: its opposite "4" ends up down.
    const q3 = topFaceQuaternion(custom, '3');
    expect(normalsOf(q3, custom['4']).y).toBeCloseTo(-1, 9);
  });

  it('applies yaw around world Y while keeping the face on top', () => {
    for (const yaw of [0.2, -0.5, 1.3]) {
      const q0 = topFaceQuaternion(DEFAULT_DIE_FACE_NORMALS, '5');
      const q = topFaceQuaternion(DEFAULT_DIE_FACE_NORMALS, '5', yaw);
      const up = normalsOf(q, DEFAULT_DIE_FACE_NORMALS['5']);
      expect(up.y).toBeCloseTo(1, 9);
      // The extra rotation relative to the un-yawed pose is exactly R_y(yaw).
      const rel = q.clone().multiply(q0.clone().invert());
      const pureYaw = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
      expect(rel.angleTo(pureYaw)).toBeCloseTo(0, 6);
    }
    // yaw=0 is deterministic; a 90° yaw is a quarter turn about world Y.
    const a = topFaceQuaternion(DEFAULT_DIE_FACE_NORMALS, '2', 0);
    const b = topFaceQuaternion(DEFAULT_DIE_FACE_NORMALS, '2', 0);
    expect(a.angleTo(b)).toBeCloseTo(0, 6);
    const c = topFaceQuaternion(DEFAULT_DIE_FACE_NORMALS, '2', Math.PI / 2);
    expect(a.angleTo(c)).toBeCloseTo(Math.PI / 2, 6);
  });

  it('unknown faces are a safe identity', () => {
    const q = topFaceQuaternion(DEFAULT_DIE_FACE_NORMALS, '99');
    expect(q.angleTo(new THREE.Quaternion())).toBe(0);
    expect(dieFaceKey(0)).toBe('1');
    expect(dieFaceKey(1)).toBe('1');
    expect(dieFaceKey(6)).toBe('6');
    expect(dieFaceKey(7)).toBe('6');
    expect(dieFaceKey(3.4)).toBe('3');
    expect(dieFaceKey(NaN)).toBe('1');
    // Missing faces fall back to an available key.
    expect(dieFaceKey(4, { '1': [0, 1, 0], '2': [1, 0, 0] })).toBe('1');
  });
});

describe('doubling cube face orientation via manifest.faceNormals', () => {
  it('puts every default cube value on top (64 is up for the unused cube)', () => {
    for (const face of Object.keys(DEFAULT_CUBE_FACE_NORMALS)) {
      const n = DEFAULT_CUBE_FACE_NORMALS[face];
      const q = topFaceQuaternion(DEFAULT_CUBE_FACE_NORMALS, face);
      const up = normalsOf(q, n);
      expect(up.x).toBeCloseTo(0, 9);
      expect(up.y).toBeCloseTo(1, 9);
      expect(up.z).toBeCloseTo(0, 9);
    }
    // 64 unrotated is up (art-direction: cube.faceNormals["64"] == [0,1,0]).
    expect(DEFAULT_CUBE_FACE_NORMALS['64']).toEqual([0, 1, 0]);
    expect(topFaceQuaternion(DEFAULT_CUBE_FACE_NORMALS, '64').angleTo(new THREE.Quaternion())).toBe(0);
  });

  it('maps engine cube values to the right face, with documented 1→64 and >64 clamping', () => {
    const f = DEFAULT_CUBE_FACE_NORMALS;
    expect(cubeFaceKey(0, f)).toBe('64');
    expect(cubeFaceKey(1, f)).toBe('64');
    expect(cubeFaceKey(2, f)).toBe('2');
    expect(cubeFaceKey(4, f)).toBe('4');
    expect(cubeFaceKey(8, f)).toBe('8');
    expect(cubeFaceKey(16, f)).toBe('16');
    expect(cubeFaceKey(32, f)).toBe('32');
    expect(cubeFaceKey(64, f)).toBe('64');
    // Variant values > 64 clamp to the largest face instead of throwing.
    expect(cubeFaceKey(128, f)).toBe('64');
    expect(cubeFaceKey(1024, f)).toBe('64');
    // Unknown in-between value → largest face ≤ value; junk → 64.
    expect(cubeFaceKey(3, f)).toBe('2');
    expect(cubeFaceKey(-5, f)).toBe('64');
    expect(cubeFaceKey(Number.NaN, f)).toBe('64');
    // A manifest with a different cap works off its own keys.
    const small = { '2': [0, 1, 0] as Vec3, '4': [0, -1, 0] as Vec3 };
    expect(cubeFaceKey(1, small)).toBe('4');
    expect(cubeFaceKey(64, small)).toBe('4');
    expect(cubeFaceKey(2, small)).toBe('2');
  });

  it('uses the shipped cube mapping (64 = +Y, opposite pairs 2/64, 4/32, 8/16)', () => {
    const shipped: Record<string, Vec3> = {
      '64': [0, 1, 0],
      '2': [0, -1, 0],
      '4': [0, 0, 1],
      '32': [0, 0, -1],
      '8': [1, 0, 0],
      '16': [-1, 0, 0],
    };
    for (const face of Object.keys(shipped)) {
      const q = topFaceQuaternion(shipped, face);
      expect(normalsOf(q, shipped[face]).y).toBeCloseTo(1, 9);
    }
    // Confirm the opposite pair rule for the default mapping.
    expect(DEFAULT_CUBE_FACE_NORMALS['2']).toEqual([0, -1, 0]);
    expect(DEFAULT_CUBE_FACE_NORMALS['64']).toEqual([0, 1, 0]);
    expect(DEFAULT_CUBE_FACE_NORMALS['4']).toEqual([1, 0, 0]);
    expect(DEFAULT_CUBE_FACE_NORMALS['32']).toEqual([-1, 0, 0]);
    expect(DEFAULT_CUBE_FACE_NORMALS['8']).toEqual([0, 0, 1]);
    expect(DEFAULT_CUBE_FACE_NORMALS['16']).toEqual([0, 0, -1]);
  });
});

describe('face map normalisation from raw JSON', () => {
  it('accepts arrays and {x,y,z} objects and normalises to unit length', () => {
    const m = normalizeManifest({
      die: { faceNormals: { '1': [0, 3, 0], '6': { x: 0, y: -2, z: 0 } } },
      cube: { faceNormals: { '64': [0, 5, 0], '2': [0, -5, 0] } },
    });
    expect(m.die.faceNormals['1']).toEqual([0, 1, 0]);
    expect(m.die.faceNormals['6']).toEqual([0, -1, 0]);
    expect(m.cube.faceNormals['64']).toEqual([0, 1, 0]);
    expect(m.cube.faceNormals['2']).toEqual([0, -1, 0]);
    // Missing entries fall back to the documented defaults.
    expect(m.cube.faceNormals['32']).toEqual([-1, 0, 0]);
  });

  it('falls back on malformed face normals', () => {
    const m = normalizeManifest({
      die: { faceNormals: { '1': [0, 0, 0], '2': 'nope', '3': [NaN, 1, 0] } },
    });
    expect(m.die.faceNormals['1']).toEqual([0, 1, 0]);
    expect(m.die.faceNormals['2']).toEqual([1, 0, 0]);
    expect(m.die.faceNormals['3']).toEqual([0, 0, 1]);
  });

  it('tolerates a populated extra key without breaking face parsing', () => {
    const m = normalizeManifest({
      die: { faceNormals: { '1': [0, 1, 0] }, extraFaces: ['a'] },
      cube: { faceNormals: { '64': [0, 1, 0] } },
    });
    expect(Object.keys(m.die.faceNormals).sort()).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(Object.keys(m.cube.faceNormals).sort()).toEqual(['16', '2', '32', '4', '64', '8']);
  });
});

describe('relative asset URL resolution (./3d/...)', () => {
  const base = 'http://localhost:5173/3d/';
  it('resolves texture, bake and GLB paths against the 3d base', () => {
    expect(resolve3dPath(base, 'textures/tex_background_1k.webp')).toBe(
      'http://localhost:5173/3d/textures/tex_background_1k.webp',
    );
    expect(resolve3dPath(base, 'tex_background_1k.webp')).toBe(
      'http://localhost:5173/3d/textures/tex_background_1k.webp',
    );
    expect(resolve3dPath(base, '3d/textures/x.webp')).toBe(
      'http://localhost:5173/3d/textures/x.webp',
    );
    expect(resolve3dPath(base, './textures/x.webp')).toBe(
      'http://localhost:5173/3d/textures/x.webp',
    );
    expect(resolve3dPath(base, 'board_ao.webp')).toBe('http://localhost:5173/3d/board_ao.webp');
    expect(resolve3dPath(base, 'board_light.hdr')).toBe('http://localhost:5173/3d/board_light.hdr');
    expect(resolve3dPath(base, 'textures\\x.webp')).toBe(
      'http://localhost:5173/3d/textures/x.webp',
    );
    expect(resolve3dPath(base, 'https://cdn.example/x.webp')).toBe('https://cdn.example/x.webp');
    expect(resolve3dPath(base, '/abs/x.webp')).toBe('http://localhost:5173/3d/textures/abs/x.webp');
  });

  it('builds the base URL from the Vite base and document URL', () => {
    expect(sceneBaseUrl('http://localhost:5173/', './')).toBe('http://localhost:5173/3d/');
    expect(sceneBaseUrl('https://example.test/repo/', './')).toBe('https://example.test/repo/3d/');
    expect(sceneBaseUrl('https://example.test/repo/#/table', './')).toBe(
      'https://example.test/repo/3d/',
    );
    expect(sceneBaseUrl('http://localhost:5173/', '/')).toBe('http://localhost:5173/3d/');
  });
});
