/**
 * Shared helpers for the scene-math tests (Node env, no DOM/WebGL).
 */
import * as THREE from 'three';
import { DEFAULT_MANIFEST } from '../src/three/manifest';
import { buildLayout, computePresetPose, type Layout, type PresetName } from '../src/three/layout';
import type { PositionDto } from '../src/three/types';
import type { RayLike } from '../src/three/picking';

export function makeLayout(): Layout {
  return buildLayout(DEFAULT_MANIFEST);
}

/** A plausible mid-opening position: 15 white + 15 black, no bar/off. */
export function basePosition(): PositionDto {
  const points = new Array<number>(24).fill(0);
  // White: 2 on 1, 5 on 6, 3 on 8, 5 on 12. Black: 2 on 24, 5 on 19, 3 on 17, 5 on 13.
  points[0] = 2;
  points[5] = 5;
  points[7] = 3;
  points[11] = 5;
  points[23] = -2;
  points[18] = -5;
  points[16] = -3;
  points[12] = -5;
  return { points, bar: [0, 0], off: [0, 0], cube: { value: 1, owner: null }, to_move: 'white' };
}

export interface TestCamera {
  camera: THREE.PerspectiveCamera;
  pose: ReturnType<typeof computePresetPose>;
}

export function cameraFor(layout: Layout, preset: PresetName, aspect: number): TestCamera {
  const pose = computePresetPose(preset, layout, aspect);
  const camera = new THREE.PerspectiveCamera(pose.fov, aspect, 0.1, 500);
  camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
  camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return { camera, pose };
}

/** Ray from the preset camera through the screen pixel of a world point. */
export function rayThroughWorld(
  layout: Layout,
  preset: PresetName,
  aspect: number,
  world: [number, number, number],
): RayLike {
  const { camera } = cameraFor(layout, preset, aspect);
  const ndc = new THREE.Vector3(world[0], world[1], world[2]).project(camera);
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
  const o = raycaster.ray.origin;
  const d = raycaster.ray.direction;
  return { origin: [o.x, o.y, o.z], direction: [d.x, d.y, d.z] };
}
