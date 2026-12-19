/**
 * Public entry point for the Tavla 3D scene layer.
 *
 * Usage (game-ui):
 *   import { BoardScene, type BoardSceneProps, type CameraPreset } from '../three';
 *
 * The DTO types exported here are structural mirrors of the engine's serde
 * JSON; the app may also pass its own structurally-compatible PositionDto /
 * MoveDto / LocationDto values.
 */

export { BoardScene } from './BoardScene';
export type {
  HardwareClass,
  HardwareProfile,
  HardwareQuality,
  HardwareTier,
} from '../platform/hardware';
export type {
  BoardSceneProps,
  BoardSceneState,
  CameraPreset,
  CubeDto,
  LocationDto,
  MoveDto,
  Player,
  PositionDto,
} from './types';
