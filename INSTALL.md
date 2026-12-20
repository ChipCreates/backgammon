# Installing and building Tabula

The quickest way to play is the web app at <https://chipcreates.github.io/backgammon/>. Install it from your browser's menu and it works offline after the first visit.

This page covers running Tabula from source, building native apps and developing on it. For what the game is and how to play it, see [README.md](README.md).

![Tabula on desktop, tablet and phone](docs/screenshots/tabula-every-screen.webp)

## Options at a glance

| Platform | How |
|---|---|
| Web / PWA | Open the link above, use the release PWA zip, or build it yourself ([below](#web-development-server)) |
| Linux | Download the release AppImage, `.deb`, `.rpm` or pacman package, or build with `just shell-bundle` |
| Android | Download the signed arm64-v8a APK from Releases, or build with `just android-apk` |
| Windows | Download the MSI or NSIS installer from Releases (unsigned) |
| macOS | Download the universal DMG from Releases (unsigned; Apple Silicon and Intel) |
| iOS | No native build; use the web/PWA app |

Prebuilt downloads are on [GitHub Releases](https://github.com/ChipCreates/backgammon/releases/latest). Each release includes Linux, Windows, macOS, Android and Web/PWA assets plus `SHA256SUMS`. Windows and macOS packages are currently unsigned, so SmartScreen or Gatekeeper may warn. The Android APK is signed with the project's local release key.

## Prerequisites

- Node 24 and npm
- Rust 1.99.1 (pinned in `rust-toolchain.toml`)
- [`wasm-pack`](https://rustwasm.github.io/wasm-pack/)
- Optional: [`just`](https://github.com/casey/just) to run the project's recipes

## Web development server

```bash
git clone https://github.com/ChipCreates/backgammon.git
cd backgammon

# 1. Build the wasm game engine (output is gitignored)
wasm-pack build crates/bg-wasm --target web

# 2. Install frontend dependencies and start the dev server
cd app
npm ci
npm run dev -- --host 127.0.0.1 --port 5174
```

Open <http://127.0.0.1:5174>.

To preview a production build:

```bash
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

## Installable web app (PWA)

The PWA is deployed from `master` to <https://chipcreates.github.io/backgammon/>. To build it locally:

```bash
wasm-pack build crates/bg-wasm --target web
cd app && npm ci
npm run build:pwa      # base path /backgammon/, manifest + precaching service worker
npm run preview:pwa    # http://localhost:4173/backgammon/
```

The service worker precaches the app shell, wasm, fonts and icons. The 3D models, textures and lightmap are cached at runtime when the table first loads; after a visit that opens the table, the PWA works fully offline. The PWA build is separate from the default build, which keeps the relative base path that Tauri needs.

## Linux desktop (Tauri 2)

```bash
just shell-bundle
```

This rebuilds wasm and the frontend, then runs `npm run tauri build`. You need the Tauri Linux libraries: WebKitGTK 4.1, libsoup 3, GTK 3, librsvg and patchelf.

Output, for x86_64:

- `target/release/bg-tauri`
- `target/release/bundle/deb/Tabula_0.1.0_amd64.deb`
- `target/release/bundle/rpm/Tabula-0.1.0-1.x86_64.rpm`
- `target/release/bundle/appimage/Tabula_0.1.0_amd64.AppImage`
- `target/release/bundle/pacman/Tabula_0.1.0_x86_64.tar.gz`

**Where your data lives:** the desktop app stores everything in a bundled SQLite database, `tabula.sqlite3`, in Tauri's app data directory (on Linux, normally `~/.local/share/com.deepforge.tabula/`). The browser version uses `localStorage`. Either way, nothing leaves your device.

CI builds and tests the debug desktop shell. Tagged releases are built by `.github/workflows/release.yml`; see [RELEASING.md](RELEASING.md) for the release process and required signing secrets.

## Android (Tauri 2)

```bash
just android-apk
```

This rebuilds wasm and the frontend, then runs `npm run tauri android build -- --apk --target aarch64`. The output is:

`app/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`

(The `universal` folder name comes from Tauri. The APK contains only `arm64-v8a`.)

**Prerequisites:** the Rust Android targets from `rust-toolchain.toml`, Node 24, JDK 17, Android SDK platform 37 with build-tools, NDK 28.2.13676358 and a release keystore.

**Signing:** the keystore is not in the repository. Create `gen/android/keystore.properties` (gitignored) pointing at a keystore you keep outside the repo, and back it up, because updates must be signed with the same key. This is a local release key, not a Play Store upload key. For tagged releases, the same key is provided to the release workflow through GitHub secrets; see [RELEASING.md](RELEASING.md).

The build has been tested on a Motorola Edge 2025 (Android 16) and a 7-inch ONN tablet running LineageOS 24 (Android 17). No AAB, Play Store upload or non-arm64 builds exist.

## Development

`just` recipes mirror CI:

```bash
just check          # full verification, in CI order
just test           # Rust tests
just web-test       # frontend unit tests
just webgl-smoke    # offscreen WebGL pixel-diff baseline
```

Without `just`, the core checks are:

```bash
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --workspace
python3 tools/assets/check.py
cd app && npx tsc --noEmit && npm run lint && npm test && npm run build
```

CI runs the same checks on Linux, Windows and macOS.

### Browser and gameplay harnesses

With a dev server running on port 5174, the scripts in `app/scripts/` add end-to-end coverage:

```bash
npm run ui-audit         # screenshots plus console/overflow/hardware audit at three viewports
npm run ui-flow          # core real-wasm gameplay
npm run ui-followup      # profiles, named opponents, multi-table, migrations, corrupt stores
npm run ui-phase1        # results, leaderboards, backup/export/import/clear, About/Rules
npm run ui-rebrand       # storage and backup migration, brand checks
npm run ui-interaction   # canvas and touch input
```

The 3D scene renders on demand; checker slides, dice/cube and camera moves respect Settings → Reduce motion and the system reduced-motion preference. Sounds are synthesized locally with Web Audio after the first gesture. Headless Chromium on a machine without a GPU uses software WebGL, and the scene switches to its reduced-effects path. On hardware WebGL, the table measures real animation frame intervals and, where the browser exposes `EXT_disjoint_timer_query_webgl2`, GPU render time. Sustained slow frames reduce render scale, shadow-map detail, highlight motion and orbit inertia; Settings → Graphics & lighting shows the adaptive state. The spoofed-hardware harness exercises that path; this build environment's software WebGL path cannot. If the default cache or temp directory is read-only, set `TMPDIR=.work/tmp` and `npm_config_cache=.work/npm-cache`.

### Useful URLs

| Route | Screen |
|---|---|
| `#/lobby` | Start screen, saved tables, profile and opponent setup |
| `#/table` | The live table |
| `#/leaderboard` | Local leaderboards |
| `#/profiles` | Manage players and computer opponents |
| `#/rules` | Rules & how to play |
| `#/about` | Local-first promise, data keys, honest limits, credits |
| `#/settings` | Table settings, hardware detection, Your data |

Testing aids:

- `?seed=20261219&match=7#/table` starts a deterministic match. The seed is a decimal `u64`, and game N is seeded as `splitmix64(base, N)`.
- `?fixture=endgame-single`, `endgame-backgammon`, `bar-entry`, `tutorial-move` or `tutorial-hit` start from a legal fixture position. Fixtures are labelled in the UI, and they never count toward leaderboards. The first launch opens a skippable tutorial; the Lobby **Tutorial** button reopens it.
- `?mode=computer` picks the local computer (Easy; choose Medium or Hard in the Lobby).

### Repository map

```
crates/bg-core     Rust rules engine: moves, scoring, cube, deterministic RNG
crates/bg-wasm     wasm facade (seed + operation-log saves, canonical DTOs)
crates/bg-cli      placeholder CLI (no commands yet)
app/src/game       controller, profiles, tables, bot, results ledger, backup format
app/src/three      Three.js table scene, picking, selection
app/src/ui         Lobby, Table, Profiles, Settings, Leaderboard, About, Rules
app/src/platform   platform bridge + WebGL2 hardware probe
app/src-tauri      Tauri 2 desktop and Android shell
app/public/3d      runtime 3D models and textures
assets/            normalized runtime imagery + integrity manifest
tools/assets       asset integrity and size-budget check (run in CI)
```

Editable Blender sources, raw art and asset-generation tooling are kept outside this repository.

## Contributing

Issues and pull requests are welcome. Run `just check` (or the commands under [Development](#development)) before opening a PR.

## Releasing

Releases are built and published by `.github/workflows/release.yml` when a `v*` tag is pushed. The workflow verifies the tag against `Cargo.toml` and `app/package.json`, then builds Linux, Windows, universal macOS, signed Android and Web/PWA assets and publishes them with checksums.

See [RELEASING.md](RELEASING.md) for version bumps, tag creation, required signing secrets and the asset list.
