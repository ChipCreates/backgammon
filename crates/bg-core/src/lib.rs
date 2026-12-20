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
//!   Phase 3: [`generate`] — play generation with maximality
//!   (§5), move application, and the turn-state API (§4.3).
//!   Phase 4 (this layer): [`dice`] — uniform draws with rejection sampling
//!   (ADR 0013); [`score`] — single/gammon/backgammon and cube points (§8);
//!   [`game`] — phases, cube legality, opening roll, and match scores (§7–§9).
//! - Gameplay randomness uses [`rng`], never `rand`'s default algorithms.
#![forbid(unsafe_code)]

pub mod bot;
pub mod dice;
pub mod game;
pub mod generate;
pub mod moves;
pub mod player;
pub mod position;
pub mod rng;
pub mod score;

pub use dice::{is_double, roll_die, roll_pair};

pub use bot::{
    choose_play as choose_bot_play, evaluate as evaluate_position, should_offer_double,
    should_take_double, BotLevel,
};

pub use game::{
    double_allowed, resolve_opening, Game, GameOptions, GameResult, Match, MatchOptions,
    MatchOutcome, OpeningRoll, Phase,
};

pub use generate::{apply_move, apply_play, legal_next_moves, legal_plays, DiceRemaining, Play};
pub use moves::{legal_moves, Location, Move};
pub use player::Player;
pub use position::{Cube, Position, PositionError};
pub use score::{finished_winner, game_points, game_points_with_jacoby, multiplier};
