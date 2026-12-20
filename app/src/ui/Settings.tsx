import { useState } from 'react';
import type { ProfilesStore } from '../game/profiles';
import type { ResultsStore } from '../game/results';
import { CAMERA_LABELS, CAMERA_PRESETS, type Settings as SettingsState } from '../game/settings';
import type { TablesStore } from '../game/tables';
import type { CameraPreset } from '../game/types';
import type { StorageAdapter } from '../platform/bridge';
import type { HardwareProfile } from '../platform/hardware';
import type { AdaptiveQualityState } from '../platform/adaptiveQuality';
import { BoardArt } from './BoardArt';
import { DataCard } from './DataCard';
import { hardwareCopy } from './hardwareUi';
import { Icon } from './Icon';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';
import { Toggle } from './Toggle';

interface SettingsProps {
  settings: SettingsState;
  onChange: (patch: Partial<SettingsState>) => void;
  onReset: () => void;
  heroImage: string | null;
  /** Active local profile name for the header chip. */
  activeProfileName: string;
  /** Shared hardware probe result (same profile the 3D scene uses). */
  hardware: HardwareProfile;
  /** Last adaptive-quality state reported by the table scene, if it has run. */
  adaptiveQuality: AdaptiveQualityState | null;
  /** Current local stores for the "Your data" card (counts, export, import, clear). */
  profiles: ProfilesStore;
  tables: TablesStore;
  results: ResultsStore;
  storage: StorageAdapter;
  /** Reload the app at #/settings after import/clear. */
  onReload: () => void;
}

const SWATCHES: { key: string; label: string }[] = [
  { key: 'walnut', label: 'Walnut frame' },
  { key: 'emerald', label: 'Emerald baize' },
  { key: 'oak', label: 'Honey oak points' },
  { key: 'roast', label: 'Roasted walnut points' },
  { key: 'ivory', label: 'Ivory checkers' },
  { key: 'ebony', label: 'Ebony checkers' },
];

const MATERIALS: { label: string; value: string }[] = [
  { label: 'Frame', value: 'Walnut' },
  { label: 'Playing surface', value: 'Emerald baize' },
  { label: 'Points', value: 'Honey oak & roasted walnut' },
  { label: 'Checkers', value: 'Ivory & ebony' },
  { label: 'Backdrop', value: 'Charcoal linen' },
];

/** Settings: every switch is wired to the live table/audio and persisted. */
export function Settings({
  settings,
  onChange,
  onReset,
  heroImage,
  activeProfileName,
  hardware,
  adaptiveQuality,
  profiles,
  tables,
  results,
  storage,
  onReload,
}: SettingsProps) {
  const [heroFailed, setHeroFailed] = useState(false);
  const showHeroImage = heroImage !== null && !heroFailed;
  const hw = hardwareCopy(hardware);
  const adaptiveMode = adaptiveQuality?.mode ?? 'unmeasured';
  const adaptiveLabel =
    hw.quality === 'software'
      ? 'Not applied — software WebGL already runs the reduced-effects path.'
      : adaptiveQuality === null
        ? 'Not measured yet — open a table to monitor animation frame pacing.'
        : adaptiveQuality.mode === 'reduced'
          ? `Reduced — ${adaptiveQuality.reason}. Render scale, shadow detail, highlight motion and orbit inertia were lowered.`
          : 'Full — no sustained slow animation frames detected.';
  return (
    <div className="screen settings-screen" data-testid="settings-screen">
      <div className="screen-inner">
        <SiteHeader route="settings" activeProfileName={activeProfileName} />
        <main className="settings-main">
          <header className="settings-head">
            <div>
              <h1 className="page-title">Settings</h1>
              <p className="page-lede">
                Tune the table to your room. Changes apply immediately and are remembered on this device.
              </p>
            </div>
            <span className="saved-pill" data-testid="settings-saved" role="status">
              <Icon name="check" size={14} />
              Saved on this device
            </span>
          </header>

          <div className="settings-grid">
            <section className="settings-col" aria-label="Table preferences">
              <article className="card settings-card">
                <header className="card-head">
                  <div>
                    <h2 className="card-title">Graphics &amp; lighting</h2>
                    <p className="card-sub">How the 3D table is lit, shadowed and opened.</p>
                  </div>
                  <span className="material-tag mono">Live</span>
                </header>

                <div className="setting-row">
                  <div className="setting-copy">
                    <h3 className="setting-title">Soft contact shadows</h3>
                    <p className="setting-sub">Soft PCF shadows under the checkers, dice and frame.</p>
                  </div>
                  <Toggle
                    label="Soft contact shadows"
                    checked={settings.shadows}
                    onChange={(next) => onChange({ shadows: next })}
                    testId="setting-shadows"
                  />
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <h3 className="setting-title">ACES filmic tone mapping</h3>
                    <p className="setting-sub">Balanced studio highlights on ivory, brass and walnut.</p>
                  </div>
                  <Toggle
                    label="ACES filmic tone mapping"
                    checked={settings.toneMapping}
                    onChange={(next) => onChange({ toneMapping: next })}
                    testId="setting-tone-mapping"
                  />
                </div>

                <div className="setting-row setting-row--last">
                  <div className="setting-copy">
                    <h3 className="setting-title" id="default-camera-label">Default camera angle</h3>
                    <p className="setting-sub">The view a table opens with. Cycle any time with 3D Camera.</p>
                  </div>
                  <div className="segmented segmented--compact" role="group" aria-labelledby="default-camera-label">
                    {CAMERA_PRESETS.map((preset: CameraPreset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`segmented-btn${settings.camera === preset ? ' is-active' : ''}`}
                        aria-pressed={settings.camera === preset}
                        data-testid={`setting-camera-${preset}`}
                        onClick={() => onChange({ camera: preset })}
                      >
                        {CAMERA_LABELS[preset]}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className="hardware-panel"
                  data-testid="hardware-panel"
                  data-hardware-class={hardware.class}
                  aria-label="Detected hardware"
                >
                  <div className="hardware-panel-head">
                    <div>
                      <h3 className="setting-title">Detected hardware</h3>
                      <p className="setting-sub">
                        One shared probe with the 3D scene. The table requests a high-performance WebGL context; there is no fake
                        &ldquo;force GPU&rdquo; switch.
                      </p>
                    </div>
                    <span
                      className={`hardware-status-pill hardware-status-pill--${hw.quality}`}
                      data-testid="hardware-status"
                      data-hardware-quality={hw.quality}
                    >
                      {hw.status}
                    </span>
                  </div>
                  <dl className="hardware-facts">
                    <div className="hardware-fact">
                      <dt>Renderer</dt>
                      <dd data-testid="hardware-renderer">{hw.renderer}</dd>
                    </div>
                    <div className="hardware-fact">
                      <dt>Quality tier</dt>
                      <dd data-testid="hardware-tier" data-tier={hw.tierValue}>
                        {hw.tier}
                      </dd>
                    </div>
                    {hw.vendor !== '' && (
                      <div className="hardware-fact">
                        <dt>Vendor</dt>
                        <dd>{hw.vendor}</dd>
                      </div>
                    )}
                    <div className="hardware-fact">
                      <dt>Adaptive quality</dt>
                      <dd data-testid="adaptive-quality" data-adaptive-quality={adaptiveMode}>
                        {adaptiveLabel}
                      </dd>
                    </div>
                  </dl>
                  <p className="hardware-explanation">{hw.explanation}</p>
                  <p className="hardware-disclaimer">
                    Rendering is WebGL2 on the detected GPU when one is available. WebGPU is not used; the probe is
                    per page load, so reload after changing browser or hardware acceleration settings.
                  </p>
                </div>
              </article>

              <article className="card settings-card">
                <header className="card-head">
                  <div>
                    <h2 className="card-title">Gameplay &amp; sound</h2>
                    <p className="card-sub">Guidance on the board and the table&apos;s voice.</p>
                  </div>
                </header>

                <div className="setting-row">
                  <div className="setting-copy">
                    <h3 className="setting-title">Legal move highlights</h3>
                    <p className="setting-sub">Glow the checkers you can move and the points they can reach.</p>
                  </div>
                  <Toggle
                    label="Legal move highlights"
                    checked={settings.highlights}
                    onChange={(next) => onChange({ highlights: next })}
                    testId="setting-highlights"
                  />
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <h3 className="setting-title">3D dice animation</h3>
                    <p className="setting-sub">Tumble the ivory dice when a new roll arrives. Off snaps them into place.</p>
                  </div>
                  <Toggle
                    label="3D dice animation"
                    checked={settings.diceAnimation}
                    onChange={(next) => onChange({ diceAnimation: next })}
                    testId="setting-dice-animation"
                  />
                </div>

                <div className="setting-row">
                  <div className="setting-copy">
                    <h3 className="setting-title">Reduce motion</h3>
                    <p className="setting-sub">
                      Snap checker slides, bar-entry arcs, camera moves and dice tumbles instead of animating them.
                      The system reduced-motion preference is also respected.
                    </p>
                  </div>
                  <Toggle
                    label="Reduce motion"
                    checked={settings.reduceMotion}
                    onChange={(next) => onChange({ reduceMotion: next })}
                    testId="setting-reduce-motion"
                  />
                </div>

                <div className="setting-row setting-row--last">
                  <div className="setting-copy">
                    <h3 className="setting-title">Sound effects</h3>
                    <p className="setting-sub">Synthesized dice, checker clicks and chimes. Starts after your first tap.</p>
                  </div>
                  <Toggle
                    label="Sound effects"
                    checked={settings.sound}
                    onChange={(next) => onChange({ sound: next })}
                    testId="setting-sound"
                  />
                </div>
              </article>
            </section>

            <aside className="settings-col" aria-label="Table materials">
              <article className="card material-card">
                <header className="card-head">
                  <h2 className="card-title">Table materials</h2>
                  <span className="material-tag mono">Walnut &amp; emerald</span>
                </header>
                <div className="material-visual">
                  {showHeroImage ? (
                    <img
                      className="hero-visual-img"
                      src={heroImage}
                      alt="The walnut and emerald table"
                      onError={() => setHeroFailed(true)}
                    />
                  ) : (
                    <BoardArt className="hero-art" />
                  )}
                </div>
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
                <dl className="material-list">
                  {MATERIALS.map((row) => (
                    <div key={row.label} className="material-row">
                      <dt>{row.label}</dt>
                      <dd>{row.value}</dd>
                    </div>
                  ))}
                </dl>
                <button
                  type="button"
                  className="btn btn--secondary btn--block"
                  data-testid="setting-reset"
                  onClick={onReset}
                >
                  <Icon name="refresh" size={16} />
                  Reset to defaults
                </button>
                <p className="settings-footnote">
                  Sound is synthesized in the browser — there are no audio downloads. Reduced-motion preferences
                  shorten dice tumbles automatically.
                </p>
              </article>

              <DataCard
                profiles={profiles}
                tables={tables}
                results={results}
                settings={settings}
                storage={storage}
                onReload={onReload}
              />

              <div className="settings-links">
                <a className="btn btn--ghost btn--block" href="#/lobby">
                  <Icon name="arrowRight" size={16} />
                  Back to the lobby
                </a>
                <a className="btn btn--ghost btn--block" href="#/rules">
                  <Icon name="list" size={16} />
                  How to play &amp; rules
                </a>
                <a className="btn btn--ghost btn--block" href="#/about">
                  <Icon name="info" size={16} />
                  About this game
                </a>
              </div>
            </aside>
          </div>
        </main>
        <SiteFooter />
      </div>
    </div>
  );
}
