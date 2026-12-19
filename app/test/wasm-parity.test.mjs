/**
 * Wasm-side parity: the wasm package must produce the golden f64 stream
 * pinned in bg-core (GOLDEN_SEED0 -> golden_f64_seed0()). Together with
 * app/src-tauri/tests/prng_parity.rs (native side), this pins
 * native == golden == wasm across the execution paths.
 *
 * Requires the nodejs-target build: `just wasm-node` (gitignored output).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prng_values } from '../../crates/bg-wasm/pkg-node/bg_wasm.js';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/prng-golden.json', import.meta.url), 'utf8'),
);

describe('wasm PRNG parity', () => {
  it('matches the golden f64 stream for seed 0', () => {
    const values = Array.from(prng_values(BigInt(fixture.seed), fixture.count));
    expect(values).toEqual(fixture.f64);
  });

  it('is deterministic across calls', () => {
    const a = Array.from(prng_values(BigInt(42), 16));
    const b = Array.from(prng_values(BigInt(42), 16));
    expect(a).toEqual(b);
  });
});
