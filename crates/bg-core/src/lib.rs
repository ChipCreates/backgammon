//! # bg-core
//!
//! Pure-Rust engine core for the backgammon project.
//!
//! Constraints (see `.rules` section 15):
//! - No `wasm-bindgen`, no three.js, direct or transitive.
//! - Zero RUNTIME dependencies (ADR 0011); `serde_json` appears only as a
//!   dev-dependency for the corpus test harness.
//! - Implementation lands spec-first, one layer at a time: the spec
//!   (`docs/rules.md`) and test corpus (`tests/corpus/`) are the contract,
//!   frozen before rule code lands.
//! - Phase 1: types only — [`Player`], [`Position`], [`Cube`], [`rng`].
//!   Phase 2: [`moves`] — single-move legality (§3, §4, §6).
//!   Phase 3 (this layer): [`generate`] — play generation with maximality
//!   (§5), move application, and the turn-state API (§4.3).
//!   Dice rolling, the game state machine, and scoring land in later
//!   phases against the corpus.
//! - Gameplay randomness uses [`rng`], never `rand`'s default algorithms.
#![forbid(unsafe_code)]

pub mod generate;
pub mod moves;
pub mod player;
pub mod position;
pub mod rng;

pub use generate::{apply_move, apply_play, legal_next_moves, legal_plays, DiceRemaining, Play};
pub use moves::{legal_moves, Location, Move};
pub use player::Player;
pub use position::{Cube, Position, PositionError};
