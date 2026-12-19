/**
 * Face-orientation math for the dice and the doubling cube.
 *
 * `manifest.faceNormals` is authoritative: each value maps a die face ("1".."6")
 * or cube value ("2".."64") to the outward unit normal of that face in the
 * piece's local space (pieces are exported axis-aligned, centred at the origin).
 * To show face F on top we rotate that face's normal onto world +Y, then apply
 * a decorative yaw. The shortest-arc rotation keeps an axis-aligned cube
 * axis-aligned, so the result always lands flat on the felt / bar.
 */

import { Quaternion, Vector3 } from 'three';
import type { Vec3 } from './manifest';

const UP = new Vector3(0, 1, 0);

/**
 * Quaternion that puts `face`'s pip/number face on top, followed by `yaw`
 * radians around world Y. Returns identity when the face is unknown.
 */
export function topFaceQuaternion(
  faceNormals: Record<string, Vec3>,
  face: string,
  yaw = 0,
): Quaternion {
  const n = faceNormals[face];
  const q = new Quaternion();
  if (n === undefined) return q;
  const normal = new Vector3(n[0], n[1], n[2]);
  if (normal.lengthSq() < 1e-8) return q;
  normal.normalize();
  q.setFromUnitVectors(normal, UP);
  if (yaw !== 0) {
    const qYaw = new Quaternion().setFromAxisAngle(UP, yaw);
    q.premultiply(qYaw);
  }
  return q;
}

/** Die face key for a pip value: clamp to 1..6, falling back to an available face. */
export function dieFaceKey(value: number, faceNormals?: Record<string, Vec3>): string {
  const v = Math.max(1, Math.min(6, Math.round(Number.isFinite(value) ? value : 1)));
  const key = String(v);
  if (faceNormals === undefined || faceNormals[key] !== undefined) return key;
  const keys = Object.keys(faceNormals);
  return keys.length > 0 ? keys[0] : key;
}

/**
 * Cube face key for an engine cube value.
 *   value 0 or 1  → "64" (unused cube shows 64; see docs §5)
 *   value 2..64   → the matching face when the manifest has it
 *   value > 64    → the largest available face (clamped gracefully)
 *   unknown gaps  → the largest available face ≤ value, else the largest face.
 */
export function cubeFaceKey(value: number, faceNormals: Record<string, Vec3>): string {
  const keys = Object.keys(faceNormals)
    .map((k) => ({ key: k, n: Number(k) }))
    .filter((e) => Number.isFinite(e.n))
    .sort((a, b) => a.n - b.n);
  if (keys.length === 0) return '64';
  const numeric = Number.isFinite(value) ? Math.trunc(value) : 1;
  if (numeric <= 1) {
    const sixtyFour = keys.find((e) => e.n === 64);
    return sixtyFour !== undefined ? sixtyFour.key : keys[keys.length - 1].key;
  }
  const exact = keys.find((e) => e.n === numeric);
  if (exact !== undefined) return exact.key;
  let below: { key: string; n: number } | undefined;
  for (const e of keys) {
    if (e.n <= numeric) below = e;
  }
  return below !== undefined ? below.key : keys[0].key;
}
