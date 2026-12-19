//! # bg-wasm
//!
//! Thin wasm-bindgen facade over [`bg_core`]. Contains no game logic — only
//! boundary plumbing: DTOs, the game/match facade, canonical serialization,
//! and the save/load operation log (implementation-plan Phase 6).
//!
//! Modules:
//! - [`dto`]: serde boundary shapes (ADR 0011 — `bg-wasm` may use
//!   `serde_json`; `bg-core` stays serde-free).
//! - [`game`]: the `Game`/`Match` facade (plain Rust, testable natively),
//!   the panic-mapping policy, and save/load via seed + operation-log replay.
//! - [`bind`]: the `wasm_bindgen` wrappers over [`game`]; the only module
//!   that touches `JsValue`.
//!
//! The `prng_values` smoke surface is unchanged (the web app and the Tauri
//! parity test consume it): it takes a u64 seed (BigInt in JS). The game
//! surface added in Phase 6 takes seeds as DECIMAL STRINGS instead — the two
//! surfaces are deliberately separate; the game surface is the one save
//! files and the frontend store depend on.
#![forbid(unsafe_code)]

pub mod bind;
pub mod dto;
pub mod game;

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
