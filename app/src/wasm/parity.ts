/**
 * Single-execution-path smoke test: the wasm PRNG stream and the native IPC
 * stream must be identical, because both call the same bg-core f64 helper.
 */
import { invoke } from '@tauri-apps/api/core';
import { initWasm, prngValues } from './prng';

export type ParityMode = 'tauri' | 'web';

export interface ParityResult {
  mode: ParityMode;
  /** null when native IPC is unavailable (web-only mode). */
  match: boolean | null;
  detail: string;
}

/** True when running inside the Tauri shell. */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Compare the wasm PRNG stream with the native IPC stream. In web-only mode
 * the wasm stream is computed and the comparison is reported as not performed
 * (`match: null`).
 *
 * Note: `seed` crosses the IPC boundary as a JSON number, so values above
 * 2^53 - 1 are not representable; the smoke test uses seed 0.
 */
export async function checkPrngParity(
  seed = 0,
  count = 8,
): Promise<ParityResult> {
  await initWasm();
  const wasmValues = Array.from(prngValues(BigInt(seed), count));

  if (!isTauri()) {
    return {
      mode: 'web',
      match: null,
      detail: `wasm stream computed (${wasmValues.length} values); native IPC unavailable in web-only mode`,
    };
  }

  const nativeValues = await invoke<number[]>('prng_values', { seed, count });
  const match =
    nativeValues.length === wasmValues.length &&
    nativeValues.every((value, i) => value === wasmValues[i]);
  return {
    mode: 'tauri',
    match,
    detail: match
      ? 'native and wasm PRNG streams match'
      : 'MISMATCH: native and wasm PRNG streams differ',
  };
}
