//! Deterministic PRNG for gameplay: xoshiro256** seeded via splitmix64.
//!
//! Implemented from scratch per `.rules` section 15 ("do not use `rand`'s
//! default RNG for gameplay"). The generator follows the published
//! xoshiro256** reference (Blackman & Vigna) with splitmix64 seeding; the
//! golden-constant test pins the exact output stream, so a silent algorithm
//! change fails CI even when two instances still agree with each other.
//!
//! Not cryptographically secure — this is for reproducible gameplay only.

/// xoshiro256** state-based PRNG.
///
/// `Clone` so a seed can be replayed independently.
#[derive(Clone, Debug)]
pub struct Xoshiro256ss {
    state: [u64; 4],
}

impl Xoshiro256ss {
    /// Create a generator from `seed` using splitmix64 to fill the state.
    #[must_use]
    pub fn new(seed: u64) -> Self {
        let mut mixer = seed;
        let state = [
            splitmix64_next(&mut mixer),
            splitmix64_next(&mut mixer),
            splitmix64_next(&mut mixer),
            splitmix64_next(&mut mixer),
        ];
        Self { state }
    }

    /// Next 64-bit output.
    pub fn next_u64(&mut self) -> u64 {
        let s = &mut self.state;
        let result = s[1].wrapping_mul(5).rotate_left(7).wrapping_mul(9);
        let t = s[1] << 17;

        s[2] ^= s[0];
        s[3] ^= s[1];
        s[1] ^= s[2];
        s[0] ^= s[3];
        s[2] ^= t;
        s[3] = s[3].rotate_left(45);

        result
    }

    /// Next uniform f64 in `[0, 1)` using the top 53 bits.
    #[must_use]
    pub fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 * (1.0 / ((1u64 << 53) as f64))
    }
}

/// splitmix64 step — the standard seeding mixer for xoshiro states.
fn splitmix64_next(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = *state;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Convenience: first `count` u64 outputs for `seed`. Shared by the tests and
/// by the wasm/tauri facades so no caller duplicates generator logic.
#[must_use]
pub fn first_u64_values(seed: u64, count: u32) -> Vec<u64> {
    let mut rng = Xoshiro256ss::new(seed);
    (0..count).map(|_| rng.next_u64()).collect()
}

/// Convenience: first `count` f64 outputs in `[0, 1)` for `seed`.
///
/// This is the single shared f64 path used by both the wasm facade and the
/// Tauri IPC command, so the two cannot drift apart by construction.
#[must_use]
pub fn first_f64_values(seed: u64, count: u32) -> Vec<f64> {
    let mut rng = Xoshiro256ss::new(seed);
    (0..count).map(|_| rng.next_f64()).collect()
}

/// Golden constants as f64: [`GOLDEN_SEED0`] mapped through the shared f64
/// path. The wasm and Tauri parity tests assert against this so a change on
/// either side fails CI.
#[must_use]
pub fn golden_f64_seed0() -> Vec<f64> {
    first_f64_values_from_u64(&GOLDEN_SEED0)
}

/// Map an existing u64 stream through the same f64 conversion used by
/// [`Xoshiro256ss::next_f64`], without re-running the generator.
#[must_use]
pub fn first_f64_values_from_u64(values: &[u64]) -> Vec<f64> {
    values
        .iter()
        .map(|&v| (v >> 11) as f64 * (1.0 / ((1u64 << 53) as f64)))
        .collect()
}

/// Golden constants: the first 8 u64 outputs for seed 0, pinned as literals.
/// Generated 2026-12-19 from this implementation and cross-checked against an
/// independent Python transcription of the published xoshiro256**/splitmix64
/// reference. Self-consistency alone would pass even if the algorithm were
/// wrong; these literals are what make the stream verifiable. The wasm and
/// tauri parity tests derive their expected f64 values from this same array.
pub const GOLDEN_SEED0: [u64; 8] = [
    0x99EC_5F36_CB75_F2B4,
    0xBF6E_1F78_4956_452A,
    0x1A5F_849D_4933_E6E0,
    0x6AA5_94F1_262D_2D2C,
    0xBBA5_AD4A_1F84_2E59,
    0xFFEF_8375_D9EB_CACA,
    0x6C16_0DEE_D2F5_4C98,
    0x8920_AD64_8FC3_0A3F,
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_seed_produces_identical_sequences() {
        let mut a = Xoshiro256ss::new(0xDEAD_BEEF);
        let mut b = Xoshiro256ss::new(0xDEAD_BEEF);
        let seq_a: Vec<u64> = (0..1000).map(|_| a.next_u64()).collect();
        let seq_b: Vec<u64> = (0..1000).map(|_| b.next_u64()).collect();
        assert_eq!(seq_a, seq_b);
    }

    #[test]
    fn golden_constants_seed_zero() {
        assert_eq!(first_u64_values(0, 8), GOLDEN_SEED0);
    }

    #[test]
    fn golden_f64_matches_u64_conversion() {
        // The f64 golden path must equal the u64 path run through the same
        // conversion, i.e. no divergence between the two shared helpers.
        let from_u64 = first_f64_values_from_u64(&GOLDEN_SEED0);
        let via_generator = first_f64_values(0, 8);
        assert_eq!(from_u64, via_generator);
        assert_eq!(golden_f64_seed0(), via_generator);
    }

    #[test]
    fn different_seeds_produce_different_sequences() {
        assert_ne!(first_u64_values(0, 16), first_u64_values(1, 16));
        assert_ne!(first_u64_values(42, 16), first_u64_values(43, 16));
    }

    #[test]
    fn next_f64_is_in_unit_range() {
        let mut rng = Xoshiro256ss::new(7);
        for _ in 0..10_000 {
            let v = rng.next_f64();
            assert!((0.0..1.0).contains(&v), "value out of range: {v}");
        }
    }
}
