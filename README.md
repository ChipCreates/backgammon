# Tabula — Backgammon

An offline, local-table backgammon game with a photoreal 3D board built in
Blender/Cycles and rendered in Three.js, wrapped in the Tabula HUD.

![Tabula Backgammon on desktop, tablet and phone](docs/screenshots/tabula-every-screen.webp)

## Screenshots

All captures are from the final app running the real Blender/Three.js scene
(and the real wasm game). The headless Chromium on this GPU-less build machine
reports **Software WebGL fallback**; on a GPU-backed browser the same capture
points show **GPU acceleration** and full quality. Stills do not show the
software raster's low frame rate.

| | |
|---|---|
| ![Desktop table](docs/screenshots/desktop-table.png) Desktop table (1440×1024) | ![Desktop lobby with Local tables](docs/screenshots/desktop-lobby.png) Lobby setup, named players and Local tables |
| ![Local profiles](docs/screenshots/desktop-profiles.png) Local profiles and named computer opponents | ![Terminate confirmation](docs/screenshots/desktop-lobby-terminate.png) Terminate confirmation from the table list |
| ![Desktop settings with hardware detection](docs/screenshots/desktop-settings.png) Settings with detected hardware | ![Desktop match over](docs/screenshots/desktop-match-over.png) Match-over overlay |
| ![Phone table](docs/screenshots/phone-table.png) Phone table (390×884) | ![Phone lobby](docs/screenshots/phone-lobby.png) Phone lobby |
| ![Phone profiles](docs/screenshots/phone-profiles.png) Phone profiles | ![Tablet table](docs/screenshots/tablet-table.png) Tablet table (1024×768) |
| ![Local leaderboards](docs/screenshots/desktop-leaderboard.png) Local leaderboards (seeded local records) | ![Rules & how to play](docs/screenshots/desktop-rules.png) In-app rules reference with numbered board |
| ![About Tabula](docs/screenshots/desktop-about.png) About (sovereignty, data, credits, honest limits) | ![Your data](docs/screenshots/desktop-data-card.png) Your data: export, import, clear-all |
| ![Phone leaderboards](docs/screenshots/phone-leaderboard.png) Phone leaderboards | |

The Cycles beauty render used as the Lobby/Settings hero is
[`app/public/3d/preview_table.webp`](app/public/3d/preview_table.webp)
(copy: [hero-render.webp](docs/screenshots/hero-render.webp)).

- Rules engine: Rust (`crates/bg-core`) — verified by a test corpus, brute-force
  cross-checks and fuzzing.
- Game boundary: `crates/bg-wasm` (seed + operation-log saves, canonical DTOs).
- Frontend: React + Vite + TypeScript; Three.js table under `app/src/three/`.
- 3D art: Blender/Cycles-authored board, checkers, dice and cube; runtime
  assets live under `app/public/3d/`.
- HUD: desktop / tablet / phone layouts, self-hosted fonts and icons.
- Platform: a shared WebGL2 hardware probe (`app/src/platform/hardware.ts`)
  classifies GPU vs software rendering and drives scene quality; local profiles,
  named computer opponents and up to 8 saved tables live on this device.
- Records & sovereignty: an undo-safe local results ledger powers **Local
  Leaderboards** (players, computer opponents, recent results); Settings → **Your
  data** exports/imports a portable JSON backup and can clear all local data;
  **About** and a full in-app **Rules & how to play** reference document exactly
  what the app does and does not claim.

The current build is an offline local table: two players share one device, or
you play white against a clearly-labelled casual local computer with a name you
choose. Local profiles are labels on this device — there are no accounts,
online tables, ELO ratings or Crawford rule; the engine rules and the UI copy
do not claim otherwise.

## Quick start (web)

Prerequisites: Node 24, npm, Rust 1.99.1 and `wasm-pack` (for the engine wasm
package).

```bash
# 1. Build the wasm game facade (gitignored build output)
wasm-pack build crates/bg-wasm --target web

# 2. Install frontend deps and start the dev server
cd app
npm ci
npm run dev -- --host 127.0.0.1 --port 5174
```

Open <http://127.0.0.1:5174>.

The installable web PWA is deployed from `master` to
<https://chipcreates.github.io/backgammon/>. To build the PWA bundle locally:

```bash
wasm-pack build crates/bg-wasm --target web
cd app && npm ci
npm run build:pwa      # base /backgammon/, manifest + precaching service worker
npm run preview:pwa    # serve at http://localhost:4173/backgammon/
```

The PWA build is separate from the default native-shell build: `npm run build`
keeps the relative base required by Tauri. The service worker precaches the app
shell, wasm, fonts, icons and the full 3D asset set so the PWA loads offline
after the first visit.

Useful URLs during review:

- `#/lobby` — start screen, Local tables list and the profile/opponent setup
- `#/table` — the live table (opens the active/most recent saved table, or
  starts a fresh one when none exists)
- `#/leaderboard` — Local Leaderboards: local players, computer opponents and
  the latest completed games from the results ledger
- `#/profiles` — manage local players and name computer opponents
- `#/rules` — Rules & how to play with a numbered board diagram (also linked
  from footer, About and empty leaderboard states)
- `#/about` — what Tabula is, the local-first/sovereign promise, data keys,
  honest limits, credits/licenses and help links
- `#/settings` — table settings, table materials, detected hardware and **Your data**
  (export/import backup, clear all local data)
- `?seed=20261219&match=7#/table` — deterministic match for testing/replays
  (the seed is a decimal `u64`; the opening for seed `20261219` is white 6–3)

QA seams (visible, not hidden cheats): `?fixture=endgame-single`,
`?fixture=endgame-backgammon` and `?fixture=bar-entry` start a game from a
legal near-end position through the engine's own `create_game_from_position`.
The table subtitle and lobby label the fixture ("Test fixture: …"), the fixture
is stored in the save, and normal play without the query param is unaffected.
`?mode=computer` picks the casual bot. These exist so endgame, match-end,
bear-off and bar-entry UI paths can be verified quickly; they are also what the
E2E script uses. On fixture pages the scene is exposed as
`window.__tabulaTableScene` (dev builds always; production only under a
`?fixture=` URL) so `ui-interaction.mjs` can compute canvas/touch coordinates
and verify real point/off-tray clicks against the production bundle. Ordinary
pages expose no scene handle.

### Hardware detection and GPU use

On every page load the app runs a shared, cached WebGL2 hardware probe
(`app/src/platform/hardware.ts`) before the scene creates its renderer. It
requests a high-performance context, reads the unmasked GPU renderer/vendor
when the browser exposes it, and releases its throwaway context. The result
drives both the 3D quality mode and the visible hardware status:

- **GPU detected** (NVIDIA/AMD/Intel Arc/Apple M-series = high tier; other
  hardware = balanced): the scene requests `powerPreference: 'high-performance'`
  (so dual-GPU machines pick the discrete GPU), uses full PBR effects, animated
  legal-move highlights and orbit inertia. Wide stages use DPR cap 2 and a
  2048 shadow map; compact/touch stages (phones/tablets) automatically use DPR
  cap 1.5 and a 1024 shadow map to keep frame times down. This is the normal
  path in a hardware-accelerated browser.
- **Software fallback** (SwiftShader, llvmpipe, Microsoft Basic Render Driver,
  etc.): same WebGL2 scene, but reduced quality — DPR cap 1.25 (wide) / 1.5
  (narrow/coarse), 1024 shadow map, static highlights, no orbit inertia, and
  on-demand rendering with a cached shadow map.
- **No WebGL2**: the 3D table cannot start; the rest of the app still works.

The live probe is reconciled with the actual renderer string after context
creation, so a software real context always degrades to the fallback. The
Lobby badge and Settings → Graphics & lighting show the mode and renderer.
There is no fake "force GPU" switch, and WebGPU is not used for rendering
(the scene is WebGL2 on the detected GPU). On this GPU-less build machine the
app truthfully reports SwiftShader/software; the hardware branch was verified
with unit tests plus a spoofed-renderer harness, not with a physical GPU (real
GPU FPS remains unmeasured).

### Profiles, names and Local tables

- **Local profiles** (`#/profiles`): add, rename, delete and "Play as" local
  players. Defaults are Elena V. (active) and Marcus K. The active profile is
  the white (ivory) player and is shown in the header chip. Names are trimmed,
  whitespace-collapsed, 1–24 characters, unique within their list (case-
  insensitive), and up to 8 profiles are stored.
- **Computer opponents**: add, rename, delete and set a default named opponent
  (default "Computer"), up to 8. The Lobby "Computer opponent" select and the
  Manage opponents link use this list. The chosen name appears on the player
  card, in move history, cube/status copy and game-over text; the casual-bot tag
  stays so it is never mistaken for a person. The bot still plays black.
- **Hotseat Player 2**: pick any other local profile or "Guest".
- Names are captured into a table when it starts. Renaming a profile/opponent
  changes future tables and the header/profile UI; existing tables keep the
  names they began with (shown in each table row and in the "How names work"
  note on the Profiles screen). This keeps a table record self-contained.
- **Local tables**: every started match is a table, autosaved after every
  action; up to **8** tables are kept under `tabula.tables.v1` — in browser
  `localStorage` on the web and in the app’s SQLite database on Linux. The Lobby
  list shows captured names, mode, target,
  score, game number, phase/turn and relative save age. **Open table** restores
  the exact saved state; **Terminate** opens an accessible confirmation dialog
  (Cancel keeps it; Terminate removes only that table and closes the live
  session if it was the active one). Starting a table at the 8-table limit is
  blocked with a clear notice until one is terminated; `#/table` with no live
  session opens the saved active/most-recent table, or starts fresh if none
  exist. A full page reload of the Lobby keeps all tables; opening one restores
  its exact pips, dice remaining, cube, turn and match score.
- **Storage**: `tabula.profiles.v1`, `tabula.tables.v1`,
  `tabula.settings.v1`. The legacy single-save key `tabula.save.v1` is read
  once and migrated into a Local table, then removed. A fully corrupt profiles,
  tables or legacy payload is discarded with a visible notice and never crashes
  the app; in a partly unreadable tables store, valid records are kept and the
  damaged ones are dropped with a notice.
  Undo stays in-memory only (not restored after a reload) by design. Sound is
  enabled by default but Web Audio only starts after the first user gesture.
- The casual computer plays black, uses `legal_plays` with a deterministic
  pip/blot heuristic, never offers a double and answers doubles with a simple
  pip-count rule; it is not the planned strong AI. Match lengths are 3/5/7/11
  (query `match=` accepts 1 too). Seed for game N is `splitmix64(base, N)`, so
  "Next game" stays deterministic.

### Local leaderboards, results ledger and data ownership

- **Results ledger** (`tabula.results.v1`): every completed **non-fixture**
  game adds one record with captured names + identities (local profile / named
  computer opponent / Guest), winner, points, cube value, win kind, match score
  after the game, mode, target and a stable per-game key. The ledger is separate
  from saved tables, so it survives terminating a table, reloads, opening other
  tables and the 8-table cap.
- **Undo-safe:** a game-over table ensures its result exists; undoing the
  winning action removes that game's record; replaying the ending re-adds the
  same canonical `tableId:gameKey` record (no duplicate, no double count). Next
  game gives a new key, so the finished game's result stays. Test fixtures are
  excluded, and a fixture can never create a result.
- **Leaderboard math:** per current local profile — games, W–L, win %, gammons,
  backgammons, points won, matches / matches won, current and best win streak.
  Computer opponents are ranked from the bot's own perspective. Rows exist only
  for current identities with at least one game; sorted by wins, then win rate,
  then games, then name. Guest games count for the other participant but Guest
  is not ranked; deleted players/opponents are not ranked; current names are
  shown on leaderboard rows while Recent results keep the names captured when
  each game was played. The latest 12 completions are shown; the backup contains
  the full ledger. Leaderboards are local records of completed games on this
  device — not an online ranking.
- **Settings → Your data:** downloads a pretty-printed JSON backup
  (`tabula-backup-YYYY-MM-DD.json` with `format`, `version`, `exportedAt`,
  `app`, profiles/opponents, tables, results, settings) and imports one back.
  Import validates the envelope + all four stores with the same sanitizers used
  at boot, shows a confirmation with the file's app/counts, rejects invalid
  files without changing anything, and replaces **all** local data + settings on
  confirm, then reloads. Clear all wipes profiles/opponents, tables, results,
  settings and the legacy save after a strong confirmation, then reloads to the
  defaults. The backup is plain JSON — anyone with the file can read local names
  and results, so keep it somewhere safe.
- **About** (`#/about`) and **Rules & how to play** (`#/rules`) are footer /
  contextual links (not top-nav items, so the five-item nav stays Lobby / Table /
  Leaderboards / Profiles / Settings). About documents what is local, storage
  keys, honest limits (real-GPU performance unverified; casual bot; 64-cube cap;
  no Crawford), credits/licenses and the unresolved provenance for source
  textures. Rules contains a numbered board diagram and the pinned rules the
  engine is tested against. Both are in-app references; the engine's test corpus
  pins the same rules.
- **Current scope:** this build does not add the animated tutorial, daily
  challenges, achievements, bonuses/power-ups or stronger AI.
  Results recording begins with this build; a saved game-over table is counted
  when it is opened (earlier games in a match that already ended cannot be
  reconstructed from a single snapshot).

To preview the production bundle:

```bash
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

The 3D table is interactive: click/tap a checker with a legal move, then a
highlighted destination — or tap the highlighted off tray / right edge when a
selected checker can bear off. Orbit with drag, zoom with the wheel/pinch; use
the camera button for iso/top/low. A **Bear off** action and the `B` shortcut
remain available as alternates. `M` toggles the accessible move list,
which lists every legal next move as a keyboard/screen-reader-friendly button.
Roll dice in the action bar; undo uses exact engine snapshots; settings and
in-progress games persist locally.

## Native Linux shell (Tauri 2)

The Tauri 2 wrapper in `app/src-tauri` embeds the production web build
(`app/dist`) in a native WebKitGTK window. Game logic still runs in wasm; the
shell exposes the PRNG parity command and owns local persistence:

- **Web:** `createPlatformBridge()` returns the existing localStorage bridge.
  The web build and its data keys are unchanged.
- **Linux desktop:** the same call selects a SQLite-backed `StorageAdapter` that
  loads one snapshot at boot and write-through saves through the
  `storage_snapshot` / `storage_set` / `storage_remove` IPC commands.
- **Database:** Tauri’s app data directory holds `tabula.sqlite3` (on Linux
  normally `~/.local/share/com.deepforge.tabula/tabula.sqlite3`). SQLite 3 is
  bundled via `rusqlite`; foreign keys and WAL are enabled. Schema version 2 is
  normalized: `profiles` / `opponents` / `profile_state`, `settings`,
  `saved_tables` + `saves` + `save_settings` + `save_extras` + `save_history` +
  `save_history_tokens` + `tables_state`, `results` + `result_sides` +
  `results_state`, and `fallback_documents` for unknown or pre-rename keys.
  The frontend still exchanges the same `tabula.*` JSON documents; the shell
  maps them into these tables, and legacy single saves use the reserved
  `saves.id = 'legacy'`.
- **Upgrade path:** opening the earlier `storage_entries` key/value schema
  migrates every row into the normalized schema automatically. Malformed
  canonical payloads are kept verbatim in `fallback_documents` until the
  frontend sanitizers rewrite them. On a native first run with an empty
  database, any `tabula.*` / `tavla3d.*` keys left in the WebView’s
  localStorage by pre-SQLite builds are imported and removed.
- **Durability:** queued writes are flushed before the native window is
  destroyed. The close request is prevented until the queue drains, then the
  window is destroyed using the `core:window:allow-destroy` capability.
  Background write failures surface as a local-data notice; a failed database
  open shows a boot error.

```bash
just shell-bundle
```

This rebuilds wasm and the frontend, then runs `npm run tauri build`.
Prerequisites are Rust 1.99.1 (`rust-toolchain.toml`), Node 24, `wasm-pack`,
and the Tauri Linux system libraries (WebKitGTK 4.1, libsoup 3, GTK 3,
librsvg, patchelf). A verified x86_64 build produced:

- `target/release/bg-tauri`
- `target/release/bundle/deb/Tabula_0.1.0_amd64.deb`
- `target/release/bundle/rpm/Tabula-0.1.0-1.x86_64.rpm`
- `target/release/bundle/appimage/Tabula_0.1.0_amd64.AppImage`
- `target/release/bundle/pacman/Tabula_0.1.0_x86_64.tar.gz`

The binary and AppImage were smoke-launched on a local display with an isolated
home; both created `tabula.sqlite3`, wrote the settings, tables and results
stores, and the native binary kept them across a restart. The window close
request was then exercised over X11 and the app exited cleanly. A database
created by the previous `storage_entries` schema was migrated to version 2 on
first open. CI still builds only the debug shell (`cargo build -p bg-tauri`);
release bundles are local for now. The Android release is covered next.

## Android release (Tauri 2)

The generated Android project lives in `app/src-tauri/gen/android` and targets
`arm64-v8a` (Motorola Edge 2025 and ONN 7-inch tablet were the test devices).
The Rust shell now exposes the mobile entry point and `staticlib`/`cdylib`
crate types; CI still does not build Android.

```bash
just android-apk
```

This rebuilds wasm and the frontend, then runs
`npm run tauri android build -- --apk --target aarch64`. Output:

- `app/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`
  (the `universal` folder name is Tauri’s; it contains only `arm64-v8a`)

Build prerequisites are Rust 1.99.1 with the Android targets in
`rust-toolchain.toml`, Node 24, JDK 17, Android SDK platform 37/build-tools,
NDK 28.2.13676358, and a local release keystore. The keystore is **not** in the
repository. Create `gen/android/keystore.properties` (gitignored) pointing at a
keystore kept outside the repository and back it up — updates must be signed
with the same key. This is a local release key, not a Play Store upload key.
The build signs the APK with that key (APK Signature Scheme v2).

Android 15+ draws the WebView edge-to-edge. `MainActivity.kt` applies system-bar
and display-cutout insets to the WebView with layout margins (WebView ignores
padding for its content), keeps light system-bar icons for the always-dark UI,
and sets the window background to `#0b0f0c`.

Verified on 2026-12-20: APK installed and launched on a Motorola Edge 2025
(Android 16) and an ONN 7-inch tablet running LineageOS 24 (Android 17,
600×1024). Both rendered the 3D table. On-device checks covered opening a table,
rolling, camera-angle changes, autosave, force-stop/relaunch persistence and
`Open table` resume. The Lobby and table HUD fit both screens. No Android
AAB/Play Store upload or non-arm64 ABIs were built.

## Match features

- Opening roll (ties are re-rolled by `bg-core`), turn rolls, doubles, bar
  entry, hits, mandatory play / higher-die rule, bear-off (exact and oversized),
  no-legal-move pass, gammon/backgammon scoring.
- Doubling cube: offer before the roll, accept/decline, owner/cap rules,
  scores applied to the match. No Crawford rule.
- Match lengths 3/5/7/11 (or single-game 1 via the query); first to the target
  wins. Next game / next match flows.
- Bear-off is available by tapping the highlighted off tray / right edge, the
  **Bear off** action, or `B`; all three apply the same legal off move.
- Undo restores exact `(position, dice remaining, cube, turn, match score)`
  state; it is bounded and covers roll/move/pass/cube/game end.
- Local profiles and named computer opponents (defaults: Elena V., Marcus K.,
  Computer); up to 8 profiles, 8 opponents and 8 tables per device.
- Multi-table autosave/resume from the Lobby table list, with an accessible
  Terminate confirmation for any table (closing the live session when needed);
  legacy single saves migrate automatically; corrupt data is discarded with a
  notice and partly corrupt table lists keep their valid records.
- Hardware-detected graphics quality: GPU path uses the GPU with full effects
  and automatically lowers render scale/shadow map on compact/touch stages;
  software WebGL falls back to reduced effects; both are surfaced in the UI.
- Local Leaderboards + undo-safe results ledger (players, computer opponents,
  recent results); QA fixtures excluded; results survive termination/reload.
- Sovereign data controls: JSON backup export, validated import/replace,
  clear-all-with-confirmation; in-app About and Rules & how to play reference.
- Optional casual local computer: deterministic heuristic play using
  `legal_plays`; it is not the planned neural AI. Two-player hotseat is the
  default.

## 3D assets

Runtime 3D assets live in `app/public/3d/` and are served at `./3d/...`:
`board.glb`, `pieces.glb`, board/dice/cube textures, `board_ao.webp`,
`board_light.hdr`, `manifest.json` and the `preview_table.webp` beauty render.
The editable Blender source, raw source art and source-art generation tooling
are maintained locally and are not part of this repository.

## Verification

From the repo root unless noted:

```bash
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --workspace
python3 tools/assets/check.py
cd app
npx tsc --noEmit
npm run lint
npm test
npm run build
npm run webgl-smoke                  # offscreen WebGL baseline
```

The harnesses under `app/scripts/` add browser and gameplay coverage. With a
dev server on `:5174` (`npm run dev -- --host 127.0.0.1 --port 5174`):

```bash
npm run ui-audit                     # screenshots, console/overflow/hardware audit at three viewports
npm run ui-flow                      # core real-wasm gameplay E2E
npm run ui-followup                  # profiles, named opponents, multi-table, migrations, corrupt stores
npm run ui-phase1                    # results, leaderboards, backup/export/import/clear, About/Rules
npm run ui-rebrand                   # storage/backup migration and brand checks
npm run ui-interaction               # canvas/touch input regression
```

`ui-audit` captures Lobby / Table / Settings / Profiles / Leaderboards / Rules /
About at 1440×1024, 1024×768 and 390×884. Headless Chromium on a GPU-less
machine uses software WebGL; the scene detects that and switches to its
reduced-effects path. Real-GPU frame rates are not measured in this environment.

If the default cache/temp is read-only, use `TMPDIR=.work/tmp` (and
`npm_config_cache=.work/npm-cache` for npm installs).

## Rename compatibility (Tavla 3D → Tabula)

This release renames the game to **Tabula**. The engine, rules, assets and
features are unchanged; the board plaque, hero render, UI, package/product
metadata and screenshots carry the new name.

Existing local data is **migrated automatically**: pre-rename `tavla3d.*`
storage keys are moved once to the `tabula.*` keys at boot and the old keys are
removed (profiles/opponents, tables, results ledger, settings and the legacy
single save). Old `tavla3d-backup` JSON files remain importable and are written
under the new keys; new exports use `tabula-backup` and
`tabula-backup-YYYY-MM-DD.json`. Backup import and Clear all local data remove
both current and pre-rename keys. Git history is not rewritten and still
contains the former name.

## Repository map

```
crates/                 Rust engine, wasm facade, CLI (rules + parity)
app/src/game/           wasm controller, profiles/opponents, multi-table store, bot, notation,
                        results ledger + stats, backup format, identity/result sync
app/src/ui/             Lobby/Table/Profiles/Settings/Leaderboard/About/Rules
                        screens and HUD components
app/src/three/          Three.js table scene, manifest/layout/picking/selection
app/src/platform/       PlatformBridge + shared WebGL2 hardware probe
app/src/styles/         design tokens + responsive HUD CSS
app/scripts/            browser UI/WebGL harnesses
app/public/3d/          runtime 3D models, bakes, textures, manifest, preview
assets/build/           normalized WebP runtime imagery
assets/MANIFEST.tsv     integrity manifest for the asset build
docs/screenshots/       README captures
tools/assets/check.py   asset integrity + budget check used by CI
justfile                build and verification recipes
.github/workflows/      CI workflow
```

Internal design references, raw source art, Blender sources, asset-generation
tooling and planning notes are kept locally and are intentionally excluded from
this repository.

## License

MIT — see [LICENSE](LICENSE). Copyright (c) 2026 ChipCreates. See
[CONTRIBUTORS.md](CONTRIBUTORS.md).

Third-party crate licences are recorded in their metadata and `Cargo.lock`. The
app icon and README artwork were supplied by the project owner.
