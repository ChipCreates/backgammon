set shell := ["bash", "-eu", "-c"]

# Build and verification recipes mirror the CI steps.

default: check

## Full verification in CI order (deps -> frontend -> rust -> hygiene -> shell).
check: wasm wasm-node web-install web-build fmt lint test web-typecheck web-lint web-test audit tree-dup tree-core assets-check shell-build webgl-install webgl-smoke

## --- Rust layers -----------------------------------------------------------

fmt:
	cargo fmt --check

lint:
	cargo clippy --all-targets -- -D warnings

test:
	cargo test --workspace

audit:
	cargo audit

tree-dup:
	cargo tree -d

tree-core:
	cargo tree -p bg-core

## --- WASM ------------------------------------------------------------------

## Web-target pkg consumed by the frontend (output gitignored).
wasm:
	wasm-pack build crates/bg-wasm --target web

## Nodejs-target pkg consumed by the vitest parity test (output gitignored).
wasm-node:
	wasm-pack build crates/bg-wasm --target nodejs --out-dir pkg-node

## --- Frontend ---------------------------------------------------------------

web-install:
	cd app && npm ci

web-typecheck:
	cd app && npx tsc --noEmit

web-lint:
	cd app && npm run lint

web-test:
	cd app && npm test

web-build:
	cd app && npm run build

## Build the installable web PWA (base /backgammon/; manifest + precaching SW).
pwa-build: wasm web-install
	cd app && npm run build:pwa

## --- Shell -------------------------------------------------------------------

## Requires web-build first: Tauri embeds frontendDist at compile time.
shell-build: web-build
	cargo build -p bg-tauri

## Native release bundles for this Linux host (deb, rpm, AppImage, pacman).
## Rebuilds wasm + frontend because Tauri embeds frontendDist at compile time.
shell-bundle: wasm web-build
	cd app && npm run tauri build

## Universal macOS release bundle (arm64 + x64). Use on a Mac.
shell-bundle-universal: wasm web-build
	cd app && npm run tauri build -- --target universal-apple-darwin

## --- Android ---------------------------------------------------------------

## Signed arm64-v8a release APK. Needs the Android SDK/NDK, JDK 17 and the
## gitignored gen/android/keystore.properties (see INSTALL.md, Android).
android-apk: wasm web-build
	cd app && npm run tauri android build -- --apk --target aarch64

## --- Visual regression --------------------------------------------------------

webgl-install:
	cd app && npx playwright install chromium

## Offscreen render + pixel-diff baseline check. Pass extra args after the recipe,
## e.g. `just webgl-smoke -- --update-baseline`.
webgl-smoke *args:
	cd app && npm run webgl-smoke {{args}}

## --- Assets -----------------------------------------------------------------

## Verify committed build/ hashes + manifest + 3 MB budget (CI-checkable).
assets-check:
	python3 tools/assets/check.py
