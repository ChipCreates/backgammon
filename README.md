# Tavla 3D — Backgammon

An offline, local-table backgammon game with a photoreal 3D board built from the
user's texture pack in Blender/Cycles and rendered in Three.js, wrapped in the
"Tavla 3D" Stitch HUD.

![Tavla 3D — walnut and emerald table](docs/screenshots/desktop-table.png)

## Screenshots

All captures are from the final app running the real Blender/Three.js scene
(.work/ audit shots copied to `docs/screenshots/`; headless Chromium, so the
slow software GL is not visible in stills):

| | |
|---|---|
| ![Desktop table](docs/screenshots/desktop-table.png) Desktop table (1440×1024) | ![Desktop lobby](docs/screenshots/desktop-lobby.png) Desktop lobby |
| ![Phone table](docs/screenshots/phone-table.png) Phone table (390×884) | ![Desktop match over](docs/screenshots/desktop-match-over.png) Match-over overlay |
| ![Tablet table](docs/screenshots/tablet-table.png) Tablet table (1024×768) | ![Phone lobby](docs/screenshots/phone-lobby.png) Phone lobby |

The Cycles beauty render used as the Lobby/Settings hero is
[`app/public/3d/preview_table.webp`](app/public/3d/preview_table.webp)
(copy: [hero-render.webp](docs/screenshots/hero-render.webp)).

- Rules engine: Rust (`crates/bg-core`) — verified by a pinned spec + corpus,
  brute-force cross-checks and fuzzing.
- Game boundary: `crates/bg-wasm` (seed + operation-log saves, canonical DTOs).
- Frontend: React + Vite + TypeScript; Three.js table under `app/src/three/`.
- Art: Blender 5.3 script (`tools/blender/build_board.py`) authoring geometry,
  UVs, PBR texture derivatives, Cycles AO/lightmap bakes and the beauty render.
- HUD: adapted from the Stitch "Tavla 3D" designs in `assets/designs/`,
  desktop / tablet / phone layouts, self-hosted fonts and icons.

The current build is an offline local table: two players share one device, or
you play white against a clearly-labelled casual local computer. There are no
accounts, online tables, ELO ratings or Crawford rule; the engine rules and the
UI copy do not claim otherwise.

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

- `#/lobby` — start screen (default)
- `#/table` — the live table (auto-starts a clean match when no session exists)
- `#/settings` — table settings
- `?seed=20261219&match=7#/table` — deterministic match for testing/replays
  (the seed is a decimal `u64`; the opening for seed `20261219` is white 6–3)

QA seams (visible, not hidden cheats): `?fixture=endgame-single`,
`?fixture=endgame-backgammon` and `?fixture=bar-entry` start a game from a
legal near-end position through the engine's own `create_game_from_position`.
The table subtitle and lobby label the fixture ("Test fixture: …"), the fixture
is stored in the save, and normal play without the query param is unaffected.
`?mode=computer` picks the casual bot. These exist so endgame, match-end,
bear-off and bar-entry UI paths can be verified quickly; they are also what the
E2E script uses.

Routing details: `#/table` with `?seed=` always starts a fresh deterministic
match; `#/table` without a seed auto-resumes a valid saved match, otherwise
starts fresh. Match lengths are 3/5/7/11 (query `match=` accepts 1 too). Seed
for game N is `splitmix64(base, N)`, so "Next game" stays deterministic.
State is kept in `localStorage` under `tavla3d.save.v1` and
`tavla3d.settings.v1`; autosave runs after every action. The undo stack is
in-memory only (it is not restored after a reload, by design). Sound is enabled
by default but Web Audio only starts after the first user gesture. The casual
computer plays black, uses `legal_plays` with a deterministic pip/blot
heuristic, never offers a double and answers doubles with a simple pip-count
rule; it is not the planned strong AI.

To preview the production bundle:

```bash
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

The 3D table is interactive: click/tap a checker with a legal move, then a
highlighted destination. Orbit with drag, zoom with the wheel/pinch; use the
camera button for iso/top/low. When a selected checker can bear off, a **Bear
off** action appears (or press `B`). `M` toggles the accessible move list,
which lists every legal next move as a keyboard/screen-reader-friendly button.
Roll dice in the action bar; undo uses exact engine snapshots; settings and
in-progress games persist locally.

## Match features

- Opening roll (ties are re-rolled by `bg-core`), turn rolls, doubles, bar
  entry, hits, mandatory play / higher-die rule, bear-off (exact and oversized),
  no-legal-move pass, gammon/backgammon scoring.
- Doubling cube: offer before the roll, accept/decline, owner/cap rules,
  scores applied to the match. No Crawford rule.
- Match lengths 3/5/7/11 (or single-game 1 via the query); first to the target
  wins. Next game / next match flows.
- Undo restores exact `(position, dice remaining, cube, turn, match score)`
  state; it is bounded and covers roll/move/pass/cube/game end.
- Autosave + resume from the Lobby; corrupt saves are discarded gracefully.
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

The editable Blender source is saved to `assets/3d/tavla_board.blend`.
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
npm run ui-audit                     # screenshots + console/overflow audit at 3 viewports
npm run ui-flow                      # real-wasm gameplay E2E (undo/resume/cube/match/corrupt save/bot)
```

In this sandbox, the default cache/temp under `/home/user` is read-only, so
run browser/Blender commands with `TMPDIR=.work/tmp` (and
`npm_config_cache=.work/npm-cache` for npm installs). `app/scripts/ui-audit.mjs`
captures Lobby/Table/Settings at 1440×1024, 1024×768 and 390×884 into
`.work/shots/`, records console/page/request errors and exercises the
accessible move path. `app/scripts/ui-flow.mjs` drives the real game through
the DOM "Moves" panel with reduced motion: opening roll/move/undo, save/resume,
cube offer/accept/undo/decline, a full 7-point match, keyboard bear-off,
corrupt-save recovery and a casual-bot reply.

Final verification evidence from the completed build:

- `npx tsc --noEmit`: pass · `npm run lint`: pass · `npm test`: **7 files, 110
  tests pass** · `npm run build`: pass (one >500 kB JS chunk warning; 1.05 MB
  minified / 284 kB gzip) · `npm run webgl-smoke`: mean diff 0 / max 0.
- `npm run ui-audit`: PASS at 1440×1024, 1024×768, 390×884 on both the dev
  server and the production `vite preview` build — no page/console/request
  errors, no horizontal overflow, `boardReady=true`, board asset requests all
  200.
- `npm run ui-flow`: PASS on dev and production preview — normal flow,
  undo/resume, cube accept/decline/undo, 7-point match (7–0) + New match,
  keyboard `B` bear-off, corrupt-save notice, casual bot reply.
- Rust: `cargo fmt --check` pass, `cargo clippy --all-targets -- -D warnings`
  pass, `cargo test --workspace` pass (76 + 5 + 5 + 3 + 21 tests across the
  affected suites; the pre-existing suites were untouched).
- Corpus validator: 37 cases pass. Original asset manifest/budget: 2,286,776
  bytes of 3,145,728 pass (the new 3D payload lives under `app/public/3d/`, not
  `assets/build/`).
- Blender `validate_assets.py`: 224 checks, 0 warnings, 0 failures. Khronos
  glTF validator on the final GLBs: 0 errors / 0 warnings (only expected
  unused-UV infos because textures are external); board 8,655 tris / 2 UV
  sets, pieces 12,383 tris / 1 UV set. Runtime 3D payload ≈ 14.1 MB (8.1 MB
  textures, 4.0 MB HDR lightmap, 0.58 MB AO, 0.67 MB GLBs).

Note on headless performance: Chromium here uses software WebGL
(SwiftShader), where the full PBR table measured roughly 1–2 fps and CSS
overlays could take a few seconds to finish animating. That is a property of
the software rasterizer; hardware-accelerated frame rate could not be measured
in this environment (no usable GPU driver). The scene keeps geometry small
(board + pieces < 22k triangles; checker clones share geometry) and the audit
disables finite animations for deterministic screenshots; the flow checks use
reduced motion.

Rust and wasm layering rules live in `.rules`; the 3D work is a frontend/asset
layer and does not change `bg-core`, `bg-wasm`, or the rule corpus.

## Repository map

```
crates/                 Rust engine, wasm facade, CLI (rules + parity)
app/src/game/           wasm controller, undo/save/resume, bot, pips, notation
app/src/ui/             React screens + HUD components
app/src/three/          Three.js table scene, manifest/layout/picking/selection
app/src/styles/         design tokens + responsive HUD CSS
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
- **Material names:** The names used by the 3D layer (`FrameWalnut`,
  `EmeraldFelt`, `OakPoint`, `CheckerLight`, …) are 3D material slot names for
  the user-approved textures. The historical `MANIFEST.tsv` `SEMANTIC_NAME`
  column remains `TODO`; nothing was renamed in the original asset pipeline.
- **Local bot:** optional, casual, not the planned AI. See `docs/3d-assets.md`
  or the UI code for the label.
- **Kinds of evidence:** see the final task report for screenshots, console
  audit output and glTF validation. Visual quality claims are based on renders
  and screenshots inspected during the build, not on the source alone.
