import { Component, lazy, Suspense, type ReactNode } from 'react';
import type { BoardSceneProps } from '../../three';
import { loadBoardScene } from './sceneLoader';

/**
 * Scene adapter: the app-facing BoardScene from app/src/three (three-scene).
 * The DTOs in src/game/types.ts are structural mirrors of the scene contract
 * (docs/3d-art-direction.md §5), so the Table passes its view state directly.
 *
 * The scene (and with it Three.js, ~0.9 MB of JS) is code-split: the Lobby,
 * Profiles, Leaderboard, Rules and About screens never download it. Table
 * already shows a "Lighting the table…" overlay until `onReady` fires, so the
 * extra chunk fetch reuses that loading state.
 */
export type BoardStageProps = BoardSceneProps;

const BoardScene = lazy(() => loadBoardScene().then((m) => ({ default: m.BoardScene })));

interface BoundaryProps {
  onError?: (message: string) => void;
  children: ReactNode;
}

/** A failed chunk fetch (offline before first cache, bad deploy) must not blank the table. */
class SceneChunkBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    this.props.onError?.(error instanceof Error ? error.message : 'Could not load the 3D table');
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export function BoardStage(props: BoardStageProps) {
  return (
    <SceneChunkBoundary onError={props.onError}>
      <Suspense fallback={null}>
        <BoardScene {...props} />
      </Suspense>
    </SceneChunkBoundary>
  );
}
