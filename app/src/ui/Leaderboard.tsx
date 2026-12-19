import { useMemo } from 'react';
import type { ProfilesStore } from '../game/profiles';
import {
  computeLeaderboards,
  recentResults,
  type GameResultRecord,
  type LeaderRow,
  type ResultsStore,
} from '../game/results';
import {
  formatResultMode,
  formatResultTime,
  formatWinPct,
  resultMatchContext,
  resultMatchEnding,
  resultOutcomeLine,
  resultWinnerName,
} from './leaderboardUi';
import { Icon } from './Icon';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

interface LeaderboardProps {
  results: ResultsStore;
  profiles: ProfilesStore;
  activeProfileName: string;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="lb-stat">
      <dt>{label}</dt>
      <dd className="mono">{value}</dd>
    </div>
  );
}

function LeaderRowItem({
  row,
  rank,
  kind,
}: {
  row: LeaderRow;
  rank: number;
  kind: 'player' | 'bot';
}) {
  return (
    <li
      className={`lb-row${rank === 1 ? ' is-first' : ''}`}
      data-testid={kind === 'player' ? 'leaderboard-player-row' : 'leaderboard-bot-row'}
      {...(kind === 'player'
        ? { 'data-profile-name': row.name, 'data-profile-id': row.id }
        : { 'data-opponent-name': row.name, 'data-bot-id': row.id })}
      data-rank={rank}
      data-games={row.games}
      data-wins={row.wins}
      data-losses={row.losses}
    >
      <span className="lb-rank mono" aria-label={`Rank ${rank}`}>
        {rank}
      </span>
      {kind === 'player' ? (
        <span className="checker-disc checker-disc--white lb-avatar" aria-hidden="true" />
      ) : (
        <span className="lb-avatar lb-avatar--bot" aria-hidden="true">
          <Icon name="cpu" size={16} />
        </span>
      )}
      <div className="lb-who">
        <span className="lb-name">{row.name}</span>
        <span className="lb-sub">
          {kind === 'player' ? 'Local player' : 'Casual computer'}
          {row.currentStreak > 1 ? ` · ${row.currentStreak}-game streak` : ''}
        </span>
      </div>
      <dl className="lb-stats" aria-label={`${row.name} statistics`}>
        <Stat label="Games" value={String(row.games)} />
        <Stat label="W–L" value={`${row.wins}–${row.losses}`} />
        <Stat label="Win %" value={formatWinPct(row.winPct)} />
        <Stat label="Gammons" value={String(row.gammons)} />
        <Stat label="Best streak" value={String(row.bestStreak)} />
        <Stat label={kind === 'player' ? 'Matches won' : 'Matches'} value={`${row.matchesWon}/${row.matches}`} />
        <Stat label="Points" value={String(row.points)} />
      </dl>
    </li>
  );
}

function ResultRow({ result }: { result: GameResultRecord }) {
  const ending = resultMatchEnding(result);
  const date = new Date(result.at);
  const iso = Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
  return (
    <li
      className={`lb-result${ending !== null ? ' is-match-end' : ''}`}
      data-testid="leaderboard-result-row"
      data-result-id={result.id}
      data-table-id={result.tableId}
      data-game-key={result.gameKey}
      data-mode={result.mode}
    >
      <time className="lb-result-time mono" dateTime={iso}>
        {formatResultTime(result.at)}
      </time>
      <div className="lb-result-main">
        <div className="lb-result-top">
          <span className="lb-result-names">
            {result.white.name} <span className="lb-vs">vs</span> {result.black.name}
          </span>
          <span className="table-badge table-badge--mode">{formatResultMode(result.mode)}</span>
          {ending !== null && (
            <span className="lb-badge lb-badge--match">
              <Icon name="trophy" size={12} />
              Match ended
            </span>
          )}
        </div>
        <p className="lb-result-outcome">
          <strong>{resultWinnerName(result)}</strong> won {resultOutcomeLine(result)}
        </p>
        <p className="lb-result-context mono">
          {resultMatchContext(result)}
          {ending !== null ? ` · ${ending}` : ''}
        </p>
      </div>
    </li>
  );
}

/**
 * #/leaderboard — Local Leaderboards: current local players and computer
 * opponents ranked from completed, non-fixture games on this device, plus the
 * latest 12 results. Read-only: recording happens in App as games finish.
 */
export function Leaderboard({ results, profiles, activeProfileName }: LeaderboardProps) {
  const boards = useMemo(
    () => computeLeaderboards(results.results, profiles.profiles, profiles.opponents),
    [results, profiles],
  );
  const recent = useMemo(() => recentResults(results.results), [results]);
  const hasAny = results.results.length > 0;

  return (
    <div className="screen leaderboard-screen" data-testid="leaderboard-screen">
      <div className="screen-inner screen-inner--wide">
        <SiteHeader route="leaderboard" activeProfileName={activeProfileName} />
        <main className="lb-main">
          <header className="lb-head">
            <div>
              <p className="eyebrow">Local records</p>
              <h1 className="page-title">Local leaderboards</h1>
              <p className="page-lede">
                Records from completed games on this device — nothing is uploaded. Hotseat and vs-computer games count
                together, ranked by wins and then win rate. QA fixtures are excluded; deleted players and opponents are
                not ranked. Renames apply to current names, while past results keep the names captured when they were
                played.
              </p>
            </div>
            <a className="btn btn--primary" href="#/lobby" data-testid="leaderboard-lobby-link">
              <Icon name="play" size={16} />
              Start a match
            </a>
          </header>

          {!hasAny ? (
            <section className="card lb-empty" data-testid="leaderboard-empty" aria-labelledby="lb-empty-title">
              <span className="lb-empty-icon" aria-hidden="true">
                <Icon name="trophy" size={26} />
              </span>
              <h2 className="card-title" id="lb-empty-title">
                No completed games yet
              </h2>
              <p className="lb-empty-text">
                Finish a local game — two players or the casual computer — and it will appear here. Saved tables,
                leaderboards and recent results live on this device and survive terminating a table.
              </p>
              <div className="lb-empty-actions">
                <a className="btn btn--primary" href="#/lobby">
                  <Icon name="play" size={16} />
                  Go to the Lobby
                </a>
                <a className="btn btn--secondary" href="#/rules">
                  <Icon name="list" size={16} />
                  How to play &amp; rules
                </a>
              </div>
            </section>
          ) : (
            <>
              <div className="lb-grid">
                <section
                  className="card lb-card"
                  data-testid="leaderboard-players"
                  aria-labelledby="lb-players-title"
                >
                  <header className="lb-card-head">
                    <div>
                      <h2 className="card-title" id="lb-players-title">
                        Local players
                      </h2>
                      <p className="card-sub">
                        Current local profiles with at least one completed game. Ranked by wins, then win rate, then
                        games.
                      </p>
                    </div>
                    <span className="lb-count mono" data-testid="leaderboard-player-count">
                      {boards.players.length}
                    </span>
                  </header>
                  {boards.players.length === 0 ? (
                    <p className="lb-none">
                      No current local player has a completed game yet. Guest-only games and deleted profiles are not
                      ranked.
                    </p>
                  ) : (
                    <ul className="lb-rows" aria-label="Local player leaderboard">
                      {boards.players.map((row, index) => (
                        <LeaderRowItem key={row.id} row={row} rank={index + 1} kind="player" />
                      ))}
                    </ul>
                  )}
                </section>

                <section className="card lb-card" data-testid="leaderboard-bots" aria-labelledby="lb-bots-title">
                  <header className="lb-card-head">
                    <div>
                      <h2 className="card-title" id="lb-bots-title">
                        Computer opponents
                      </h2>
                      <p className="card-sub">
                        From the computer’s own perspective. Only current named opponents appear; fixtures are excluded.
                      </p>
                    </div>
                    <span className="lb-count mono" data-testid="leaderboard-bot-count">
                      {boards.bots.length}
                    </span>
                  </header>
                  {boards.bots.length === 0 ? (
                    <p className="lb-none">
                      No current computer opponent has a completed game yet. Games against deleted opponents are not
                      ranked.
                    </p>
                  ) : (
                    <ul className="lb-rows" aria-label="Computer opponent leaderboard">
                      {boards.bots.map((row, index) => (
                        <LeaderRowItem key={row.id} row={row} rank={index + 1} kind="bot" />
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              <section className="card lb-card" data-testid="leaderboard-results" aria-labelledby="lb-results-title">
                <header className="lb-card-head">
                  <div>
                    <h2 className="card-title" id="lb-results-title">
                      Recent results
                    </h2>
                    <p className="card-sub">
                      The latest 12 completed non-fixture games, newest first. Names are those captured when each game
                      was played; times are local.
                    </p>
                  </div>
                  <span className="lb-count mono" data-testid="leaderboard-result-count">
                    {recent.length}
                  </span>
                </header>
                {recent.length === 0 ? (
                  <p className="lb-none">No non-fixture results to show yet.</p>
                ) : (
                  <ol className="lb-results">
                    {recent.map((result) => (
                      <ResultRow key={result.id} result={result} />
                    ))}
                  </ol>
                )}
              </section>

              <p className="lb-footnote">
                Leaderboards are built only from games completed on this device. Results are recorded when a game ends
                and removed again if that ending is undone; QA fixtures never count. <a href="#/settings">Your data</a>{' '}
                lets you export or clear them.
              </p>
            </>
          )}
        </main>
        <SiteFooter />
      </div>
    </div>
  );
}
