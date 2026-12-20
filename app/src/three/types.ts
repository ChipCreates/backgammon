/**
 * Public contract for the Tabula scene (docs/3d-art-direction.md §5).
 *
 * The DTO shapes mirror the engine's serde JSON (crates/bg-wasm/src/dto.rs):
 * structural types only, so the UI can pass its own `PositionDto`/`MoveDto`
 * values without importing these. Fields are `readonly` arrays to stay
 * permissive about tuples vs arrays on the caller side.
 */

import type { HardwareProfile } from '../platform/hardware';
import type { AdaptiveQualityState } from '../platform/adaptiveQuality';

export type Player = 'white' | 'black';

export interface CubeDto {
  /** Engine cube value; 1 means "unused" and is displayed as the 64 face. */
  value: number;
  owner: Player | null;
}

export interface PositionDto {
  /** points[i] is point i+1: positive = white, negative = black. */
  points: readonly number[];
  /** [white, black] checkers on the bar. */
  bar: readonly number[];
  /** [white, black] checkers borne off. */
  off: readonly number[];
  cube: CubeDto;
  to_move: Player;
}

/** Tagged location, matching `LocationDto`'s serde shape. */
export type LocationDto =
  | { kind: 'point'; point: number }
  | { kind: 'bar' }
  | { kind: 'off' };

export interface MoveDto {
  from: LocationDto;
  to: LocationDto;
  die: number;
}

export type CameraPreset = 'iso' | 'top' | 'low';

export interface BoardSceneProps {
  /** Engine DTO (points, bar, off, cube, to_move). */
  position: PositionDto;
  /** legal_next_moves() for the current state. */
  legalMoves: MoveDto[];
  selectedFrom: LocationDto | null;
  onSelect: (from: LocationDto | null) => void;
  onMove: (move: MoveDto) => void;
  /** Values to display; null = not rolled (two decorative dice at rest). */
  dice: [number, number] | null;
  /** Increments when a new roll should animate. Unchanged + new values = snap. */
  diceNonce: number;
  /** Engine cube value (1 = unused, show the 64 face). */
  cubeValue: number;
  cameraPreset: CameraPreset;
  interactive: boolean;
  shadows?: boolean;
  toneMapping?: boolean;
  /** false = no legal-move glow. */
  highlights?: boolean;
  /** Snap checker slides, bar arcs, camera transitions and dice instead. */
  reduceMotion?: boolean;
  /** Called once after assets have loaded (or fallen back) and a frame rendered. */
  onReady?: () => void;
  /**
   * Optional: the effective hardware profile once the scene has probed the
   * GPU and reconciled it with the real WebGL context. The same data is on the
   * container as data-gpu-class/tier/renderer/quality.
   */
  onHardware?: (profile: HardwareProfile) => void;
  /** Called only for fatal failures (WebGL unavailable / scene could not build). */
  onError?: (message: string) => void;
  /** Initial adaptive-quality state and any reduction after sustained slow frames. */
  onAdaptiveQuality?: (state: AdaptiveQualityState) => void;
  className?: string;
}

/** The subset of props the imperative scene driver consumes. */
export type BoardSceneState = Pick<
  BoardSceneProps,
  | 'position'
  | 'legalMoves'
  | 'selectedFrom'
  | 'dice'
  | 'diceNonce'
  | 'cubeValue'
  | 'cameraPreset'
  | 'interactive'
  | 'shadows'
  | 'toneMapping'
  | 'highlights'
  | 'reduceMotion'
>;

/** Colour-independent identity of a location, for comparisons/maps. */
export function locationKey(location: LocationDto): string {
  switch (location.kind) {
    case 'point':
      return `p${location.point}`;
    case 'bar':
      return 'bar';
    case 'off':
      return 'off';
  }
}
