//! Native-side parity tests.
//!
//! The IPC command must return exactly what bg-core's shared f64 path
//! returns, including the pinned golden stream for seed 0. The wasm side is
//! checked against the same golden constants in `app/test/wasm-parity.test.mjs`,
//! so native == golden == wasm transitively.

use bg_tauri::prng_values_impl;

#[test]
fn ipc_command_matches_golden_stream() {
    assert_eq!(prng_values_impl(0, 8), bg_core::rng::golden_f64_seed0());
}

#[test]
fn ipc_command_matches_core_for_arbitrary_seeds() {
    for seed in [0u64, 1, 42, u64::MAX] {
        assert_eq!(
            prng_values_impl(seed, 16),
            bg_core::rng::first_f64_values(seed, 16),
            "mismatch for seed {seed}"
        );
    }
}

#[test]
fn ipc_command_clamps_count() {
    assert_eq!(prng_values_impl(0, u32::MAX).len(), 1_000_000);
}
