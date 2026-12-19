import { BoardScene, type BoardSceneProps } from '../../three';

/**
 * Scene adapter: the app-facing BoardScene from app/src/three (three-scene).
 * The DTOs in src/game/types.ts are structural mirrors of the scene contract
 * (docs/3d-art-direction.md §5), so the Table passes its view state directly.
 */
export type BoardStageProps = BoardSceneProps;

export function BoardStage(props: BoardStageProps) {
  return <BoardScene {...props} />;
}
