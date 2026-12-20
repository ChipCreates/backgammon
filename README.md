# Tabula — Backgammon

An offline, local-table backgammon game with a photoreal 3D board built from the
user's texture pack in Blender/Cycles and rendered in Three.js, wrapped in the
Tabula HUD adapted from the Stitch designs.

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

- Rules engine: Rust (`crates/bg-core`) — verified by a pinned spec + corpus,
  brute-force cross-checks and fuzzing.
- Game boundary: `crates/bg-wasm` (seed + operation-log saves, canonical DTOs).
- Frontend: React + Vite + TypeScript; Three.js table under `app/src/three/`.
- Art: Blender 5.3 script (`tools/blender/build_board.py`) authoring geometry,
  UVs, PBR texture derivatives, Cycles AO/lightmap bakes and the beauty render.
- HUD: adapted from the Stitch designs in `assets/designs/` (generated under
  the game's former name; brand text was updated in-repo for the Tabula
  rebrand), desktop / tablet / phone layouts, self-hosted fonts and icons.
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

Prerequisites: Node 24, npm, Rust 1.99.1, `wasm-pack` (for the engine wasm
package), Python 3 with Pillow/numpy (asset pipeline + glTF validator only).

```bash
# 1. Build the wasm game facade (gitignored build output)
wasm-pack build crates/bg-wasm --target web

# 2. Install frontend deps and start the dev server
cd app
npm ci
npm run dev -- --host 127.0.0.1 --port 5174
```

Open <http://127.0.0.1:5174>.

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

### Local Leaderboards, results ledger and data ownership (Phase 1)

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
  engine is tested against. Both are in-app references; the authoritative spec
  remains `docs/rules.md`.
- **Phase 1 scope:** this phase does not add the animated tutorial, daily
  challenges, achievements, bonuses/power-ups, stronger AI or an offline PWA.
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
repository: `gen/android/keystore.properties` (gitignored) points at
`<local-release-keystore>`; its password is in
the sibling `<local-release-keystore-password>`. Back both up — updates must be
signed with the same key. This is a local release key, not a Play Store upload
key. The build signs the APK with that key (APK Signature Scheme v2).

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

## 3D pipeline

All runtime 3D assets live in `app/public/3d/` and are served at `./3d/...`.

```bash
# Rebuild textures, geometry, bakes, manifest and beauty render (headless).
# Add `-- --fast` for a quick pass or `-- --no-bake --no-render` for geometry only.
blender -b --factory-startup --python tools/blender/build_board.py
```

Outputs:

- `board.glb` — static board: walnut frame/bar, emerald felt, 24 inlaid oak and
  dark-walnut points, brass trim/hinges/plaque. Carries UV0 (materials) and UV1
  (lightmap/AO).
- `pieces.glb` — `Checker_Light`, `Checker_Dark` (lathe-turned, ringed),
  `Die` (rounded ivory, recessed dark pips) and `DoublingCube` (brass with
  gold-on-lacquer numerals), pivoted for runtime placement.
- `textures/` — albedo maps from the user's asset pack plus procedurally derived
  normal/roughness maps; brass and cube-numeral atlas are generated. No
  third-party art or HDRI downloads.
- `board_ao.webp` — 2K Cycles AO bake on UV1 (applied to the board meshes
  only; `channel = 1`, linear, `flipY = false`).
- `board_light.hdr` — 1K studio diffuse lightmap (UV1). It is used as a
  low-intensity supplement to the real-time key/fill/environment pass; see
  `docs/3d-assets.md` for bake settings and the composition decision.
- `manifest.json` — runtime source of truth for board geometry, point columns,
  stack spacing, dice/cube face normals, material and bake specs.
- `preview_table.webp` — 16:9 Cycles beauty render used in the Lobby/Settings.
  The wooden dice cups are staged in the poster and the `.blend`; they are not
  part of the playable GLBs.

The editable Blender source is saved to `assets/3d/tabula_board.blend`.
`docs/3d-art-direction.md` is the working art/technical contract;
`docs/3d-assets.md` records the actual build, bake settings, sizes and known
deviations. `docs/threejs-blender-integration.md` is the user-supplied
reference guide for the bake/glTF/compression approach.

Three.js loads the manifest and GLBs, builds the PBR material library from the
user's textures, and lights the table with a procedural studio environment,
warm key + cool rim, soft shadows and ACES tone mapping. No mesh raycasting is
used for input; clicks are resolved through a ray/plane + analytic boxes so
hit-testing matches the camera. Dice and cube top faces are set from the
manifest's face-normal maps. Input, animations and camera presets are all
driven by the engine's `Position`/`Move` DTOs.

## Verification

From the repo root unless noted:

```bash
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --workspace
python3 tools/corpus/validate.py
python3 tools/assets/check.py        # checks the original assets/build only
python3 tools/blender/validate_assets.py   # GLB/manifest/UV1/AO/HDR checks
cd app
npx tsc --noEmit
npm run lint
npm test
npm run build
npm run webgl-smoke                  # existing offscreen WebGL baseline
# With a dev server running on :5174 (npm run dev -- --host 127.0.0.1 --port 5174):
npm run ui-audit                     # screenshots + console/overflow/hardware audit at 3 viewports (Lobby/Table/Settings/Profiles/Leaderboards/Rules/About)
npm run ui-flow                      # core real-wasm gameplay E2E (undo/resume/cube/match/corrupt save/bot)
npm run ui-followup                  # hardware display, profiles, named opponents, multi-table + terminate, migration, corrupt stores
npm run ui-phase1                    # Phase 1: real game result + leaderboard, undo/redo ledger, terminate survival, export/import/clear, About/Rules
npm run ui-rebrand                   # Tabula rename: legacy storage/backup migration, new export format, brand checks
npm run ui-interaction               # canvas/touch regression: tap highlighted off tray to bear off; right-edge point destination
```

In this sandbox, the default cache/temp under `/home/user` is read-only, so
run browser/Blender commands with `TMPDIR=.work/tmp` (and
`npm_config_cache=.work/npm-cache` for npm installs). `app/scripts/ui-audit.mjs`
captures Lobby/Table/Settings/Profiles/Leaderboards/Rules/About at 1440×1024,
1024×768 and 390×884 into `.work/shots/`, records console/page/request errors,
checks for horizontal overflow and reads the hardware attributes/status plus the
data-card presence. `app/scripts/ui-flow.mjs` drives the real game through the
DOM "Moves" panel with reduced motion: opening roll/move/undo, save/resume via
Local tables, cube offer/accept/undo/decline, a full 7-point match, keyboard
bear-off, corrupt-legacy-save recovery and a casual-bot reply.
`app/scripts/ui-followup.mjs` covers hardware consistency, profile/opponent CRUD
+ validation, named human/computer names at the table and in history, hotseat
Guest/other-profile selection, multi-table reload + open/restore + terminate
cancel/confirm, legacy save migration and corrupt stores.
`app/scripts/ui-phase1.mjs` plays a real normal game to game over and verifies
the recorded ledger + leaderboards, undo removal/redo idempotence, survival
across table termination, the full backup flow (download, invalid file, cancel,
replace/reload, clear-all/cancel), seeded computer-opponent rows, corrupt
results handling, and About/Rules content + links.
`app/scripts/ui-rebrand.mjs` simulates the pre-rename storage layout (all
legacy keys), verifies the one-time migration to `tabula.*` and removal of the
old keys (profiles, settings, tables, results), checks the legacy single save
still becomes a table, verifies new `tabula-backup` exports and legacy
`tavla3d-backup` import with the rename warning, and asserts the visible brand
(no old brand on Lobby/About) and new storage keys.
`app/scripts/ui-interaction.mjs` drives real canvas pointer/touch clicks (not the
accessible move buttons): it selects a checker and clicks the highlighted off
tray to bear off on desktop, taps the tray on a phone touch context, and enters
from the bar onto far-right point 24. This is the regression for the reported
“tray highlights but the tap does nothing” bug.

Final verification evidence from the completed Phase 1 + Tabula rebrand build:

- `npx tsc --noEmit`: pass · `npm run lint` (whole app): pass · `npm test`:
  **15 files, 286 tests pass** (59 hardware, 56 scene, 27 controller, 30 UI
  helpers, 21 tables, 19 profiles, 17 backup, 16 results, 15 phase-1 identity,
  13 result-sync, 8 storage-migration, 3 bridge, 2 wasm-parity) ·
  `npm run build`: pass (one >500 kB JS chunk warning; 1.16 MB minified / 312 kB
  gzip) · `npm run webgl-smoke`: mean diff 0 / max 0.
- `npm run ui-audit`: PASS at 1440×1024, 1024×768, 390×884 on both the dev
  server and the production `vite preview` build — Lobby/Table/Settings/
  Profiles/Leaderboards/Rules/About captured (with the data card on Settings),
  no page/console/request errors, no horizontal overflow, `boardReady=true`,
  brand checks pass (title/wordmark `Tabula`, no old brand in visible text),
  hardware attributes present (`software/low/software` and the SwiftShader
  renderer on this machine), Settings "Software fallback".
- `npm run ui-flow`: PASS on dev and production preview — normal flow,
  undo/resume via Local tables, cube accept/decline/undo, 7-point match (7–0) +
  New match, keyboard `B` bear-off, corrupt-legacy-save notice, casual bot
  reply.
- `npm run ui-phase1`: PASS on dev and production preview — real normal game →
  attributed result → leaderboard rows/recent results, undo removes the record,
  redo re-adds the same canonical id (1 result, no duplicate), results survive
  table termination, export download/invalid import/cancel/import/reload (counts,
  settings, profiles, results, leaderboard), clear-all cancel/confirm resets
  defaults, seeded computer-opponent rows + match-ended badge, corrupt-results
  notice/empty leaderboard, About/Rules content and footer/nav links.
- `npm run ui-interaction`: PASS on dev and production preview — desktop click
  on the highlighted off tray bears off and ends the game; bar → right-edge
  point 24 works on the canvas; phone touch tap on the off tray bears off.
- `npm run ui-rebrand`: PASS on dev and production preview — pre-rename
  profiles/settings/tables/results keys move to `tabula.*` and the old keys are removed; the migrated leaderboard
  ranks Elena V. and Rita B.; a pre-rename `tavla3d.save.v1` still becomes a
  Local table; new export is `tabula-backup-YYYY-MM-DD.json` with app name
  Tabula; a pre-rename backup imports with a rename warning, restores the
  exported profiles/settings and leaves only `tabula.*` keys; Lobby/Footer/
  About show Tabula with no old brand.
- `npm run ui-followup`: PASS on dev and production preview — hardware display
  consistency, profiles/opponents CRUD + validation + delete/cancel +
  active/default fallback, named human/computer names in player cards and
  history (Sam vs Rita), Guest + another-profile hotseat, multi-table reload /
  open-restore / terminate cancel+confirm for non-active and active tables,
  legacy-save migration, corrupt tables/profiles stores, and starting a match
  after discarding corrupt data. Capacity 8 was additionally exercised (blocked
  with notice, terminate frees a slot, start works) and a real pre-follow-up
  `tabula.save.v1` fixture migrated/restored.
- Hardware-specific evidence (three-scene): 59 classifier/probe tests; headless
  SwiftShader reports software with 1024 shadow map and idle 0 renders; a
  spoofed NVIDIA RTX 3080 renderer string produced `hardware/high/quality =
  hardware`, DPR 2 and a 2048 shadow map on the wide desktop test stage, orbit
  inertia on and 30 checkers. Real physical-GPU verification/frame rate is
  **not** available in this GPU-less sandbox.
- Rust (unchanged by Phase 1; re-run): `cargo fmt --check` pass,
  `cargo clippy --all-targets -- -D warnings` pass, `cargo test --workspace`
  pass (76 + 5 + 5 + 3 + 21 tests; pre-existing suites untouched; doctests need
  a writable `TMPDIR` in this sandbox).
- Corpus validator: 37 cases pass. Original asset manifest/budget: 2,286,776
  bytes of 3,145,728 pass (the 3D payload lives under `app/public/3d/`, not
  `assets/build/`).
- Blender `validate_assets.py` (rebrand rebuild): **227 checks**, 0 warnings,
  0 failures, including asset id `tabula-board`, no former brand in the
  manifest and plaque engraving `TABULA`. Khronos glTF validator on the final
  GLBs: 0 errors / 0 warnings (only expected unused-UV infos because textures
  are external); board 8,934 tris / 2 UV sets, pieces 12,383 tris / 1 UV set.
  Runtime 3D payload ≈ 14.1 MB (8.4 MB textures, 4.0 MB HDR lightmap, 0.58 MB
  AO, 0.69 MB GLBs, 0.19 MB preview, 0.02 MB manifest).

Note on headless performance: Chromium here uses software WebGL
(SwiftShader). The scene now detects that, requests the high-performance
context for GPU browsers, and switches to the software quality path here (DPR
1.25/1.5, 1024 shadow map, static highlights, no orbit inertia). Idle rendering
was measured at **0 renders over 4–5 s** after the on-demand-render pass; while
actively drawing, software interaction is still slow (roughly 350–700 ms per
rendered frame in this environment), and hardware-accelerated frame rate could
not be measured (no usable GPU driver). The audit disables finite animations
for deterministic screenshots; the E2E scripts use reduced motion.

Rust and wasm layering rules live in `.rules`; the 3D work is a frontend/asset
layer and does not change `bg-core`, `bg-wasm`, or the rule corpus.

## Rename compatibility (Tavla 3D → Tabula)

This release renames the game to **Tabula**. The engine, rules, assets and
features are unchanged; the board plaque, hero render, UI, package/product
metadata, Stitch reference labels, docs and screenshots carry the new name.

Existing local data is **migrated automatically**: pre-rename `tavla3d.*`
storage keys are moved once to the `tabula.*` keys at boot and the old keys are
removed (profiles/opponents, tables, results ledger, settings and the legacy
single save). Old `tavla3d-backup` JSON files remain importable and are written
under the new keys; new exports use `tabula-backup` and
`tabula-backup-YYYY-MM-DD.json`. Backup import and Clear all local data remove
both current and pre-rename keys. Git history is not rewritten and still
contains the former name.

See [docs/rebrand-tabula.md](docs/rebrand-tabula.md) for the full mapping and
legacy exceptions.

## Repository map

```
crates/                 Rust engine, wasm facade, CLI (rules + parity)
app/src/game/           wasm controller, profiles/opponents, multi-table store, bot, notation,
                        results ledger + stats, backup format, identity/result sync
app/src/ui/             Lobby/Table/Profiles/Settings/Leaderboard/About/Rules
                        screens, data card, footer, HUD components
app/src/three/          Three.js table scene, manifest/layout/picking/selection
app/src/platform/       PlatformBridge + shared WebGL2 hardware probe
app/src/styles/         design tokens + responsive HUD CSS
app/scripts/            ui-audit, ui-flow, ui-followup, ui-phase1, ui-rebrand, ui-interaction, webgl-smoke harnesses
app/public/3d/          runtime 3D models, bakes, textures, manifest, preview
tools/blender/          reproducible Blender build + texture derivation
assets/raw, assets/build user's original textures + normalized WebP assets
assets/designs/         Stitch UI designs, 3D reference and design system
docs/                   rules, architecture, ADRs, 3D art direction/pipeline
```

## Open decisions / notes

- **Generated runtime assets:** `app/public/3d/` holds the GLB/texture/bake
  outputs so the app runs from git. They are reproducible with the Blender
  script; the original `.rules` §11 "do not commit generated files" clause was
  written before the 3D layer and this exception is recorded for the
  orchestrator rather than hidden.
- **Brand artwork:** the app icon (`assets/raw/brand/tabula_icon.webp`) and
  word art (`assets/raw/brand/tabula_wordart.webp`) were supplied by the project
  owner on 2026-12-20 for the Linux/Android icons and the README cross-device
  composite. Their generating tool/model/licence are unknown.
- **Material names:** The names used by the 3D layer (`FrameWalnut`,
  `EmeraldFelt`, `OakPoint`, `CheckerLight`, …) are 3D material slot names for
  the user-approved textures. The historical `MANIFEST.tsv` `SEMANTIC_NAME`
  column remains `TODO`; nothing was renamed in the original asset pipeline.
- **Local bot:** optional, casual, not the planned AI. See `docs/3d-assets.md`
  or the UI code for the label.
- **Hardware/GPU decision:** detection and quality tiers are defined in
  `docs/tables-profiles-hardware.md` §1 and implemented in
  `app/src/platform/hardware.ts` + `app/src/three/`. The game renders with
  WebGL2 and requests a high-performance context (the browser's GPU path); it
  does not use WebGPU and cannot force a GPU where the browser only offers
  software WebGL. The hardware branch was unit-tested and spoof-exercised with
  an NVIDIA RTX string; **real-GPU performance is unmeasured here** (no usable
  GPU driver). Hardware quality = DPR 2 / 2048 shadows on wide stages and DPR
  1.5 / 1024 shadows on compact/touch stages, animated pulse, orbit inertia;
  software = DPR 1.25/1.5, 1024 shadows, static pulse, no inertia, on-demand
  rendering.
- **Profiles/opponents:** local identities only — no accounts, online stats, ELO
  or network. Local leaderboard records are the only stats and live in
  `tabula.results.v1`. Defaults preserve the Stitch personas (Elena V. active,
  Marcus K. second player, Computer opponent). Names are captured into a table at
  start; renames apply to future tables/header and to current leaderboard rows,
  not to existing tables or the captured names in Recent results. Limits: 8
  profiles, 8 opponents, 8 tables (implementation limits, surfaced in the UI).
- **Tables/termination:** every started match is a table in `tabula.tables.v1`;
  Terminate from the Lobby list deletes that table's saved match/game progress
  after a confirmation and closes the live session if it was active. It does not
  add an in-table destructive action. `#/table` with no live session opens the
  active/most-recent saved table or starts fresh; `?seed=` starts a fresh
  deterministic table. The old `tabula.save.v1` is migrated once into a table.
- **Results/leaderboard decisions:** the ledger is separate from the 8-table store
  and survives termination/reload. One record per completed non-fixture game,
  keyed by `tableId:gameKey`; `gameKey = seedBase-(seedCursor−1)` changes on Next
  game/New match and is stable across undo/redo. Game-over ensures the record,
  leaving game-over (undo) removes that game's record, replaying re-adds the same
  id; existing `at` is preserved. Rows only for current identities with ≥1 game;
  leaderboards use current names, bots are from the bot's perspective, Guest and
  deleted identities are not ranked, matches/matches won come from match-over
  records, and the latest 12 non-fixture results are shown. A pre-Phase-1
  game-over table is counted when reopened/reconciled; earlier games in a
  match that was already partly completed cannot be reconstructed from a single
  snapshot. No online ranking/ELO is claimed.
- **Data ownership decisions:** backup = pretty JSON (`tabula-backup`, version 1)
  with profiles/opponents, tables, results and settings; export is a local file
  download; import validates the envelope and all four stores with the boot
  sanitizers, confirms with app/file/counts, replaces all local data + settings,
  clears the legacy save and reloads at `#/settings`; invalid files change
  nothing. Clear-all confirms strongly, removes profiles/tables/results/settings
  and the legacy save, and reloads to defaults. The backup is unencrypted plain
  JSON containing names/results — the UI and README say so. Import/clear reload
  specifically so a live controller cannot autosave over restored/cleared data.
- **Rules/About decisions:** Rules is an in-app summary faithful to
  `docs/rules.md` (before-roll doubles, 64-cube labelled house variant, no
  Crawford, gammon/backgammon definitions, opening roll, bar entry `25−d`); the
  spec remains authoritative. About reports only verified facts: 0.1.0 version
  from `package.json` via a Vite `define`, real-GPU performance unverified, casual
  bot, source-texture provenance unresolved (no licence invented), MIT app code
  with the LICENSE copyright holder still TODO, and no external URLs.
  Leaderboards/Rules/About use a footer (About/Rules are not top-nav items); the
  five-item top nav wraps on phones without horizontal overflow.
- **Phase 1 scope boundary:** animated how-to-play tutorial, daily challenges,
  achievements, bonuses/power-ups (separate variant, not classic), stronger AI,
  offline PWA and Play Store/AAB distribution remain deferred (Linux and arm64
  Android native shells are built; see Native Linux shell and Android release).
  The in-app Rules reference and About page are not a substitute for the planned
  tutorial.
- **Kinds of evidence:** see the final task report for screenshots, console
  audit output, glTF validation and E2E scripts. Visual quality and hardware
  claims are based on artifacts inspected/measured during the build; real-GPU
  FPS and physical-GPU hardware-path verification were not possible in this
  environment. The `?fixture=` URLs remain labelled QA seams.
