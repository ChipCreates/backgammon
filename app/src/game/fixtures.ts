import type { Position } from './types';

/**
 * Legal near-end positions used ONLY as a documented QA/E2E seam via the
 * `?fixture=<id>` query parameter. They are built with the engine's own
 * `create_game_from_position` (which validates them), are labelled "Test
 * fixture" in the table HUD, and are never reachable through normal UI.
 *
 * - endgame-single:    white has one checker on 1 and 14 off; black has 14 on
 *                      24 and 1 off. Any roll bears white's last checker off
 *                      for a single game (1 point at the centred cube).
 * - endgame-backgammon: white as above; black has 14 on 24 and 1 on 3 (in
 *                      white's home), 0 off. Any roll is a backgammon (3 pts).
 * - bar-entry:         white has one checker on the bar and 14 in its home
 *                      board; black has 15 on 12. White must enter first.
 * - tutorial-move:     the standard starting position as a fixture; used by
 *                      the first-run tutorial's moving drill.
 * - tutorial-hit:      white can hit one of six black blots on 6–11 from
 *                      point 12; used by the tutorial's hitting drill.
 */

export interface FixtureDef {
  id: string;
  label: string;
  description: string;
  position: Position;
}

type Counts = Record<number, number>;

function build(
  white: Counts,
  black: Counts,
  opts: { whiteOff?: number; blackOff?: number; whiteBar?: number; blackBar?: number } = {},
): Position {
  const points = new Array<number>(24).fill(0);
  for (const [point, count] of Object.entries(white)) {
    points[Number(point) - 1] = count;
  }
  for (const [point, count] of Object.entries(black)) {
    points[Number(point) - 1] = -count;
  }
  return {
    points,
    bar: [opts.whiteBar ?? 0, opts.blackBar ?? 0],
    off: [opts.whiteOff ?? 0, opts.blackOff ?? 0],
    cube: { value: 1, owner: null },
    to_move: 'white',
  };
}

const FIXTURE_LIST: FixtureDef[] = [
  {
    id: 'endgame-single',
    label: 'Endgame · single',
    description: 'White has one checker on 1 and 14 off; black has one off. Any roll bears white off for a single game.',
    position: build({ 1: 1 }, { 24: 14 }, { whiteOff: 14, blackOff: 1 }),
  },
  {
    id: 'endgame-backgammon',
    label: 'Endgame · backgammon',
    description:
      'White has one checker on 1 and 14 off; black has 14 on 24 and one on 3. Any roll bears white off for a backgammon.',
    position: build({ 1: 1 }, { 24: 14, 3: 1 }, { whiteOff: 14 }),
  },
  {
    id: 'bar-entry',
    label: 'Bar entry',
    description: 'White has one checker on the bar and 14 in its home board; black has 15 on 12. White must enter first.',
    position: build({ 1: 5, 2: 5, 3: 4 }, { 12: 15 }, { whiteBar: 1 }),
  },
  {
    id: 'tutorial-move',
    label: 'Tutorial · moving',
    description: 'The standard starting position, used by the first-run tutorial to practise rolling and moving a checker.',
    position: build({ 24: 2, 13: 5, 8: 3, 6: 5 }, { 1: 2, 12: 5, 17: 3, 19: 5 }),
  },
  {
    id: 'tutorial-hit',
    label: 'Tutorial · hitting',
    description: 'White has a checker on 12 and can hit one of six black blots on 6–11; used by the first-run tutorial.',
    position: build({ 12: 1 }, { 6: 1, 7: 1, 8: 1, 9: 1, 10: 1, 11: 1, 24: 9 }, { whiteOff: 14 }),
  },
];

export const FIXTURES: Readonly<Record<string, FixtureDef>> = Object.fromEntries(
  FIXTURE_LIST.map((fixture) => [fixture.id, fixture]),
);

export const FIXTURE_IDS: readonly string[] = FIXTURE_LIST.map((fixture) => fixture.id);

/** Only known fixture ids are accepted; anything else is ignored. */
export function parseFixture(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  return Object.prototype.hasOwnProperty.call(FIXTURES, value) ? value : null;
}

export function getFixture(id: string | null | undefined): FixtureDef | null {
  if (typeof id !== 'string') {
    return null;
  }
  return FIXTURES[id] ?? null;
}
