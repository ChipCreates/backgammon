/**
 * GLB loading + Blender piece templates.
 *
 * pieces.glb carries one Checker_Light, one Checker_Dark, one Die and one
 * DoublingCube at the origin. We clone them into 30 checkers / 2 dice / 1 cube,
 * sharing geometry and the material-library materials. Pivots are normalised
 * from the geometry bounding box so placement math can rely on the manifest:
 *   checkers: bottom at slot height, x/z centred on the slot
 *   die/cube: geometric centre at the given height
 */

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { MaterialLibrary } from './materials';

export interface PieceTemplate {
  /**
   * Prototype object: a Mesh for single-material pieces (checkers), or a Group
   * of child meshes for multi-material glTF primitives (Die, DoublingCube —
   * GLTFLoader splits those into Die_1[DieIvory] + Die_2[PipDark], etc.).
   * Shares geometry + materials with all instances.
   */
  mesh: THREE.Object3D;
  /** Geometry bounding box in the template's local space. */
  bbox: THREE.Box3;
  /** Half height of the bbox (for centred pieces). */
  halfHeight: number;
  /** Max horizontal radius (for checkers). */
  radius: number;
  /** Height of the bbox (for checkers). */
  height: number;
  /** True when the source was the procedural fallback. */
  fallback: boolean;
}

export interface LoadedPieces {
  checkerLight: PieceTemplate | null;
  checkerDark: PieceTemplate | null;
  die: PieceTemplate | null;
  cube: PieceTemplate | null;
}

export interface LoadedBoard {
  root: THREE.Object3D | null;
  /** Names of the meshes that received material-library overrides. */
  meshNames: string[];
  hasUv1: boolean;
}

export async function loadGlb(url: string): Promise<GLTF | null> {
  const loader = new GLTFLoader();
  try {
    return await loader.loadAsync(url);
  } catch {
    // One retry covers a transient failure (e.g. the build rewriting a file).
    try {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
      return await loader.loadAsync(url);
    } catch {
      return null;
    }
  }
}

export function templateFromMesh(mesh: THREE.Mesh, fallback: boolean): PieceTemplate {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.set(0, 0, 0);
  mesh.quaternion.identity();
  mesh.scale.set(1, 1, 1);
  mesh.updateMatrix();
  mesh.geometry.computeBoundingBox();
  const bbox = (mesh.geometry.boundingBox ?? new THREE.Box3()).clone();
  const size = new THREE.Vector3();
  bbox.getSize(size);
  return {
    mesh,
    bbox,
    halfHeight: size.y / 2,
    radius: Math.max(Math.abs(bbox.min.x), Math.abs(bbox.max.x), Math.abs(bbox.min.z), Math.abs(bbox.max.z)),
    height: size.y,
    fallback,
  };
}

/** Clone a template into an instance (shared geometry + materials). */
export function instanceFromTemplate(template: PieceTemplate): THREE.Object3D {
  const instance = template.mesh.clone(true);
  instance.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
  return instance;
}

function libraryMaterial(
  materials: MaterialLibrary,
  material: THREE.Material | THREE.Material[],
): THREE.Material | THREE.Material[] {
  if (Array.isArray(material)) {
    return material.map((m) => materials.get(m.name) ?? m);
  }
  return materials.get(material.name) ?? material;
}

/**
 * Pull a named piece out of pieces.glb, clone it and bind library materials by
 * slot name. Single-primitive objects (checkers) are Meshes; multi-primitive
 * objects (Die, DoublingCube) arrive as a Group with one child Mesh per material
 * (Die_1[DieIvory], Die_2[PipDark], ...). Both shapes are supported.
 */
export function extractPiece(
  gltfScene: THREE.Object3D,
  name: string,
  materials: MaterialLibrary,
): PieceTemplate | null {
  const source = gltfScene.getObjectByName(name);
  if (source === undefined) return null;

  const sourceMesh = source as THREE.Mesh;
  const clone = source.clone(true);
  clone.position.set(0, 0, 0);
  clone.quaternion.identity();
  clone.scale.set(1, 1, 1);
  clone.updateMatrix();
  clone.updateMatrixWorld(true);

  let meshCount = 0;
  clone.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshCount += 1;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.material = libraryMaterial(materials, mesh.material);
  });
  if (meshCount === 0) return null;

  if (sourceMesh.isMesh) {
    return templateFromMesh(clone as THREE.Mesh, false);
  }

  // Multi-material group (Die / DoublingCube): measure the whole object.
  const bbox = new THREE.Box3().setFromObject(clone);
  const size = new THREE.Vector3();
  bbox.getSize(size);
  return {
    mesh: clone,
    bbox,
    halfHeight: size.y / 2,
    radius: Math.max(
      Math.abs(bbox.min.x),
      Math.abs(bbox.max.x),
      Math.abs(bbox.min.z),
      Math.abs(bbox.max.z),
    ),
    height: size.y,
    fallback: false,
  };
}

/**
 * Apply the PBR library to every board mesh by material-slot name, enable
 * shadows and bind AO/lightmap only where the geometry has UV1.
 */
export function prepareBoard(gltfScene: THREE.Object3D, materials: MaterialLibrary): LoadedBoard {
  const meshNames: string[] = [];
  let hasUv1Any = false;
  gltfScene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const hasUv1 = mesh.geometry.getAttribute('uv1') !== undefined;
    hasUv1Any = hasUv1Any || hasUv1;
    const pick = (m: THREE.Material): THREE.Material => {
      const lib = hasUv1 ? materials.boardVariant(m.name) : materials.get(m.name);
      return lib ?? m;
    };
    if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(pick);
    else if (mesh.material !== undefined && mesh.material !== null) {
      mesh.material = pick(mesh.material);
    }
    meshNames.push(mesh.name);
  });
  return { root: gltfScene, meshNames, hasUv1: hasUv1Any };
}
