//! # bg-wasm
//!
//! Thin wasm-bindgen facade over [`bg_core`]. Contains no game logic — only
//! the plumbing needed to run the exact same engine code in the browser and
//! prove the wasm path works end to end (single-execution-path smoke test).
#![forbid(unsafe_code)]

use wasm_bindgen::prelude::*;

/// Upper bound on values returned per call, to keep the wasm boundary bounded.
const MAX_VALUES: u32 = 1_000_000;

/// Echo `seed` back and return the first `count` PRNG values as f64 in
/// `[0, 1)`, using the same generator as the native build.
///
/// `count` is clamped to [`MAX_VALUES`].
#[wasm_bindgen]
#[must_use]
pub fn prng_values(seed: u64, count: u32) -> Vec<f64> {
    bg_core::rng::first_f64_values(seed, count.min(MAX_VALUES))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prng_values_clamps_count() {
        let v = prng_values(0, u32::MAX);
        assert_eq!(v.len(), MAX_VALUES as usize);
    }

    #[test]
    fn prng_values_is_deterministic() {
        let a = prng_values(123, 16);
        let b = prng_values(123, 16);
        assert_eq!(a, b);
    }
}
