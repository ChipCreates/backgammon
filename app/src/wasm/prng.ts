/**
 * Wasm PRNG entry point.
 *
 * The pkg is a build artifact (gitignored). Build it first:
 *   just wasm    (wasm-pack build crates/bg-wasm --target web)
 * before running the dev server, typecheck, or vite build.
 */
import init, { prng_values } from '../../../crates/bg-wasm/pkg/bg_wasm.js';

let initPromise: Promise<unknown> | null = null;

export function initWasm(): Promise<unknown> {
  if (!initPromise) {
    initPromise = init();
  }
  return initPromise;
}

/**
 * First `count` PRNG values (f64 in [0, 1)) for `seed`.
 * The wasm boundary takes u64, so `seed` is a bigint.
 */
export function prngValues(seed: bigint, count: number): Float64Array {
  return prng_values(seed, count);
}
