//! # bg-core
//!
//! Pure-Rust engine core for the backgammon project.
//!
//! Constraints (see `.rules` section 15):
//! - No `wasm-bindgen`, no three.js, direct or transitive.
//! - No rule logic yet — this crate is a module skeleton only. Rule work
//!   lands spec-first (`docs/rules.md` + test corpus before implementation).
//! - Gameplay randomness uses [`rng`], never `rand`'s default algorithms.
#![forbid(unsafe_code)]

pub mod player;
pub mod rng;

pub use player::Player;
