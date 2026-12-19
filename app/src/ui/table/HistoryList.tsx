import type { TableView } from '../../game/controller';
import { formatDice, playerShortName } from '../../game/notation';
import type { HistoryRecord } from '../../game/history';
import type { GameMode } from '../../game/types';

interface HistoryListProps {
  view: TableView;
  mode: GameMode;
  /** Show at most this many of the most recent records. */
  limit?: number;
  /** Render the heading row (off inside the moves drawer). */
  heading?: boolean;
}

function turnDetail(record: Extract<HistoryRecord, { kind: 'turn' }>): string {
  const dice = record.dice ? formatDice(record.dice) : null;
  const moves = record.tokens.join(' ');
  if (moves.length > 0) {
    return dice ? `${dice}: ${moves}` : moves;
  }
  if (record.note !== undefined && record.note !== 'Opening roll') {
    return dice ? `${dice} · ${record.note}` : record.note;
  }
  if (record.opening) {
    return dice ? `${dice} · opening roll` : 'Opening roll';
  }
  return dice ? `${dice} …` : '…';
}

/** Recent turns and events, newest first. Test hook: `recent-moves`. */
export function HistoryList({ view, mode, limit = 24, heading = true }: HistoryListProps) {
  const records = view.turns;
  const recent = records.slice(-limit).slice().reverse();
  let latestTurn: number | null = null;
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (record?.kind === 'turn') {
      latestTurn = record.no;
      break;
    }
  }
  return (
    <section className="history" data-testid="recent-moves" aria-label="Recent moves">
      {heading && (
        <header className="history-head">
          <h3 className="inspector-title">Recent moves</h3>
          <span className="history-turn-total mono" data-testid="turn-number">
            {latestTurn === null ? 'Turn —' : `Turn ${latestTurn}`}
          </span>
        </header>
      )}
      {recent.length === 0 ? (
        <p className="history-empty">No moves yet — roll to start.</p>
      ) : (
        <ol className="history-list">
          {recent.map((record, index) => (
            <li
              key={`${records.length - 1 - index}-${record.kind}`}
              className={`history-item history-item--${record.kind}${
                record.kind === 'event' ? ` history-item--${record.tone}` : ''
              }`}
            >
              {record.kind === 'event' ? (
                <>
                  <span className="history-dot" aria-hidden="true" />
                  <span className="history-event">{record.text}</span>
                </>
              ) : (
                <>
                  <span className="history-who">
                    {record.opening
                      ? `Opening · ${playerShortName(record.player, mode)}`
                      : `${record.no}. ${playerShortName(record.player, mode)}`}
                  </span>
                  <span className="history-detail mono">{turnDetail(record)}</span>
                </>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
