/**
 * Minimal R3F scene: a single rotating cube with a procedural texture.
 * NOT the board scene (out of scope for the scaffold) — it proves the R3F
 * wiring works and seeds the visual-regression approach.
 */
import { Canvas, useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Mesh } from 'three';

function useCheckerTexture(): THREE.DataTexture {
  return useMemo(() => {
    const size = 8;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = (y * size + x) * 4;
        const dark = (x + y) % 2 === 0;
        data[i] = dark ? 90 : 220;
        data[i + 1] = dark ? 60 : 180;
        data[i + 2] = dark ? 40 : 140;
        data[i + 3] = 255;
      }
    }
    const texture = new THREE.DataTexture(data, size, size);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
    return texture;
  }, []);
}

function RotatingCube() {
  const mesh = useRef<Mesh>(null);
  const texture = useCheckerTexture();
  useFrame((_, delta) => {
    if (mesh.current) {
      mesh.current.rotation.y += delta * 0.5;
    }
  });
  return (
    <mesh ref={mesh}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial map={texture} roughness={0.8} />
    </mesh>
  );
}

export function SmokeCube() {
  return (
    <Canvas
      camera={{ position: [0, 0, 3], fov: 50 }}
      style={{ width: 200, height: 200 }}
      aria-label="smoke cube"
    >
      <ambientLight intensity={0.7} />
      <directionalLight position={[2, 2, 2]} intensity={1} />
      <RotatingCube />
    </Canvas>
  );
}
