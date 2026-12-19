import { useMemo, useState } from 'react';
import { MATCH_TARGETS, targetFromQuery, modeFromQuery, type AppQuery } from '../game/router';
import { getFixture } from '../game/fixtures';
import { playerDisplayName } from '../game/notation';
import type { GameMode, PhaseKind } from '../game/types';
import { BoardArt } from './BoardArt';
import { Icon } from './Icon';
import { SiteHeader } from './SiteHeader';
import type { ResumeSummary } from './types';

interface LobbyProps {
  query: AppQuery;
  resume: ResumeSummary | null;
  onStart: (target: number, mode: GameMode) => void;
  onResume: () => void;
  /** Shown when a saved match was corrupt and had to be discarded. */
  saveNotice: string | null;
  /** Optional Blender beauty render (`preview_table.webp`); null → SVG art. */
  heroImage: string | null;
}

const SWATCHES: { key: string; label: string }[] = [
  { key: 'walnut', label: 'Walnut frame' },
  { key: 'emerald', label: 'Emerald baize' },
  { key: 'oak', label: 'Honey oak points' },
  { key: 'roast', label: 'Roasted walnut points' },
  { key: 'ivory', label: 'Ivory checkers' },
  { key: 'ebony', label: 'Ebony checkers' },
];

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
    body: 'Play to 3, 5, 7 or 11 points. Offer and answer doubles up to 64; gammons and backgammons count. The Crawford rule is not part of this table.',
  },
];

function phaseSummary(phase: PhaseKind, toMove: 'white' | 'black', mode: GameMode, matchOver: boolean, winner: 'white' | 'black' | null): string {
  if (matchOver && winner) {
    return `${playerDisplayName(winner, mode)} won the match`;
  }
  switch (phase) {
    case 'openingroll':
      return 'Opening roll';
    case 'preroll':
      return `${playerDisplayName(toMove, mode)} to roll`;
    case 'moving':
      return `${playerDisplayName(toMove, mode)} mid-turn`;
    case 'cubeoffered':
      return 'Double on the table';
    case 'gameover':
      return 'Game over';
    default:
      return 'In progress';
  }
}

/**
 * Lobby: honest local-table hero, mode + match-length setup, Resume card and
 * material swatches. No online tables, accounts, ELO or ranked copy.
 */
export function Lobby({ query, resume, onStart, onResume, saveNotice, heroImage }: LobbyProps) {
  const [target, setTarget] = useState<number>(() => targetFromQuery(query));
  const [mode, setMode] = useState<GameMode>(() => modeFromQuery(query));
  const [heroFailed, setHeroFailed] = useState(false);
  const showHeroImage = heroImage !== null && !heroFailed;
  const fixture = getFixture(query.fixture);

  const targetLabel = useMemo(() => `Match to ${target}`, [target]);
  const modeLabel = mode === 'computer' ? 'vs casual computer' : 'two players, one device';

  const resumeDetail = resume
    ? [
        `Elena ${resume.score[0]} – ${resume.score[1]} ${resume.mode === 'computer' ? 'Computer' : 'Marcus'}`,
        `Match to ${resume.target}`,
        `Game ${resume.gameNumber}`,
        phaseSummary(resume.phase, resume.toMove, resume.mode, resume.matchOver, resume.winner),
      ]
    : [];

  return (
    <div className="screen lobby-screen" data-testid="lobby-screen">
      <div className="screen-inner">
        <SiteHeader route="lobby" />
        <main className="lobby-main">
          <section className="lobby-primary" aria-label="Start a match">
            {saveNotice !== null && (
              <div className="notice notice--alert" role="alert" data-testid="save-notice">
                <Icon name="info" size={18} />
                <span>
                  <strong>Saved match discarded.</strong> {saveNotice}
                </span>
              </div>
            )}
            <article className="card hero">
              <div className="hero-copy">
                <div className="hero-badges">
                  <span className="badge badge--primary">
                    <span className="badge-dot" aria-hidden="true" />
                    Offline local table
                  </span>
                  <span className="hero-meta mono">{targetLabel} · {modeLabel}</span>
                </div>
                <h1 className="hero-title">Start a {target}-point match</h1>
                <p className="hero-body">
                  Backgammon on a walnut-and-emerald table, played by real tournament rules. Two players share this
                  device — no accounts, no network, no ratings.
                </p>

                <div className="match-setup">
                  <div className="field">
                    <span className="field-label" id="mode-label">Opponent</span>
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

                  <div className="field">
                    <span className="field-label" id="target-label">Match length</span>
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
                </div>

                <p className="hero-hint">
                  {mode === 'computer'
                    ? 'Casual local computer: it rolls, moves and answers doubles with a simple pip-count rule. It is not the planned strong AI.'
                    : 'Elena V. plays ivory and Marcus K. plays ebony. Take turns at this table; moves are checked by the real rules engine.'}
                </p>

                <div className="hero-actions">
                  <button
                    type="button"
                    className="btn btn--primary btn--lg"
                    data-testid="start-match"
                    onClick={() => onStart(target, mode)}
                  >
                    <Icon name="play" size={18} />
                    Start match
                  </button>
                  <a className="btn btn--ghost btn--lg" href="#/settings">
                    <Icon name="sliders" size={18} />
                    Table settings
                  </a>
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

            {resume !== null && (
              <article className="card resume-card" data-testid="resume-card" aria-label="Saved match">
                <div className="resume-head">
                  <span className="resume-icon" aria-hidden="true">
                    <Icon name="clock" size={18} />
                  </span>
                  <div className="resume-copy">
                    <h2 className="resume-title">{resume.matchOver ? 'Match complete' : 'Match in progress'}</h2>
                    <p className="resume-line mono">{resumeDetail.join(' · ')}</p>
                    <p className="resume-sub">
                      {resume.mode === 'computer' ? 'Casual computer' : 'Two players'}
                      {resume.savedLabel !== '' ? ` · saved ${resume.savedLabel}` : ' · autosaved on this device'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn--brass btn--lg"
                  data-testid="resume-match"
                  onClick={onResume}
                >
                  <Icon name="undo" size={18} />
                  {resume.active ? 'Return to the table' : 'Resume match'}
                </button>
              </article>
            )}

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
            <article className="card materials-card">
              <header className="card-head">
                <h2 className="card-title">Board materials</h2>
                <span className="material-tag mono">Walnut &amp; emerald</span>
              </header>
              <div className="swatch-grid">
                {SWATCHES.map((swatch) => (
                  <div key={swatch.key} className="swatch">
                    <span className={`swatch-tile swatch-tile--${swatch.key}`} aria-hidden="true" />
                    <span className="swatch-label">{swatch.label}</span>
                  </div>
                ))}
              </div>
              <p className="materials-note">
                Photograph-based PBR materials authored for this table, lit live in the 3D scene.
              </p>
            </article>

            <article className="card note-card">
              <span className="note-icon" aria-hidden="true">
                <Icon name="info" size={18} />
              </span>
              <div>
                <h2 className="note-title">An honest local table</h2>
                <p className="note-body">
                  No online play, accounts, rankings or ELO. Everything runs on this device, and the current match
                  autosaves so you can pick it up later from Resume.
                </p>
              </div>
            </article>

            <div className="lobby-meta mono" aria-hidden="true">
              <span>TAVLA 3D</span>
              <span>LOCAL EDITION</span>
            </div>
          </aside>
        </main>
      </div>
    </div>
  );
}
