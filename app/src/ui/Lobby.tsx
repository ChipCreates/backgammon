import { useCallback, useEffect, useMemo, useState } from 'react';
import { getFixture } from '../game/fixtures';
import { GUEST_NAME } from '../game/names';
import {
  activeOpponent,
  activeProfile,
  player2Options,
  type ProfilesStore,
} from '../game/profiles';
import { MATCH_TARGETS, modeFromQuery, targetFromQuery, type AppQuery } from '../game/router';
import {
  MAX_TABLES,
  describeTablePhase,
  relativeTimeLabel,
  tableModeLabel,
  tableScore,
  tableTitle,
  type TableRecord,
  type TablesStore,
} from '../game/tables';
import type { BotDifficulty, GameMode, StartMatchArgs } from '../game/types';
import type { HardwareProfile } from '../platform/hardware';
import { BoardArt } from './BoardArt';
import { ConfirmDialog } from './ConfirmDialog';
import { hardwareCopy } from './hardwareUi';
import { Icon } from './Icon';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';
import { Toggle } from './Toggle';
import { TutorialDialog, markTutorialSeen, shouldAutoOpenTutorial } from './Tutorial';
import { scheduleBoardScenePrefetch } from './table/sceneLoader';

interface LobbyProps {
  query: AppQuery;
  profiles: ProfilesStore;
  tables: TablesStore;
  /** Id of the live in-memory table, if any (drives the "At table" badge + open label). */
  liveTableId: string | null;
  /** Corrupt-store / migration notice (role=alert, `save-notice`). */
  notice: string | null;
  /** Termination / capacity feedback (role=status, `table-notice`). */
  tableNotice: string | null;
  onDismissTableNotice: () => void;
  onStart: (args: StartMatchArgs) => void;
  onOpenTable: (id: string) => void;
  onTerminateTable: (id: string) => void;
  onSetActiveOpponent: (id: string) => void;
  /** Optional Blender beauty render (`preview_table.webp`); null → SVG art. */
  heroImage: string | null;
  hardware: HardwareProfile;
}

const FEATURES: { icon: 'dice' | 'bearOff' | 'trophy'; title: string; body: string }[] = [
  {
    icon: 'dice',
    title: 'Roll, then move',
    body: 'Tap a checker and a highlighted point — or open Moves and pick any legal move from the list. The engine enforces both dice and the higher-die rule.',
  },
  {
    icon: 'bearOff',
    title: 'Bar & bear off',
    body: 'Re-enter from the bar first. When a checker can come off, a Bear off button appears — press B on the keyboard to take it.',
  },
  {
    icon: 'trophy',
    title: 'Matches & the cube',
    body: 'Play to 3, 5, 7 or 11 points. Offer and answer doubles up to 64; gammons and backgammons count. Crawford is on by default; the optional Jacoby rule counts gammons single until the cube is turned.',
  },
];

/**
 * Lobby: honest local-table hero, named setup (active profile, hotseat player 2
 * or named computer opponent), the multi-table "Local tables" list with
 * open/terminate and hardware status.
 */
export function Lobby({
  query,
  profiles,
  tables,
  liveTableId,
  notice,
  tableNotice,
  onDismissTableNotice,
  onStart,
  onOpenTable,
  onTerminateTable,
  onSetActiveOpponent,
  heroImage,
  hardware,
}: LobbyProps) {
  const [target, setTarget] = useState<number>(() => targetFromQuery(query));
  const [mode, setMode] = useState<GameMode>(() => modeFromQuery(query));
  const [crawford, setCrawford] = useState(true);
  const [jacoby, setJacoby] = useState(false);
  const [botLevel, setBotLevel] = useState<BotDifficulty>('easy');
  const [player2Id, setPlayer2Id] = useState<string>(() => {
    const first = player2Options(profiles)[0];
    return first !== undefined ? first.id : 'guest';
  });
  const [pendingTerminate, setPendingTerminate] = useState<TableRecord | null>(null);
  const [heroFailed, setHeroFailed] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(() => shouldAutoOpenTutorial());

  const closeTutorial = useCallback(() => {
    markTutorialSeen();
    setTutorialOpen(false);
  }, []);

  const showHeroImage = heroImage !== null && !heroFailed;
  const fixture = getFixture(query.fixture);
  const whiteProfile = activeProfile(profiles);
  const opponent = activeOpponent(profiles);
  const otherProfiles = player2Options(profiles);
  // "Guest" is a valid selection; only a removed profile id falls back.
  const effectivePlayer2Id =
    player2Id === 'guest' || otherProfiles.some((profile) => profile.id === player2Id)
      ? player2Id
      : (otherProfiles[0]?.id ?? 'guest');
  const secondPlayerName =
    effectivePlayer2Id === 'guest'
      ? GUEST_NAME
      : (otherProfiles.find((profile) => profile.id === effectivePlayer2Id)?.name ?? GUEST_NAME);
  const whiteName = whiteProfile.name;
  const blackName = mode === 'computer' ? opponent.name : secondPlayerName;
  const atCapacity = tables.tables.length >= MAX_TABLES;
  const hw = hardwareCopy(hardware);
  const records = tables.tables;

  // Warm the lazily-loaded 3D scene once the Lobby is idle, so starting a table
  // does not wait for the Three.js chunk to arrive.
  useEffect(() => scheduleBoardScenePrefetch(), []);

  // Keep the hotseat selection valid if the active profile (and therefore the
  // list of other profiles) changes while the Lobby stays mounted.
  useEffect(() => {
    if (player2Id !== 'guest' && !otherProfiles.some((profile) => profile.id === player2Id)) {
      setPlayer2Id(otherProfiles[0]?.id ?? 'guest');
    }
  }, [otherProfiles, player2Id]);

  const targetLabel = useMemo(() => `Match to ${target}`, [target]);
  const levelLabel: Record<BotDifficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  const modeLabel = mode === 'computer' ? `vs ${levelLabel[botLevel]} computer` : 'two players, one device';

  const handleStart = () => {
    const secondProfile =
      effectivePlayer2Id === 'guest'
        ? undefined
        : otherProfiles.find((profile) => profile.id === effectivePlayer2Id);
    onStart({
      target,
      mode,
      crawford,
      jacoby,
      botLevel,
      whiteName,
      blackName,
      whiteProfileId: whiteProfile.id,
      blackProfileId: mode === 'computer' ? null : (secondProfile?.id ?? null),
      blackBotId: mode === 'computer' ? opponent.id : null,
    });
  };

  const fixtureRecord = pendingTerminate !== null ? getFixture(pendingTerminate.summary.fixture) : null;

  return (
    <div className="screen lobby-screen" data-testid="lobby-screen">
      <div className="screen-inner">
        <SiteHeader route="lobby" activeProfileName={whiteName} />
        <main className="lobby-main">
          <section
            className={`lobby-primary${records.length > 0 ? ' lobby-primary--has-tables' : ''}`}
            aria-label="Start a match"
          >
            {notice !== null && (
              <div className="notice notice--alert" role="alert" data-testid="save-notice">
                <Icon name="info" size={18} />
                <span>{notice}</span>
              </div>
            )}

            <article className="card hero">
              <div className="hero-copy">
                <div className="hero-badges">
                  <span className="badge badge--primary">
                    <span className="badge-dot" aria-hidden="true" />
                    Offline local table
                  </span>
                  <span className="hero-meta mono">
                    {targetLabel} · {modeLabel}
                  </span>
                </div>
                <h1 className="hero-title">Start a {target}-point match</h1>
                <p className="hero-body">
                  Backgammon on a walnut-and-emerald table, played by real tournament rules. Everything stays on
                  this device — no accounts, no network, no ratings.
                </p>

                <div className="match-setup">
                  <div className="field field--player">
                    <span className="field-label">Playing as</span>
                    <div className="player-pick">
                      <span className="checker-disc checker-disc--white player-pick-avatar" aria-hidden="true" />
                      <span className="player-pick-name" data-testid="playing-as">
                        {whiteName}
                      </span>
                      <a className="field-link" href="#/profiles" data-testid="manage-profiles">
                        Manage profiles
                      </a>
                    </div>
                  </div>

                  <div className="field field--mode">
                    <span className="field-label" id="mode-label">
                      Opponent
                    </span>
                    <div className="segmented" role="group" aria-labelledby="mode-label">
                      <button
                        type="button"
                        className={`segmented-btn${mode === 'hotseat' ? ' is-active' : ''}`}
                        aria-pressed={mode === 'hotseat'}
                        data-testid="mode-hotseat"
                        onClick={() => setMode('hotseat')}
                      >
                        <Icon name="users" size={16} />
                        Two players
                      </button>
                      <button
                        type="button"
                        className={`segmented-btn${mode === 'computer' ? ' is-active' : ''}`}
                        aria-pressed={mode === 'computer'}
                        data-testid="mode-computer"
                        onClick={() => setMode('computer')}
                      >
                        <Icon name="cpu" size={16} />
                        Computer
                      </button>
                    </div>
                  </div>

                  {mode === 'computer' ? (
                    <>
                      <div className="field">
                        <span className="field-label" id="opponent-label">
                          Computer opponent
                        </span>
                        <div className="select-row">
                          <select
                            className="select"
                            data-testid="opponent-select"
                            aria-labelledby="opponent-label"
                            value={opponent.id}
                            onChange={(event) => onSetActiveOpponent(event.target.value)}
                          >
                            {profiles.opponents.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </select>
                          <a className="field-link" href="#/profiles" data-testid="manage-opponents">
                            Manage opponents
                          </a>
                        </div>
                      </div>
                      <div className="field">
                        <span className="field-label" id="bot-level-label">
                          Computer level
                        </span>
                        <div className="segmented segmented--compact" role="group" aria-labelledby="bot-level-label">
                          {(['easy', 'medium', 'hard'] as const).map((level) => (
                            <button
                              key={level}
                              type="button"
                              className={`segmented-btn${botLevel === level ? ' is-active' : ''}`}
                              aria-pressed={botLevel === level}
                              data-testid={`bot-level-${level}`}
                              onClick={() => setBotLevel(level)}
                            >
                              {levelLabel[level]}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="field">
                      <span className="field-label" id="player2-label">
                        Player 2
                      </span>
                      <select
                        className="select"
                        data-testid="player2-select"
                        aria-labelledby="player2-label"
                        value={effectivePlayer2Id}
                        onChange={(event) => setPlayer2Id(event.target.value)}
                      >
                        {otherProfiles.map((profile) => (
                          <option key={profile.id} value={profile.id}>
                            {profile.name}
                          </option>
                        ))}
                        <option value="guest">{GUEST_NAME}</option>
                      </select>
                    </div>
                  )}

                  <div className="field">
                    <span className="field-label" id="target-label">
                      Match length
                    </span>
                    <div className="segmented segmented--numbers" role="group" aria-labelledby="target-label">
                      {MATCH_TARGETS.map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={`segmented-btn${target === n ? ' is-active' : ''}`}
                          aria-pressed={target === n}
                          data-testid={`target-option-${n}`}
                          aria-label={`Match to ${n} points`}
                          onClick={() => setTarget(n)}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field field--rules">
                    <span className="field-label">Match rules</span>
                    <div className="match-rules">
                      <div className="match-rule-row">
                        <div className="match-rule-copy">
                          <strong>Crawford rule</strong>
                          <span>The game after a player reaches one point from the match target is played without the cube.</span>
                        </div>
                        <Toggle
                          label="Crawford rule"
                          checked={crawford}
                          onChange={setCrawford}
                          testId="option-crawford"
                        />
                      </div>
                      <div className="match-rule-row">
                        <div className="match-rule-copy">
                          <strong>Jacoby rule</strong>
                          <span>While the cube is still at 1, gammons and backgammons count as a single game.</span>
                        </div>
                        <Toggle
                          label="Jacoby rule"
                          checked={jacoby}
                          onChange={setJacoby}
                          testId="option-jacoby"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <p className="hero-hint">
                  {mode === 'computer'
                    ? `${whiteName} plays ivory against ${blackName}, a local ${levelLabel[botLevel]} computer. Easy uses the original pip/blot heuristic; Medium/Hard use the engine evaluator, with Hard also looking at the opponent's next roll.`
                    : `${whiteName} plays ivory and ${blackName} plays ebony. Take turns at this table; moves are checked by the real rules engine.`}
                </p>

                <div className="hero-actions">
                  <button
                    type="button"
                    className={`btn btn--primary btn--lg${atCapacity ? ' is-limit' : ''}`}
                    data-testid="start-match"
                    data-limit={atCapacity ? 'true' : undefined}
                    aria-describedby={atCapacity ? 'tables-full' : undefined}
                    title={
                      atCapacity
                        ? `Table limit reached (${MAX_TABLES}). Terminate a table to start a new match.`
                        : 'Start a new table with the selected players'
                    }
                    onClick={handleStart}
                  >
                    <Icon name="play" size={18} />
                    Start match
                  </button>
                  <a className="btn btn--ghost btn--lg" href="#/settings">
                    <Icon name="sliders" size={18} />
                    Table settings
                  </a>
                  <button
                    type="button"
                    className="btn btn--ghost btn--lg"
                    data-testid="tutorial-open"
                    onClick={() => setTutorialOpen(true)}
                  >
                    <Icon name="info" size={18} />
                    Tutorial
                  </button>
                </div>
              </div>

              <div className="hero-visual">
                <div className="hero-visual-frame">
                  {showHeroImage ? (
                    <img
                      className="hero-visual-img"
                      src={heroImage}
                      alt="Walnut and emerald 3D backgammon board with ivory and ebony checkers"
                      onError={() => setHeroFailed(true)}
                    />
                  ) : (
                    <BoardArt className="hero-art" />
                  )}
                </div>
                <div className="hero-visual-caption mono">Walnut · Emerald baize · Ivory &amp; ebony</div>
              </div>
            </article>

            {fixture !== null && (
              <div className="notice notice--fixture" data-testid="fixture-notice" role="status">
                <Icon name="info" size={16} />
                <span>
                  <strong>Test fixture mode:</strong> {fixture.label} — {fixture.description} Started from the{' '}
                  <code>?fixture={fixture.id}</code> query parameter; not part of normal play.
                </span>
              </div>
            )}

            <section className="tables-section card" data-testid="tables-section" aria-labelledby="tables-heading">
              <header className="tables-head">
                <div className="tables-heading">
                  <span className="tables-heading-icon" aria-hidden="true">
                    <Icon name="list" size={18} />
                  </span>
                  <div>
                    <h2 className="card-title" id="tables-heading">
                      Local tables
                    </h2>
                    <p className="card-sub">
                      Saved on this device — autosaved as you play. Open one to continue, or terminate it to free the
                      slot.
                    </p>
                  </div>
                </div>
                <span className="tables-count mono" data-testid="tables-count">
                  {records.length} of {MAX_TABLES}
                </span>
              </header>

              {tableNotice !== null && (
                <div className="tables-notice" role="status" aria-live="polite">
                  <span data-testid="table-notice">
                    <Icon name="info" size={15} />
                    {tableNotice}
                  </span>
                  <button
                    type="button"
                    className="tables-notice-dismiss"
                    aria-label="Dismiss notice"
                    onClick={onDismissTableNotice}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              )}

              {atCapacity && (
                <p className="tables-full" id="tables-full" data-testid="tables-full" role="status">
                  <Icon name="info" size={15} />
                  Table limit reached ({MAX_TABLES}). Terminate a table to start a new match.
                </p>
              )}

              {records.length === 0 ? (
                <div className="tables-empty" data-testid="tables-empty">
                  <span className="tables-empty-icon" aria-hidden="true">
                    <Icon name="dice" size={22} />
                  </span>
                  <div>
                    <p className="tables-empty-title">No saved tables yet</p>
                    <p className="tables-empty-body">
                      Start a match and it will appear here, autosaved on this device so you can come back to it later.
                    </p>
                  </div>
                </div>
              ) : (
                <ul className="table-list" data-testid="table-list">
                  {records.map((record) => {
                    const live = record.id === liveTableId;
                    const recordFixture = getFixture(record.summary.fixture);
                    const modeLabelForTable = tableModeLabel(record);
                    return (
                      <li
                        key={record.id}
                        className={`table-item${live ? ' is-live' : ''}`}
                        data-testid="table-item"
                        data-table-id={record.id}
                        data-active={live ? 'true' : 'false'}
                        data-mode={record.mode}
                        data-player-names={`${record.whiteName} vs ${record.blackName}`}
                      >
                        <div className="table-item-main">
                          <div className="table-item-top">
                            <span className="table-avatar-pair" aria-hidden="true">
                              <span className="checker-disc checker-disc--white" />
                              <span className="checker-disc checker-disc--black" />
                            </span>
                            <h3 className="table-names">{tableTitle(record)}</h3>
                            {live && (
                              <span className="table-badge table-badge--live">
                                <span className="badge-dot" aria-hidden="true" />
                                At table
                              </span>
                            )}
                            <span className="table-badge table-badge--mode" data-testid="table-mode">
                              {modeLabelForTable}
                            </span>
                            {recordFixture !== null && (
                              <span className="table-badge table-badge--fixture" data-testid="table-fixture">
                                {recordFixture.label}
                              </span>
                            )}
                          </div>
                          <p className="table-meta mono">
                            <span>Match to {record.target}</span>
                            <span className="dot-sep" aria-hidden="true">
                              ·
                            </span>
                            <span>Game {record.summary.gameNumber}</span>
                            <span className="dot-sep" aria-hidden="true">
                              ·
                            </span>
                            <span>Score {tableScore(record)}</span>
                            <span className="dot-sep" aria-hidden="true">
                              ·
                            </span>
                            <span data-testid="table-phase">{describeTablePhase(record)}</span>
                          </p>
                          <p className="table-subline">
                            <span className="table-updated">
                              {live ? 'Live on this device' : `saved ${relativeTimeLabel(record.updatedAt)}`}
                            </span>
                          </p>
                        </div>
                        <div className="table-item-actions">
                          <button
                            type="button"
                            className="btn btn--primary btn--sm table-open"
                            data-testid="open-table"
                            onClick={() => onOpenTable(record.id)}
                            aria-label={`${live ? 'Return to' : 'Open'} table: ${tableTitle(record)}`}
                          >
                            <Icon name={live ? 'arrowRight' : 'play'} size={15} />
                            {live ? 'Return to table' : 'Open table'}
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm table-terminate"
                            data-testid="terminate-table"
                            onClick={() => setPendingTerminate(record)}
                            aria-label={`Terminate table: ${tableTitle(record)}`}
                            title="Terminate this table"
                          >
                            <Icon name="trash" size={15} />
                            Terminate
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <div className="feature-grid">
              {FEATURES.map((feature) => (
                <article key={feature.title} className="card feature-card">
                  <span className="feature-icon" aria-hidden="true">
                    <Icon name={feature.icon} size={20} />
                  </span>
                  <h3 className="feature-title">{feature.title}</h3>
                  <p className="feature-body">{feature.body}</p>
                </article>
              ))}
            </div>
          </section>

          <aside className="lobby-side" aria-label="Table details">
            <article className="card hardware-card" aria-label="Graphics hardware">
              <div className="hardware-row">
                <span className="hardware-icon" aria-hidden="true">
                  <Icon name="cpu" size={18} />
                </span>
                <div className="hardware-copy">
                  <span className="hardware-eyebrow">Graphics</span>
                  <span
                    className={`hardware-badge hardware-badge--${hw.quality}`}
                    data-testid="hardware-badge"
                    data-hardware-class={hardware.class}
                  >
                    {hw.badge}
                  </span>
                </div>
              </div>
              <p className="hardware-note" data-testid="hardware-note">
                {hw.explanation}
              </p>
            </article>

            <article className="card note-card">
              <span className="note-icon" aria-hidden="true">
                <Icon name="info" size={18} />
              </span>
              <div>
                <h2 className="note-title">An honest local table</h2>
                <p className="note-body">
                  No online play, accounts, rankings or ELO. Tables, names and settings live on this device only.
                  Profiles are labels, not accounts — nothing is sent anywhere.
                </p>
              </div>
            </article>

            <div className="lobby-meta mono" aria-hidden="true">
              <span>TABULA</span>
              <span>LOCAL EDITION</span>
            </div>
          </aside>
        </main>
        <SiteFooter />
      </div>

      {tutorialOpen && <TutorialDialog onClose={closeTutorial} />}

      {pendingTerminate !== null && (
        <ConfirmDialog
          title="Terminate this table?"
          icon="trash"
          testId="terminate-dialog"
          confirmTestId="terminate-table-confirm"
          cancelTestId="terminate-table-cancel"
          confirmLabel="Terminate table"
          cancelLabel="Keep table"
          onConfirm={() => {
            const targetId = pendingTerminate.id;
            setPendingTerminate(null);
            onTerminateTable(targetId);
          }}
          onCancel={() => setPendingTerminate(null)}
          body={
            <>
              <p>
                <strong>
                  {pendingTerminate.whiteName} vs {pendingTerminate.blackName}
                </strong>{' '}
                · Match to {pendingTerminate.target} · Score {tableScore(pendingTerminate)} · Game{' '}
                {pendingTerminate.summary.gameNumber}
                {fixtureRecord !== null ? ` · Test fixture: ${fixtureRecord.label}` : ''}
              </p>
              <p className="confirm-hint">
                Its match and game progress will be deleted from this device. This cannot be undone. Other tables are
                not affected.
                {pendingTerminate.id === liveTableId ? ' This table is open at the moment, so it will be closed.' : ''}
              </p>
            </>
          }
        />
      )}
    </div>
  );
}
