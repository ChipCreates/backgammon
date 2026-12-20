import type { TableView } from './controller';
import { resultSidesForTable } from './identity';
import {
  getResult,
  makeResultRecord,
  removeResult,
  resultIdFor,
  upsertResult,
  type GameResultRecord,
  type ResultKind,
  type ResultsStore,
} from './results';

/**
 * App-side reconciliation between the live table and the local results ledger
 * (docs/phase1-sovereign.md §2.1). Pure/in-memory so it can be unit-tested
 * without wasm or React.
 *
 * - A game-over, non-fixture view ensures exactly one record exists for
 *   `resultIdFor(liveTableId, view.gameKey)`. An existing record's `at` is
 *   preserved, so reopening a finished table does not re-order recent results.
 * - Any other state (undo back to a pre-end state, Next game with a new
 *   gameKey, a fresh opening roll, a fixture table) removes the record for the
 *   current gameKey only. Results for other games/tables are untouched.
 * - Undo -> redo is idempotent: the same canonical id is removed and re-added.
 * - Fixtures never create records (and a stray record for the current fixture
 *   key would be cleaned up).
 */

export type ResultSyncAction = 'upserted' | 'removed' | 'none';

export interface ResultSyncOutcome {
  store: ResultsStore;
  changed: boolean;
  action: ResultSyncAction;
  /** Canonical result id for the current gameKey (null when ids are unusable). */
  id: string | null;
  record: GameResultRecord | null;
}

/** Game multiplier -> result kind, using the points actually awarded. */
export function resultKindForPoints(points: number, cubeValue: number): ResultKind {
  const cube = cubeValue > 0 ? cubeValue : 1;
  const multiplier = Math.round(points / cube);
  if (multiplier >= 3) {
    return 'backgammon';
  }
  if (multiplier === 2) {
    return 'gammon';
  }
  return 'single';
}

/**
 * Build the ledger record for a finished, non-fixture view (null otherwise).
 * `existing` supplies the original completion timestamp so re-observing the
 * same finished game keeps its position in "recent results".
 */
export function buildResultRecordForView(
  tableId: string,
  view: TableView,
  existing: GameResultRecord | undefined,
  now: number = Date.now(),
): GameResultRecord | null {
  if (view.phase.kind !== 'gameover' || view.result === null || view.fixture !== null) {
    return null;
  }
  if (tableId.trim().length === 0 || view.gameKey.trim().length === 0) {
    return null;
  }
  const cubeValue = Math.max(1, Math.round(view.position.cube.value));
  const sides = resultSidesForTable({
    mode: view.mode,
    whiteName: view.whiteName,
    blackName: view.blackName,
    identity: {
      whiteProfileId: view.whiteProfileId,
      blackProfileId: view.blackProfileId,
      blackBotId: view.blackBotId,
    },
  });
  return makeResultRecord({
    tableId,
    gameKey: view.gameKey,
    gameNumber: view.gameNumber,
    at: existing?.at ?? now,
    mode: view.mode,
    target: view.target,
    fixture: null,
    white: sides.white,
    black: sides.black,
    winner: view.result.winner,
    points: view.result.points,
    cubeValue,
    kind: resultKindForPoints(view.result.points, cubeValue),
    scoreAfter: [view.match.score[0], view.match.score[1]],
    matchOver: view.matchOver,
    matchWinner: view.matchWinner,
    crawford_enabled: view.match.crawford_enabled ?? true,
    jacoby: view.match.jacoby ?? false,
    crawford_game: view.crawfordGame === true,
  });
}

function sameRecord(a: GameResultRecord, b: GameResultRecord): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Reconcile one live table view against the results store. Returns the same
 * store object (and changed=false) when nothing needed to change.
 */
export function reconcileResult(
  store: ResultsStore,
  tableId: string,
  view: TableView,
  now: number = Date.now(),
): ResultSyncOutcome {
  if (tableId.trim().length === 0 || view.gameKey.trim().length === 0) {
    return { store, changed: false, action: 'none', id: null, record: null };
  }
  const id = resultIdFor(tableId, view.gameKey);
  const existing = getResult(store, id);
  const record = buildResultRecordForView(tableId, view, existing, now);

  if (record === null) {
    if (existing === undefined) {
      return { store, changed: false, action: 'none', id, record: null };
    }
    return { store: removeResult(store, id), changed: true, action: 'removed', id, record: null };
  }

  if (existing !== undefined && sameRecord(existing, record)) {
    return { store, changed: false, action: 'none', id, record };
  }
  return { store: upsertResult(store, record), changed: true, action: 'upserted', id, record };
}
