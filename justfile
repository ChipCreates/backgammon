set shell := ["bash", "-eu", "-c"]

# Every recipe mirrors a CI step exactly (.rules section 12).
# The human and the agent must run identical commands.

default: check

## Full verification in CI order (deps -> frontend -> rust -> hygiene -> shell).
check: wasm wasm-node web-install web-build fmt lint test web-typecheck web-lint web-test audit tree-dup tree-core shell-build webgl-install webgl-smoke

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

## --- Shell -------------------------------------------------------------------

## Requires web-build first: Tauri embeds frontendDist at compile time.
shell-build: web-build
	cargo build -p bg-tauri

## --- Visual regression --------------------------------------------------------

webgl-install:
	cd app && npx playwright install chromium

## Offscreen render + pixel-diff baseline check. Pass extra args after the recipe,
## e.g. `just webgl-smoke -- --update-baseline`.
webgl-smoke *args:
	cd app && npm run webgl-smoke {{args}}

## --- Assets (Task B — separate session; not yet implemented) ------------------

assets:
	@echo "TODO: Task B — asset normalization pipeline" && exit 1

assets-check:
	@echo "TODO: Task B — asset budget check" && exit 1
