//! The wasm-bindgen boundary: thin wrappers over the plain facade in
//! [`crate::game`]. No logic lives here — each method delegates and maps
//! [`FacadeError`] to `JsValue`.
//!
//! Conventions (ADR 0011 / Phase 6 pins):
//! - Every DTO crosses as a CANONICAL JSON STRING (classes cannot return
//!   serde types directly); free functions return `Result<T, JsValue>`.
//! - Seeds are DECIMAL STRINGS (`u64` precision; JS numbers lose precision
//!   above 2^53). The legacy `prng_values` surface keeps its u64/BigInt
//!   signature unchanged — deliberately separate.
//! - Errors are `JsValue` strings built from the facade's `Display`.

use wasm_bindgen::prelude::*;

use crate::game::{self, FacadeError};

fn js_err(e: FacadeError) -> JsValue {
    JsValue::from_str(&e.to_string())
}

/// The wasm game facade (see [`crate::game`] for the contract).
#[wasm_bindgen]
pub struct Game {
    inner: game::Game,
}

#[wasm_bindgen]
impl Game {
    /// Perform the opening roll (§9). Returns the `OpeningRollDto` JSON.
    pub fn roll_opening(&mut self) -> Result<String, JsValue> {
        self.inner.roll_opening().map_err(js_err)
    }

    /// Roll the turn's dice (§5): `PreRoll` -> `Moving`.
    pub fn roll(&mut self) -> Result<(), JsValue> {
        self.inner.roll().map_err(js_err)
    }

    /// Place the cube on the table (§7).
    pub fn offer_double(&mut self) -> Result<(), JsValue> {
        self.inner.offer_double().map_err(js_err)
    }

    /// The opponent accepts the double (§7).
    pub fn accept_double(&mut self) -> Result<(), JsValue> {
        self.inner.accept_double().map_err(js_err)
    }

    /// The opponent declines the double (§7): the game ends.
    pub fn decline_double(&mut self) -> Result<(), JsValue> {
        self.inner.decline_double().map_err(js_err)
    }

    /// Apply one offered move (`MoveDto` JSON).
    pub fn apply_move(&mut self, move_json: &str) -> Result<(), JsValue> {
        self.inner.apply_move(move_json).map_err(js_err)
    }

    /// Apply a whole play (`PlayDto` JSON), move by move.
    pub fn apply_play(&mut self, play_json: &str) -> Result<(), JsValue> {
        self.inner.apply_play(play_json).map_err(js_err)
    }

    /// End the turn without moving (§5.3 / ADR 0014).
    pub fn pass_turn(&mut self) -> Result<(), JsValue> {
        self.inner.pass_turn().map_err(js_err)
    }

    /// Legal moves offered right now, as a `MoveDto[]` JSON.
    pub fn legal_next_moves(&self) -> Result<String, JsValue> {
        self.inner.legal_next_moves().map_err(js_err)
    }

    /// Every legal play for this turn, as a `PlayDto[]` JSON.
    pub fn legal_plays(&self) -> Result<String, JsValue> {
        self.inner.legal_plays().map_err(js_err)
    }

    /// Current phase as `PhaseDto` JSON.
    pub fn phase(&self) -> Result<String, JsValue> {
        self.inner.phase().map_err(js_err)
    }

    /// Current position as `PositionDto` JSON.
    pub fn position(&self) -> Result<String, JsValue> {
        self.inner.position().map_err(js_err)
    }

    /// The result of a finished game as `GameResultDto` JSON, or `null`.
    pub fn result(&self) -> Result<String, JsValue> {
        self.inner.result().map_err(js_err)
    }

    /// Does the current roll yield any legal move? (§5.3 / ADR 0014)
    #[must_use]
    pub fn has_legal_move(&self) -> bool {
        self.inner.has_legal_move()
    }

    /// May the player to move offer a double right now? (§7)
    #[must_use]
    pub fn can_offer_double(&self) -> bool {
        self.inner.can_offer_double()
    }

    /// The game seed, as a decimal string.
    #[must_use]
    pub fn seed(&self) -> String {
        self.inner.seed()
    }

    /// Is this game the Crawford game (doubling disabled)?
    #[must_use]
    pub fn crawford(&self) -> bool {
        self.inner.crawford()
    }

    /// Is Jacoby scoring enabled for this game?
    #[must_use]
    pub fn jacoby(&self) -> bool {
        self.inner.jacoby()
    }

    /// The full save (version, seed, start, op log, recorded state),
    /// canonical JSON — resume with [`restore_game`].
    pub fn snapshot(&self) -> Result<String, JsValue> {
        self.inner.snapshot().map_err(js_err)
    }
}

/// A new game from the initial position (§2), starting at the opening roll.
/// `seed` is a DECIMAL STRING (u64 across the boundary).
#[wasm_bindgen]
pub fn create_game(seed: &str) -> Result<Game, JsValue> {
    game::create_game(seed)
        .map(|inner| Game { inner })
        .map_err(js_err)
}

/// New game with explicit Crawford/Jacoby options.
#[wasm_bindgen]
pub fn create_game_with_options(seed: &str, crawford: bool, jacoby: bool) -> Result<Game, JsValue> {
    game::create_game_with_options(seed, crawford, jacoby)
        .map(|inner| Game { inner })
        .map_err(js_err)
}

/// Resume a game from an arbitrary position (`PositionDto` JSON). Starts in
/// `PreRoll`; invalid positions are `Err`.
#[wasm_bindgen]
pub fn create_game_from_position(position_json: &str, seed: &str) -> Result<Game, JsValue> {
    game::create_game_from_position(position_json, seed)
        .map(|inner| Game { inner })
        .map_err(js_err)
}

/// Resume-from-position with explicit Crawford/Jacoby options.
#[wasm_bindgen]
pub fn create_game_from_position_with_options(
    position_json: &str,
    seed: &str,
    crawford: bool,
    jacoby: bool,
) -> Result<Game, JsValue> {
    game::create_game_from_position_with_options(position_json, seed, crawford, jacoby)
        .map(|inner| Game { inner })
        .map_err(js_err)
}

/// Rebuild a game from a snapshot (`SaveDto` JSON): replays the op log from
/// the seed and verifies the recorded state. Any inconsistency is `Err`.
#[wasm_bindgen]
pub fn restore_game(snapshot_json: &str) -> Result<Game, JsValue> {
    game::restore_game(snapshot_json)
        .map(|inner| Game { inner })
        .map_err(js_err)
}

/// Match play across games (§8): first to `target` points.
#[wasm_bindgen]
pub struct Match {
    inner: game::Match,
}

/// A new match: first to `target` points. `Err` when `target` is 0.
#[wasm_bindgen]
pub fn create_match(target: u16) -> Result<Match, JsValue> {
    game::create_match(target)
        .map(|inner| Match { inner })
        .map_err(js_err)
}

/// New match with explicit Crawford/Jacoby options.
#[wasm_bindgen]
pub fn create_match_with_options(
    target: u16,
    crawford: bool,
    jacoby: bool,
) -> Result<Match, JsValue> {
    game::create_match_with_options(target, crawford, jacoby)
        .map(|inner| Match { inner })
        .map_err(js_err)
}

#[wasm_bindgen]
impl Match {
    /// `[white, black]` match points as `MatchDto` JSON.
    pub fn score(&self) -> Result<String, JsValue> {
        self.inner.score().map_err(js_err)
    }

    /// Play to N.
    #[must_use]
    pub fn target(&self) -> u16 {
        self.inner.target()
    }

    /// Apply a finished game's result (`GameResultDto` JSON) to the match.
    /// Returns the `MatchOutcomeDto` JSON.
    pub fn apply_game(&mut self, result_json: &str) -> Result<String, JsValue> {
        self.inner.apply_game(result_json).map_err(js_err)
    }

    /// The match save (version, score, target), canonical JSON — resume with
    /// [`restore_match`].
    pub fn snapshot(&self) -> Result<String, JsValue> {
        self.inner.snapshot().map_err(js_err)
    }
}

/// Replay a finished game's operation log as `ReplayFrameDto[]` JSON.
#[wasm_bindgen]
pub fn replay_game(snapshot_json: &str) -> Result<String, JsValue> {
    game::replay_frames(snapshot_json).map_err(js_err)
}

/// Rebuild a match from a snapshot (`MatchSaveDto` JSON).
#[wasm_bindgen]
pub fn restore_match(snapshot_json: &str) -> Result<Match, JsValue> {
    game::restore_match(snapshot_json)
        .map(|inner| Match { inner })
        .map_err(js_err)
}

/// Evaluate a position for a bot level (higher is better).
#[wasm_bindgen]
pub fn bot_evaluate(position_json: &str, bot: &str, level: &str) -> Result<f64, JsValue> {
    game::bot_evaluate(position_json, bot, level).map_err(js_err)
}

/// Pick a legal play for a bot (`PlayDto` JSON, or the string `null`).
#[wasm_bindgen]
pub fn bot_choose_play(
    position_json: &str,
    plays_json: &str,
    bot: &str,
    level: &str,
) -> Result<String, JsValue> {
    game::bot_choose_play(position_json, plays_json, bot, level).map_err(js_err)
}

/// Should the bot offer the doubling cube?
#[wasm_bindgen]
pub fn bot_should_offer_double(
    position_json: &str,
    bot: &str,
    level: &str,
) -> Result<bool, JsValue> {
    game::bot_should_offer_double(position_json, bot, level).map_err(js_err)
}

/// Should the bot take a double to `doubled_value`? False means pass.
#[wasm_bindgen]
pub fn bot_should_take_double(
    position_json: &str,
    bot: &str,
    level: &str,
    doubled_value: u16,
) -> Result<bool, JsValue> {
    game::bot_should_take_double(position_json, bot, level, doubled_value).map_err(js_err)
}
