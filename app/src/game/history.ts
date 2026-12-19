import type { GameOverReason, Player } from './types';

/** One turn (or opening roll) in the match's move history. */
export interface TurnRecord {
  kind: 'turn';
  /** 1-based turn counter across the match. */
  no: number;
  player: Player;
  dice: [number, number] | null;
  /** Move tokens in the order played, e.g. `13/8`, `8/5*`, `6/off`. */
  tokens: string[];
  opening: boolean;
  /** Short note such as "Passed" or "Opening roll". */
  note?: string;
}

/** A cube / game / match event shown between turns. */
export interface EventRecord {
  kind: 'event';
  text: string;
  tone: 'cube' | 'game' | 'match' | 'info';
  player?: Player;
}

export type HistoryRecord = TurnRecord | EventRecord;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlayer(value: unknown): value is Player {
  return value === 'white' || value === 'black';
}

function sanitizeDice(value: unknown): [number, number] | null {
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 6)
  ) {
    return [value[0] as number, value[1] as number];
  }
  return null;
}

export function cloneHistory(records: readonly HistoryRecord[]): HistoryRecord[] {
  return records.map((record) =>
    record.kind === 'turn'
      ? { ...record, dice: record.dice ? ([...record.dice] as [number, number]) : null, tokens: [...record.tokens] }
      : { ...record },
  );
}

/** Drop anything malformed from untrusted stored history; never throws. */
export function sanitizeHistory(raw: unknown): HistoryRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: HistoryRecord[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    if (item.kind === 'turn') {
      if (!isPlayer(item.player)) {
        continue;
      }
      const tokens = Array.isArray(item.tokens)
        ? item.tokens.filter((token): token is string => typeof token === 'string').slice(0, 8)
        : [];
      const record: TurnRecord = {
        kind: 'turn',
        no: typeof item.no === 'number' && Number.isFinite(item.no) ? Math.max(1, Math.floor(item.no)) : out.length + 1,
        player: item.player,
        dice: sanitizeDice(item.dice),
        tokens,
        opening: item.opening === true,
      };
      if (typeof item.note === 'string' && item.note.length > 0) {
        record.note = item.note.slice(0, 120);
      }
      out.push(record);
    } else if (item.kind === 'event') {
      if (typeof item.text !== 'string' || item.text.length === 0) {
        continue;
      }
      const tone =
        item.tone === 'cube' || item.tone === 'game' || item.tone === 'match' || item.tone === 'info'
          ? item.tone
          : 'info';
      const record: EventRecord = { kind: 'event', text: item.text.slice(0, 200), tone };
      if (isPlayer(item.player)) {
        record.player = item.player;
      }
      out.push(record);
    }
  }
  return out.slice(-120);
}

/** The most recent turn record, if the history ends with one. */
export function lastTurnRecord(records: readonly HistoryRecord[]): TurnRecord | null {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (record.kind === 'turn') {
      return record;
    }
    if (record.kind === 'event' && record.tone !== 'info') {
      return null;
    }
  }
  return null;
}

export function isGameOverReason(value: unknown): value is GameOverReason {
  return value === 'bearoff' || value === 'decline';
}
