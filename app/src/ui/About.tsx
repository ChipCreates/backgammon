import { Icon } from './Icon';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';
import { APP_NAME, APP_VERSION } from './appInfo';

interface AboutProps {
  activeProfileName: string;
}

const STORE_KEYS: { key: string; what: string }[] = [
  { key: 'tabula.profiles.v1', what: 'Local players and named computer opponents (including the active/default choices).' },
  { key: 'tabula.tables.v1', what: 'Saved tables: captured names/identities, summaries and the wasm save for each game in progress.' },
  { key: 'tabula.results.v1', what: 'The local results ledger behind the leaderboards. Survives terminating tables and reloads.' },
  { key: 'tabula.settings.v1', what: 'Graphics, camera, highlight, dice-animation and sound preferences.' },
];

/**
 * #/about — honest, local-first product notes: what this is, what is stored,
 * how it is built, current limitations, credits/licences and links. No
 * fabricated URLs, build hashes or licence claims.
 */
export function About({ activeProfileName }: AboutProps) {
  return (
    <div className="screen about-screen" data-testid="about-screen">
      <div className="screen-inner screen-inner--reading">
        <SiteHeader route="about" activeProfileName={activeProfileName} />
        <main className="reading-main">
          <header className="reading-head about-head">
            <div>
              <p className="eyebrow">About</p>
              <h1 className="page-title">{APP_NAME}</h1>
              <p className="page-lede">
                A photoreal backgammon table for this device: real tournament rules, a 3D walnut-and-emerald board, and
                a deliberate local-first promise. No accounts, no network, no telemetry.
              </p>
            </div>
            <span className="about-version mono" data-testid="about-version">
              Version {APP_VERSION}
            </span>
          </header>

          <div className="about-grid">
            <section className="card about-card" aria-labelledby="about-what-title">
              <span className="about-card-icon" aria-hidden="true">
                <Icon name="brand" size={18} />
              </span>
              <h2 className="card-title" id="about-what-title">
                What this is
              </h2>
              <p className="about-text">
                Tabula is an offline, local-table backgammon game for the web and desktop. Two people can share the device,
                or one person can play the casual local computer. Games use the real <code>bg-core</code> rules
                engine (via WebAssembly), rendered on a Three.js table with Blender-authored models, bakes and
                photograph-based PBR materials.
              </p>
              <p className="about-text">
                It is a table, not a service: nothing is uploaded and there is no online play, ranking, ELO or
                matchmaking.
              </p>
            </section>

            <section className="card about-card about-card--accent" aria-labelledby="about-sovereign-title">
              <span className="about-card-icon" aria-hidden="true">
                <Icon name="locked" size={18} />
              </span>
              <h2 className="card-title" id="about-sovereign-title">
                Sovereign by design
              </h2>
              <ul className="about-list">
                <li>
                  <strong>No accounts, no network, no telemetry.</strong> Gameplay, profiles, saved tables, results and
                  settings all work from local data.
                </li>
                <li>
                  <strong>Self-hosted presentation.</strong> Fonts, icons, 3D models, textures and audio are bundled or
                  generated locally; there are no runtime font/icon/CDN fetches.
                </li>
                <li>
                  <strong>Your data is yours.</strong> Everything is stored locally on this device — in browser
                  localStorage on the web, and in the app’s SQLite database on Linux — and can be exported as a
                  portable JSON backup or cleared from Settings → Your data.
                </li>
                <li>
                  <strong>Honest labels.</strong> “Local leaderboards” are records of completed games on this device,
                  not an online ranking. The computer opponent is a casual heuristic, clearly labelled.
                </li>
              </ul>
            </section>

            <section className="card about-card" aria-labelledby="about-local-title">
              <span className="about-card-icon" aria-hidden="true">
                <Icon name="list" size={18} />
              </span>
              <h2 className="card-title" id="about-local-title">
                What’s local
              </h2>
              <p className="about-text">
                Names and results live on this device. Local stores are addressed by the <code>tabula.*</code> keys (browser localStorage on the web; normalized SQLite tables in the desktop app):
              </p>
              <dl className="about-keys">
                {STORE_KEYS.map((entry) => (
                  <div key={entry.key} className="about-key">
                    <dt className="mono">{entry.key}</dt>
                    <dd>{entry.what}</dd>
                  </div>
                ))}
              </dl>
              <p className="about-text about-text--small">
                A legacy single-save key (<code>tabula.save.v1</code>) is read only to migrate an older saved match
                into Local tables and is removed once migrated. Older pre-rename storage keys are migrated once to the
                current <code>tabula.*</code> keys and removed. Export a backup before clearing local data; removing
                the app’s local data (or clearing site data on the web) removes everything.
              </p>
              <div className="about-links">
                <a className="btn btn--primary btn--sm" href="#/settings">
                  <Icon name="list" size={15} />
                  Your data &amp; backup
                </a>
                <a className="btn btn--secondary btn--sm" href="#/leaderboard">
                  <Icon name="trophy" size={15} />
                  Local leaderboards
                </a>
              </div>
            </section>

            <section className="card about-card" aria-labelledby="about-built-title">
              <span className="about-card-icon" aria-hidden="true">
                <Icon name="cpu" size={18} />
              </span>
              <h2 className="card-title" id="about-built-title">
                How it’s built
              </h2>
              <ul className="about-list">
                <li>
                  <strong>Rules engine:</strong> <code>bg-core</code>, a Rust engine pinned against a rule specification
                  and test corpus.
                </li>
                <li>
                  <strong>WebAssembly facade:</strong> <code>bg-wasm</code> (wasm-bindgen) exposes the game and match
                  state, snapshots and deterministic RNG to the UI.
                </li>
                <li>
                  <strong>Front end:</strong> React + Vite + TypeScript; Three.js (WebGL2) for the live table.
                </li>
                <li>
                  <strong>Table assets:</strong> board, checkers, dice and cube modeled, baked and rendered in Blender
                  5.3 (Cycles); materials are derived from user-supplied texture assets.
                </li>
                <li>
                  <strong>Audio and icons:</strong> Web Audio synthesizes every sound; icons are inline SVG.
                </li>
              </ul>
            </section>

            <section className="card about-card" aria-labelledby="about-status-title">
              <span className="about-card-icon" aria-hidden="true">
                <Icon name="info" size={18} />
              </span>
              <h2 className="card-title" id="about-status-title">
                Honest status
              </h2>
              <ul className="about-list">
                <li>
                  <strong>Graphics:</strong> hardware detection uses a local WebGL2 probe and always requests a
                  high-performance WebGL context. With a real GPU the scene starts in full quality; if animation frame
                  pacing stays slow (measured from real frame intervals and, where available, GPU timer queries) it
                  automatically reduces render scale, shadow detail, highlight motion and orbit inertia. On software WebGL
                  (for example headless SwiftShader or a machine without GPU acceleration) it uses the reduced-effects
                  fallback from the start. The highlight pulse slows when the tab is unfocused or the device reports a low
                  battery. See Settings → Graphics &amp; lighting for what was detected and the adaptive state on this
                  device.
                </li>
                <li>
                  <strong>Real-GPU performance is unverified</strong> in the build environment this release was prepared
                  in; the software-WebGL2 path, the classifier and the adaptive-quality decision logic were what were
                  exercised here. The adaptive path itself runs only on a hardware-classified WebGL context.
                </li>
                <li>
                  <strong>Computer opponent:</strong> three local levels. Easy is the original pip/blot heuristic and
                  never offers a double; Medium and Hard use the engine evaluator (Hard also looks at the opponent’s
                  likely next roll) and a heuristic cube policy. It is not a neural network or a strong AI; Hard is
                  bounded to a short search.
                </li>
                <li>
                  <strong>First-run tour:</strong> first launch opens a skippable six-step tutorial covering the opening
                  roll, moving, hitting, the bar, bearing off and the cube; the Lobby’s Tutorial button reopens it.
                  Practice drills use labelled fixture positions and never affect leaderboards.
                </li>
                <li>
                  <strong>Motion &amp; sound:</strong> checker slides, hit/bar-entry arcs, dice and camera moves can be
                  snapped via Settings → Reduce motion or the system reduced-motion preference. Sound is synthesized
                  locally with Web Audio after the first gesture; no audio files or network requests are used.
                </li>
                <li>
                  <strong>Replay:</strong> a finished game can be replayed from its operation log with step and scrub
                  controls. Replay is read-only and never changes results or leaderboards.
                </li>
                <li>
                  <strong>Hints &amp; move review:</strong> the optional Hint button uses the Hard engine evaluator
                  without changing the game or results; after a game, completed turns are compared with the engine’s
                  preferred play and drops of 8+ evaluation points are flagged as blunders in the move review and
                  Recent moves. It is heuristic analysis, not perfect play, and never affects leaderboards.
                </li>
                <li>
                  <strong>Rules scope:</strong> match play supports the Crawford rule (on by default) and an optional
                  Jacoby rule (off by default), both selectable per table in the Lobby; the doubling cube is capped at 64
                  (a house variant of this table, not a standard rule). No money play. QA fixture starts are labelled and
                  excluded from leaderboards.
                </li>
                <li>
                  <strong>No cloud:</strong> there is no online play, sync, account system, telemetry or crash reporting.
                </li>
              </ul>
            </section>

            <section className="card about-card" aria-labelledby="about-credits-title">
              <span className="about-card-icon" aria-hidden="true">
                <Icon name="users" size={18} />
              </span>
              <h2 className="card-title" id="about-credits-title">
                Credits &amp; licences
              </h2>
              <ul className="about-list about-licences">
                <li>
                  <strong>Three.js</strong> — MIT.
                </li>
                <li>
                  <strong>React</strong> — MIT.
                </li>
                <li>
                  <strong>Fontsource fonts</strong> — Red Hat Display, Instrument Sans and Source Code Pro, SIL Open
                  Font License 1.1.
                </li>
                <li>
                  <strong>Rust crates</strong> — MIT / Apache-2.0 as recorded in the lockfile and crate metadata.
                </li>
                <li>
                  <strong>Blender</strong> — used offline as the asset-building tool (GPL); Blender itself is not
                  bundled or redistributed with the app.
                </li>
                <li>
                  <strong>App code</strong> — MIT, per the repository LICENSE file. Copyright © 2026 ChipCreates.
                </li>
                <li>
                  <strong>Source textures</strong> — supplied for this table. Some provenance fields are unknown, so no
                  licence is claimed for them beyond that record.
                </li>
              </ul>
            </section>

            <section className="card about-card about-card--links" aria-labelledby="about-links-title">
              <h2 className="card-title" id="about-links-title">
                Keep playing
              </h2>
              <div className="about-links">
                <a className="btn btn--primary btn--sm" href="#/rules" data-testid="about-rules-link">
                  <Icon name="list" size={15} />
                  How to play &amp; rules
                </a>
                <a className="btn btn--secondary btn--sm" href="#/leaderboard">
                  <Icon name="trophy" size={15} />
                  Local leaderboards
                </a>
                <a className="btn btn--secondary btn--sm" href="#/lobby">
                  <Icon name="play" size={15} />
                  Back to the Lobby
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
