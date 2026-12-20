import { Icon } from './Icon';
import { RulesBoardDiagram } from './RulesBoardDiagram';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

interface RulesProps {
  activeProfileName: string;
}

const TOC: { id: string; label: string }[] = [
  { id: 'rules-board', label: 'Board & numbering' },
  { id: 'rules-start', label: 'Starting position' },
  { id: 'rules-opening', label: 'Opening roll' },
  { id: 'rules-moving', label: 'Moving' },
  { id: 'rules-hits', label: 'Hitting & the bar' },
  { id: 'rules-bearoff', label: 'Bearing off' },
  { id: 'rules-cube', label: 'Doubling cube' },
  { id: 'rules-scoring', label: 'Scoring & match' },
  { id: 'rules-table', label: 'This table' },
];

/**
 * #/rules — in-app rules reference, faithful to the engine rule specification. Static text +
 * a numbered board diagram; no 3D and no interaction.
 */
export function Rules({ activeProfileName }: RulesProps) {
  const jump = (id: string) => {
    const target = document.getElementById(id);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  return (
    <div className="screen rules-screen" data-testid="rules-screen">
      <div className="screen-inner screen-inner--reading">
        <SiteHeader route="rules" activeProfileName={activeProfileName} />
        <main className="reading-main">
          <header className="reading-head">
            <p className="eyebrow">How to play</p>
            <h1 className="page-title">Rules &amp; how to play</h1>
            <p className="page-lede">
              Backgammon as this table plays it. These notes follow the rule specification the engine is tested
              against; where this table deliberately differs from tournament play, it is called out.
            </p>
            <nav className="rules-toc" aria-label="Rule sections">
              {TOC.map((item) => (
                <button key={item.id} type="button" className="rules-toc-link" onClick={() => jump(item.id)}>
                  {item.label}
                </button>
              ))}
            </nav>
          </header>

          <div className="reading-grid">
            <section className="card rule-card" id="rules-board" data-testid="rules-board-section" aria-labelledby="rules-board-title">
              <h2 className="rule-title" id="rules-board-title">
                <span className="rule-number mono">1</span>
                Board &amp; numbering
              </h2>
              <RulesBoardDiagram />
              <ul className="rule-list">
                <li>
                  <strong>24 points</strong> (long triangles) and <strong>15 checkers</strong> per side.
                </li>
                <li>
                  <strong>White</strong> (ivory) moves from 24 down to 1; white’s home board is <strong>1–6</strong>.
                </li>
                <li>
                  <strong>Black</strong> (ebony) moves from 1 up to 24; black’s home board is <strong>19–24</strong>.
                </li>
                <li>
                  The top row in the diagram is the <strong>far side</strong> (13–24, left to right); the bottom row is
                  the <strong>near side</strong> (12–1, left to right). The bar separates the two halves.
                </li>
                <li>
                  Any number of your own checkers may share a point, but only opposing checkers block — a point with
                  two or more opposing checkers cannot be landed on.
                </li>
              </ul>
            </section>

            <section className="card rule-card" id="rules-start" data-testid="rules-start-section" aria-labelledby="rules-start-title">
              <h2 className="rule-title" id="rules-start-title">
                <span className="rule-number mono">2</span>
                Starting position
              </h2>
              <div className="rules-table-wrap">
                <table className="rules-table">
                  <thead>
                    <tr>
                      <th scope="col">Side</th>
                      <th scope="col">Checkers</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">White (ivory)</th>
                      <td>24: 2 · 13: 5 · 8: 3 · 6: 5</td>
                    </tr>
                    <tr>
                      <th scope="row">Black (ebony)</th>
                      <td>1: 2 · 12: 5 · 17: 3 · 19: 5</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="rule-text">
                Every other point is empty, both bars and off-trays start empty, and the doubling cube starts at{' '}
                <strong>1</strong> in the centre, owned by neither side.
              </p>
            </section>

            <section className="card rule-card" id="rules-opening" data-testid="rules-opening-section" aria-labelledby="rules-opening-title">
              <h2 className="rule-title" id="rules-opening-title">
                <span className="rule-number mono">3</span>
                Opening roll
              </h2>
              <ul className="rule-list">
                <li>Each side rolls <strong>one die</strong>.</li>
                <li>
                  The <strong>higher die goes first</strong> and plays <strong>both</strong> dice just rolled — for
                  example, white rolls 6 and black rolls 3, and white plays 6-3. The winner does not re-roll and does
                  not play the higher die twice.
                </li>
                <li>If the two dice are equal the roll is void and both re-roll until they differ.</li>
                <li>The first turn is therefore never doubles.</li>
              </ul>
            </section>

            <section className="card rule-card" id="rules-moving" data-testid="rules-moving-section" aria-labelledby="rules-moving-title">
              <h2 className="rule-title" id="rules-moving-title">
                <span className="rule-number mono">4</span>
                Moving
              </h2>
              <ul className="rule-list">
                <li>Roll two dice. Each die is <strong>one move</strong>, played in either order.</li>
                <li>
                  <strong>Doubles</strong> are four moves of that value. A checker may move several times in a turn,
                  up to the number of dice remaining.
                </li>
                <li>
                  <strong>Use both dice whenever possible</strong> — “possible” is judged over the whole sequence of
                  moves, so playing one die may unblock the other.
                </li>
                <li>
                  If no play uses both dice: when both dice can each be played on their own, you <strong>must play
                  the higher die</strong>; if only one die can be played, you must play that one. Use as many dice as
                  you can.
                </li>
                <li>
                  If <strong>no legal move</strong> exists for either die — including a bar checker blocked on every
                  entry — the turn is <strong>passed</strong> without moving.
                </li>
                <li>A move lands exactly <em>die</em> steps away in your direction; you may not land on a point blocked by two or more opposing checkers.</li>
              </ul>
            </section>

            <section className="card rule-card" id="rules-hits" data-testid="rules-hits-section" aria-labelledby="rules-hits-title">
              <h2 className="rule-title" id="rules-hits-title">
                <span className="rule-number mono">5</span>
                Hitting &amp; the bar
              </h2>
              <ul className="rule-list">
                <li>
                  Landing on a point with exactly <strong>one opposing checker</strong> <strong>hits</strong> it: that
                  checker is placed on the <strong>bar</strong>.
                </li>
                <li>Hitting is optional. If a hit and a non-hit are both available with the same die, either may be chosen (subject to using both dice when possible).</li>
                <li>
                  A checker on the bar must <strong>re-enter before any other move</strong>. White enters black’s home
                  board, 19–24: with die <em>d</em>, at point <strong>25 − d</strong> (1→24, 6→19). Black enters white’s
                  home board, 1–6: with die <em>d</em>, at point <strong>d</strong>.
                </li>
                <li>Entry is legal only if the destination is not blocked (0 or 1 opposing checkers). If neither die allows entry, the turn passes.</li>
              </ul>
            </section>

            <section className="card rule-card" id="rules-bearoff" data-testid="rules-bearoff-section" aria-labelledby="rules-bearoff-title">
              <h2 className="rule-title" id="rules-bearoff-title">
                <span className="rule-number mono">6</span>
                Bearing off
              </h2>
              <ul className="rule-list">
                <li>
                  You may bear a checker off only when <strong>every remaining checker is in your home board</strong>{' '}
                  and you have <strong>no checker on the bar</strong>.
                </li>
                <li>
                  <strong>Exact:</strong> a die bears off a checker on the home point whose <em>need</em> equals the die
                  — white need = point number (point 6 needs 6); black need = 25 − point (point 19 needs 6).
                </li>
                <li>
                  <strong>Oversized:</strong> if no checker matches the die exactly and the die is larger than the need
                  of every occupied home point, you bear off the <strong>farthest</strong> checker (the largest need).
                  If the die is smaller than the farthest need and does not match exactly, it bears nothing off — it
                  may still be used for an internal move.
                </li>
                <li>
                  <strong>Bearing off is not mandatory.</strong> A die that can bear a checker off may instead be
                  played as a legal move within the home board.
                </li>
                <li>The first side to bear off all 15 checkers wins the game.</li>
              </ul>
            </section>

            <section className="card rule-card" id="rules-cube" data-testid="rules-cube" aria-labelledby="rules-cube-title">
              <h2 className="rule-title" id="rules-cube-title">
                <span className="rule-number mono">7</span>
                Doubling cube
              </h2>
              <ul className="rule-list">
                <li>The cube shows a stake in points: 1, 2, 4, 8, 16, 32, 64. It starts at <strong>1</strong> in the centre, owned by neither side.</li>
                <li>
                  On your turn, <strong>before rolling</strong>, you may offer the cube once. While it is centred either
                  side may make the first double; once owned, only the owner may redouble.
                </li>
                <li>
                  <strong>Accept:</strong> the cube value doubles, the accepting side becomes the owner, and the
                  offerer plays the turn’s dice at the new value.
                </li>
                <li>
                  <strong>Decline:</strong> the game ends immediately; the offering side wins a single game at the{' '}
                  <strong>pre-double</strong> cube value (no gammon check on a decline).
                </li>
                <li>
                  <strong>House variant — cap 64:</strong> this table stops at a 64-cube; a 64-cube cannot be doubled.
                  Standard backgammon has no such cap; it is here for engine simplicity.
                </li>
                <li>The cube value multiplies the points the game is worth (see scoring).</li>
              </ul>
            </section>

            <section className="card rule-card" id="rules-scoring" data-testid="rules-scoring" aria-labelledby="rules-scoring-title">
              <h2 className="rule-title" id="rules-scoring-title">
                <span className="rule-number mono">8</span>
                Scoring &amp; match
              </h2>
              <div className="rules-table-wrap">
                <table className="rules-table">
                  <thead>
                    <tr>
                      <th scope="col">Result</th>
                      <th scope="col">Condition</th>
                      <th scope="col">Multiplier</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Single</th>
                      <td>The loser has borne off at least one checker</td>
                      <td>×1</td>
                    </tr>
                    <tr>
                      <th scope="row">Gammon</th>
                      <td>The loser has borne off no checkers</td>
                      <td>×2</td>
                    </tr>
                    <tr>
                      <th scope="row">Backgammon</th>
                      <td>
                        The loser has borne off no checkers and still has a checker on the bar or in the winner’s home
                        board when the last checker is borne off
                      </td>
                      <td>×3</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="rule-text">
                <strong>Game points = cube value × multiplier.</strong> A gammon on a 4-cube is 8 points; a backgammon
                on a 2-cube is 6.
              </p>
              <ul className="rule-list">
                <li>
                  <strong>Match play:</strong> first to the chosen match length (3, 5, 7 or 11 points). Each game’s
                  points are added to the winner’s match total.
                </li>
                <li>
                  <strong>Crawford rule (on by default).</strong> After a player first reaches one point short of the
                  match target, the following game is the Crawford game: neither side may use the doubling cube. The
                  cube returns for later games. It can be turned off per table in the Lobby.
                </li>
                <li>
                  <strong>Jacoby rule (optional, off by default).</strong> While the cube is still at 1, gammons and
                  backgammons count as a single game; once a double is accepted and the cube turns, normal gammon and
                  backgammon scoring applies. It can be turned on per table in the Lobby.
                </li>
              </ul>
            </section>

            <section className="card rule-card rule-card--accent" id="rules-table" data-testid="rules-table" aria-labelledby="rules-table-title">
              <h2 className="rule-title" id="rules-table-title">
                <span className="rule-number mono">9</span>
                This table
              </h2>
              <ul className="rule-list">
                <li>
                  <strong>Doubles before rolling only.</strong> A double may be offered only at the start of your turn,
                  before the dice are rolled — never after seeing a roll.
                </li>
                <li>
                  <strong>Cube cap 64</strong> (house variant, not a standard rule). Crawford and Jacoby are match
                  options; the defaults are Crawford on and Jacoby off.
                </li>
                <li>
                  <strong>Local play only.</strong> No online play, accounts, rankings or ELO, and no money play.
                  Everything stays in this browser.
                </li>
                <li>
                  <strong>Replay.</strong> A finished game can be replayed read-only from its operation log with step and
                  scrub controls; replay never changes the result.
                </li>
                <li>
                  <strong>Tutorial.</strong> A skippable six-step tour opens on first launch and can be reopened from the
                  Lobby. Its practice drills use labelled fixture positions; they never count toward leaderboards.
                </li>
                <li>
                  <strong>Motion &amp; sound.</strong> Checker slides, hit/bar-entry arcs, dice and camera moves respect
                  Settings → Reduce motion and the system reduced-motion preference. Sounds are synthesized locally
                  with Web Audio after the first gesture.
                </li>
                <li>
                  <strong>Local computer.</strong> Three levels: Easy uses the original pip/blot heuristic and never
                  offers a double; Medium and Hard use the engine evaluator (Hard also looks at the opponent’s next
                  roll) and a heuristic cube policy. It is not a neural or strong AI, and Hard is a bounded search.
                </li>
                <li>
                  <strong>Leaderboards.</strong> Local records count completed, non-fixture games only. QA fixture
                  tables, Guest-only games and deleted identities are not ranked. Results survive terminating a table,
                  reloading and export/import.
                </li>
                <li>
                  <strong>Spec.</strong> The engine is tested against a case corpus for every rule above; the corpus is
                  the authoritative rule contract.
                </li>
              </ul>
              <div className="rule-links">
                <a className="btn btn--secondary btn--sm" href="#/leaderboard">
                  <Icon name="trophy" size={15} />
                  Local leaderboards
                </a>
                <a className="btn btn--secondary btn--sm" href="#/about">
                  <Icon name="info" size={15} />
                  About this game
                </a>
                <a className="btn btn--primary btn--sm" href="#/lobby">
                  <Icon name="play" size={15} />
                  Start a match
                </a>
              </div>
            </section>
          </div>
        </main>
        <SiteFooter />
      </div>
    </div>
  );
}
