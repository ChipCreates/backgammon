//! The wasm game facade: a `Game` wrapping [`bg_core::Game`] plus an
//! operation log, and a `Match` wrapping [`bg_core::Match`].
//!
//! This module is plain Rust (no `wasm_bindgen`): the JS bindings live in
//! [`crate::bind`] and delegate here, mapping [`FacadeError`] to `JsValue`.
//! Keeping the logic JsValue-free means the whole facade — including every
//! error path — is unit-testable natively.
//!
//! # Panic policy (implementation-plan Phase 6)
//!
//! `bg-core` panics on illegal input (unoffered move, wrong phase, invalid
//! position). Every facade entry point PRE-CHECKS the corresponding public
//! predicate from `bg-core` (`phase()`, `can_offer_double()`,
//! `legal_next_moves()`, `has_legal_move()`, `Position::validate()`,
//! `target > 0`) and returns `Err` BEFORE the engine call, so no unwinding
//! panic can reach the wasm boundary. The pre-checks mirror the engine's own
//! assertions exactly; native tests pin one `Err` case per engine panic site.
//!
//! # Save/load: operation-log replay
//!
//! `bg-core` keeps the game's RNG stream private (no accessor for stream
//! state or a draw counter), so the snapshot carries the seed plus an ordered
//! operation log. `restore_game` rebuilds the game from the recorded start
//! (`new` or `position`) and replays every logged op through the same engine
//! calls, which reproduces the RNG stream exactly (ADR 0013: the draw count
//! depends only on game state). The replay is then VERIFIED against the
//! recorded state (position, phase, dice remaining, result,
//! `can_offer_double`); any mismatch is an `Err` — a corrupted or tampered
//! save can never silently resume in a different state. Pinned by the
//! orchestrator for Phase 6; `version` is present from day one so later
//! snapshots can migrate instead of breaking.
//!
//! # Canonical serialization
//!
//! All JSON emitted here is canonical for the Phase 7 byte-parity gate:
//! fixed struct field order, no unordered collections, seeds as decimal
//! strings (see [`crate::dto`]).

use serde::{Deserialize, Serialize};

use bg_core::{
    choose_bot_play, evaluate_position, should_offer_double, should_take_double, BotLevel,
    GameOptions, MatchOptions, Phase,
};

use crate::dto::{
    DiceRemainingDto, GameResultDto, MatchDto, MatchOutcomeDto, MoveDto, OpeningRollDto, PhaseDto,
    PhaseKindDto, PlayDto, PlayerDto, PositionDto,
};

/// Save-format version. Present from day one (Phase 6) so later snapshots
/// can migrate instead of breaking.
pub const SAVE_VERSION: u32 = 1;

/// A facade precondition failure. Plain data (not `JsValue`) so the logic is
/// testable natively; [`crate::bind`] maps it to `JsValue` at the boundary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FacadeError(String);

impl FacadeError {
    #[must_use]
    pub fn new(msg: impl Into<String>) -> Self {
        FacadeError(msg.into())
    }
}

impl std::fmt::Display for FacadeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for FacadeError {}

/// How the underlying game was constructed, recorded so a restore can
/// rebuild it identically.
#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum StartDto {
    /// `Game::new(seed)` — starts at the opening roll (§9).
    New,
    /// `Game::with_position(position, seed)` — resumes at `PreRoll`.
    Position { position: PositionDto },
}

/// One logged operation. The log is the RNG-continuity mechanism: replaying
/// these ops from the seed reproduces every dice draw (ADR 0013).
#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum OpDto {
    OpeningRolled,
    Rolled,
    DoubleOffered,
    DoubleAccepted,
    DoubleDeclined,
    MoveApplied { m: MoveDto },
    TurnPassed,
}

/// The recorded game state, used to verify a restore.
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct GameStateDto {
    pub position: PositionDto,
    pub phase: PhaseKindDto,
    /// Engine-shaped (`values[4]` + `len`) so verification is exact;
    /// `None` outside `Moving`.
    pub dice_remaining: Option<DiceRemainingDto>,
    pub result: Option<GameResultDto>,
    /// Captures the private once-per-turn double flag through the public
    /// predicate, so a restore can verify it too.
    pub can_offer_double: bool,
}

/// The full game save: everything needed to resume deterministically.
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct SaveDto {
    pub version: u32,
    /// Decimal string (u64 across the boundary).
    pub seed: String,
    pub start: StartDto,
    pub ops: Vec<OpDto>,
    pub state: GameStateDto,
    /// Crawford game flag (defaults false for pre-B1 snapshots).
    #[serde(default)]
    pub crawford: bool,
    /// Jacoby scoring option (defaults false for pre-B1 snapshots).
    #[serde(default)]
    pub jacoby: bool,
}

/// One frame of a finished game's operation-log replay.
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct ReplayFrameDto {
    pub label: String,
    pub position: PositionDto,
    pub phase: PhaseDto,
    pub result: Option<GameResultDto>,
}

impl ReplayFrameDto {
    fn from_game(game: &bg_core::Game, label: impl Into<String>) -> Self {
        ReplayFrameDto {
            label: label.into(),
            position: PositionDto::from_core(&game.position()),
            phase: PhaseDto::from_core(game.phase()),
            result: game.result().map(|r| GameResultDto::from_core(&r)),
        }
    }
}

/// The match save: score and target are plain data (no RNG continuity).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct MatchSaveDto {
    pub version: u32,
    pub score: [u16; 2],
    pub target: u16,
    /// Match rule options + Crawford state. Older snapshots omit these and
    /// restore as the legacy (Crawford off, Jacoby off) match.
    #[serde(default)]
    pub crawford_enabled: bool,
    #[serde(default)]
    pub jacoby: bool,
    #[serde(default)]
    pub crawford_game: bool,
    #[serde(default)]
    pub crawford_played: bool,
}

fn err(msg: impl std::fmt::Display) -> FacadeError {
    FacadeError::new(msg.to_string())
}

/// Seeds cross the boundary as decimal strings (Phase 6 pin). Anything that
/// is not a `u64` decimal literal is rejected.
fn parse_seed(seed: &str) -> Result<u64, FacadeError> {
    seed.parse::<u64>()
        .map_err(|_| err(format!("seed must be a decimal u64 string, got {seed:?}")))
}

fn to_json<T: Serialize>(value: &T) -> Result<String, FacadeError> {
    serde_json::to_string(value).map_err(|e| err(format!("DTO serialization failed: {e}")))
}

fn from_json<T: serde::de::DeserializeOwned>(text: &str, what: &str) -> Result<T, FacadeError> {
    serde_json::from_str(text).map_err(|e| err(format!("invalid {what} JSON: {e}")))
}

/// The state a snapshot records for restore verification: everything the
/// engine exposes publicly, including the private once-per-turn double flag
/// through `can_offer_double`.
fn recorded_state_of(game: &bg_core::Game) -> GameStateDto {
    let (phase, dice_remaining) = match game.phase() {
        Phase::Moving { dice_remaining } => (
            PhaseKindDto::Moving,
            Some(DiceRemainingDto::from_core(&dice_remaining)),
        ),
        Phase::OpeningRoll => (PhaseKindDto::OpeningRoll, None),
        Phase::PreRoll => (PhaseKindDto::PreRoll, None),
        Phase::CubeOffered => (PhaseKindDto::CubeOffered, None),
        Phase::GameOver => (PhaseKindDto::GameOver, None),
    };
    GameStateDto {
        position: PositionDto::from_core(&game.position()),
        phase,
        dice_remaining,
        result: game.result().map(|r| GameResultDto::from_core(&r)),
        can_offer_double: game.can_offer_double(),
    }
}

/// The game facade. Wraps [`bg_core::Game`], records every state-changing
/// call in an operation log (save/load RNG continuity), and maps every
/// engine precondition failure to `Err` — never a panic.
pub struct Game {
    inner: bg_core::Game,
    seed: String,
    start: StartDto,
    log: Vec<OpDto>,
}

impl Game {
    /// Pre-check + apply one move, then log it. Mirrors the engine's own
    /// `apply_move` assertion exactly (Moving phase + offered move).
    fn apply_move_checked(&mut self, m: &MoveDto) -> Result<(), FacadeError> {
        if !matches!(self.inner.phase(), Phase::Moving { .. }) {
            return Err(err("apply_move: game is not in the Moving phase"));
        }
        let core = m.to_core();
        if !self.inner.legal_next_moves().contains(&core) {
            return Err(err(format!(
                "apply_move: move {m:?} is not extendable to a maximal play"
            )));
        }
        self.inner.apply_move(&core);
        self.log.push(OpDto::MoveApplied { m: *m });
        Ok(())
    }

    /// The state a snapshot records for restore verification.
    fn recorded_state(&self) -> GameStateDto {
        recorded_state_of(&self.inner)
    }
}

/// A new game from the initial position (§2), starting at the opening roll.
///
/// `seed` is a DECIMAL STRING (u64 across the boundary; JS numbers lose
/// precision above 2^53).
pub fn create_game(seed: &str) -> Result<Game, FacadeError> {
    create_game_with_options(seed, false, false)
}

/// New game with explicit Crawford/Jacoby options (`crawford` is the
/// per-game Crawford flag, not the match option).
pub fn create_game_with_options(
    seed: &str,
    crawford: bool,
    jacoby: bool,
) -> Result<Game, FacadeError> {
    let seed_u64 = parse_seed(seed)?;
    Ok(Game {
        inner: bg_core::Game::new_with_options(seed_u64, GameOptions { crawford, jacoby }),
        seed: seed.to_owned(),
        start: StartDto::New,
        log: Vec::new(),
    })
}

/// Resume a game from an arbitrary position (save/load, corpus fixtures).
/// Starts in `PreRoll`. Invalid positions are rejected with `Err` — the
/// engine's `with_position` assertion can never fire.
pub fn create_game_from_position(position_json: &str, seed: &str) -> Result<Game, FacadeError> {
    create_game_from_position_with_options(position_json, seed, false, false)
}

/// Resume-from-position with explicit Crawford/Jacoby options.
pub fn create_game_from_position_with_options(
    position_json: &str,
    seed: &str,
    crawford: bool,
    jacoby: bool,
) -> Result<Game, FacadeError> {
    let seed_u64 = parse_seed(seed)?;
    let position: PositionDto = from_json(position_json, "position")?;
    let core = position.to_core();
    core.validate()
        .map_err(|e| err(format!("invalid position: {e:?}")))?;
    Ok(Game {
        inner: bg_core::Game::with_position_with_options(
            core,
            seed_u64,
            GameOptions { crawford, jacoby },
        ),
        seed: seed.to_owned(),
        start: StartDto::Position { position },
        log: Vec::new(),
    })
}

impl Game {
    /// Perform the opening roll (§9). Returns the [`OpeningRollDto`] JSON.
    /// `Err` outside the `OpeningRoll` phase.
    pub fn roll_opening(&mut self) -> Result<String, FacadeError> {
        if self.inner.phase() != Phase::OpeningRoll {
            return Err(err("roll_opening: game is not in the OpeningRoll phase"));
        }
        let opening = self.inner.roll_opening();
        self.log.push(OpDto::OpeningRolled);
        to_json(&OpeningRollDto::from_core(&opening))
    }

    /// Roll the turn's dice (§5): `PreRoll` -> `Moving`. `Err` outside
    /// `PreRoll`.
    pub fn roll(&mut self) -> Result<(), FacadeError> {
        if self.inner.phase() != Phase::PreRoll {
            return Err(err("roll: game is not in the PreRoll phase"));
        }
        self.inner.roll();
        self.log.push(OpDto::Rolled);
        Ok(())
    }

    /// Place the cube on the table (§7). `Err` when [`Game::can_offer_double`]
    /// is false.
    pub fn offer_double(&mut self) -> Result<(), FacadeError> {
        if !self.inner.can_offer_double() {
            return Err(err("offer_double: not allowed in this state (§7)"));
        }
        self.inner.offer_double();
        self.log.push(OpDto::DoubleOffered);
        Ok(())
    }

    /// The opponent accepts (§7): the cube value doubles and the acceptor
    /// becomes its owner; the offerer plays the turn's dice at the new value.
    /// `Err` outside `CubeOffered`.
    pub fn accept_double(&mut self) -> Result<(), FacadeError> {
        if self.inner.phase() != Phase::CubeOffered {
            return Err(err("accept_double: no cube is on the table"));
        }
        self.inner.accept_double();
        self.log.push(OpDto::DoubleAccepted);
        Ok(())
    }

    /// The opponent declines (§7): the game ends; the offerer wins at the
    /// pre-double cube value. `Err` outside `CubeOffered`.
    pub fn decline_double(&mut self) -> Result<(), FacadeError> {
        if self.inner.phase() != Phase::CubeOffered {
            return Err(err("decline_double: no cube is on the table"));
        }
        self.inner.decline_double();
        self.log.push(OpDto::DoubleDeclined);
        Ok(())
    }

    /// Apply one offered move. `move_json` is a [`MoveDto`]. `Err` outside
    /// `Moving` or when the move is not extendable to a maximal play.
    pub fn apply_move(&mut self, move_json: &str) -> Result<(), FacadeError> {
        let m: MoveDto = from_json(move_json, "move")?;
        self.apply_move_checked(&m)
    }

    /// Apply a whole play, move by move (each move pre-checked and logged,
    /// matching the engine's `apply_play` = loop of `apply_move`). `Err` on
    /// the first move that is not offered.
    pub fn apply_play(&mut self, play_json: &str) -> Result<(), FacadeError> {
        let play: PlayDto = from_json(play_json, "play")?;
        for m in &play.moves {
            self.apply_move_checked(m)?;
        }
        Ok(())
    }

    /// End the turn without moving (§5.3 / ADR 0014). `Err` outside `Moving`
    /// or when a legal move exists.
    pub fn pass_turn(&mut self) -> Result<(), FacadeError> {
        if !matches!(self.inner.phase(), Phase::Moving { .. }) {
            return Err(err("pass_turn: game is not in the Moving phase"));
        }
        if self.inner.has_legal_move() {
            return Err(err(
                "pass_turn: a legal move exists — §5.3 passes only when none does",
            ));
        }
        self.inner.pass_turn();
        self.log.push(OpDto::TurnPassed);
        Ok(())
    }
}

impl Game {
    /// Legal moves offered right now (§4.3), as a JSON array of [`MoveDto`].
    /// Empty outside `Moving` or when nothing is legal.
    pub fn legal_next_moves(&self) -> Result<String, FacadeError> {
        let moves: Vec<MoveDto> = self
            .inner
            .legal_next_moves()
            .iter()
            .map(MoveDto::from_core)
            .collect();
        to_json(&moves)
    }

    /// Every legal play for the dice of this turn (§4.2, §5), as a JSON array
    /// of [`PlayDto`]. Contains the empty-play marker exactly when no move is
    /// legal (§5.3).
    pub fn legal_plays(&self) -> Result<String, FacadeError> {
        let plays: Vec<PlayDto> = self
            .inner
            .legal_plays()
            .iter()
            .map(PlayDto::from_core)
            .collect();
        to_json(&plays)
    }

    /// Current phase as [`PhaseDto`] JSON (kind + dice remaining while
    /// `Moving`).
    pub fn phase(&self) -> Result<String, FacadeError> {
        to_json(&PhaseDto::from_core(self.inner.phase()))
    }

    /// Current position as [`PositionDto`] JSON.
    pub fn position(&self) -> Result<String, FacadeError> {
        to_json(&PositionDto::from_core(&self.inner.position()))
    }

    /// The result of a finished game as [`GameResultDto`] JSON, or `null`.
    pub fn result(&self) -> Result<String, FacadeError> {
        match self.inner.result() {
            Some(r) => to_json(&GameResultDto::from_core(&r)),
            None => Ok("null".to_owned()),
        }
    }

    /// §5.3 / ADR 0014: does the current roll yield any legal move?
    #[must_use]
    pub fn has_legal_move(&self) -> bool {
        self.inner.has_legal_move()
    }

    /// §7: may the player to move offer a double right now?
    #[must_use]
    pub fn can_offer_double(&self) -> bool {
        self.inner.can_offer_double()
    }

    /// Is this game the Crawford game (cube disabled)?
    #[must_use]
    pub fn crawford(&self) -> bool {
        self.inner.options().crawford
    }

    /// Is Jacoby scoring enabled for this game?
    #[must_use]
    pub fn jacoby(&self) -> bool {
        self.inner.options().jacoby
    }

    /// The game seed, as a decimal string.
    #[must_use]
    pub fn seed(&self) -> String {
        self.seed.clone()
    }

    /// The full save: version, seed, start, operation log, and the recorded
    /// state for restore verification. Canonical JSON.
    pub fn snapshot(&self) -> Result<String, FacadeError> {
        let save = SaveDto {
            version: SAVE_VERSION,
            seed: self.seed.clone(),
            start: self.start.clone(),
            ops: self.log.clone(),
            state: self.recorded_state(),
            crawford: self.inner.options().crawford,
            jacoby: self.inner.options().jacoby,
        };
        to_json(&save)
    }
}

/// Rebuild a game from a [`SaveDto`] JSON: construct from the recorded start,
/// replay every logged op (the RNG-continuity mechanism), then verify the
/// replayed state against the recorded state. Any inconsistency is an `Err` —
/// a corrupted or tampered save can never resume silently.
pub fn restore_game(snapshot_json: &str) -> Result<Game, FacadeError> {
    let save: SaveDto = from_json(snapshot_json, "snapshot")?;
    if save.version != SAVE_VERSION {
        return Err(err(format!(
            "unsupported snapshot version {} (this build reads {SAVE_VERSION})",
            save.version
        )));
    }
    let seed_u64 = parse_seed(&save.seed)?;
    let options = GameOptions {
        crawford: save.crawford,
        jacoby: save.jacoby,
    };
    let mut inner = match &save.start {
        StartDto::New => bg_core::Game::new_with_options(seed_u64, options),
        StartDto::Position { position } => {
            let core = position.to_core();
            core.validate()
                .map_err(|e| err(format!("invalid saved position: {e:?}")))?;
            bg_core::Game::with_position_with_options(core, seed_u64, options)
        }
    };
    for op in &save.ops {
        replay_op(&mut inner, op)?;
    }
    verify_state(&inner, &save.state)?;
    Ok(Game {
        inner,
        seed: save.seed,
        start: save.start,
        log: save.ops,
    })
}

/// Replay one logged op through the engine, with the same pre-checks as the
/// live facade: a corrupt op log fails with `Err`, never a panic.
fn replay_op(game: &mut bg_core::Game, op: &OpDto) -> Result<(), FacadeError> {
    match op {
        OpDto::OpeningRolled => {
            if game.phase() != Phase::OpeningRoll {
                return Err(err(
                    "corrupt snapshot: opening roll outside the OpeningRoll phase",
                ));
            }
            game.roll_opening();
        }
        OpDto::Rolled => {
            if game.phase() != Phase::PreRoll {
                return Err(err("corrupt snapshot: roll outside the PreRoll phase"));
            }
            game.roll();
        }
        OpDto::DoubleOffered => {
            if !game.can_offer_double() {
                return Err(err(
                    "corrupt snapshot: double offer not allowed in this state",
                ));
            }
            game.offer_double();
        }
        OpDto::DoubleAccepted | OpDto::DoubleDeclined => {
            if game.phase() != Phase::CubeOffered {
                return Err(err(
                    "corrupt snapshot: cube action with no cube on the table",
                ));
            }
            if matches!(op, OpDto::DoubleAccepted) {
                game.accept_double();
            } else {
                game.decline_double();
            }
        }
        OpDto::MoveApplied { m } => {
            if !matches!(game.phase(), Phase::Moving { .. }) {
                return Err(err("corrupt snapshot: move outside the Moving phase"));
            }
            let core = m.to_core();
            if !game.legal_next_moves().contains(&core) {
                return Err(err(
                    "corrupt snapshot: move is not extendable to a maximal play",
                ));
            }
            game.apply_move(&core);
        }
        OpDto::TurnPassed => {
            if !matches!(game.phase(), Phase::Moving { .. }) {
                return Err(err("corrupt snapshot: pass outside the Moving phase"));
            }
            if game.has_legal_move() {
                return Err(err("corrupt snapshot: pass while a legal move exists"));
            }
            game.pass_turn();
        }
    }
    Ok(())
}

/// The replayed state must equal the recorded state exactly.
fn verify_state(game: &bg_core::Game, recorded: &GameStateDto) -> Result<(), FacadeError> {
    if recorded_state_of(game) != *recorded {
        return Err(err(
            "corrupt snapshot: replayed state does not match the recorded state",
        ));
    }
    Ok(())
}

fn parse_bot(text: &str) -> Result<PlayerDto, FacadeError> {
    match text {
        "white" => Ok(PlayerDto::White),
        "black" => Ok(PlayerDto::Black),
        other => Err(err(format!("bot must be white/black, got {other:?}"))),
    }
}

fn parse_level(text: &str) -> Result<BotLevel, FacadeError> {
    BotLevel::parse(text).ok_or_else(|| err(format!("unknown bot level {text:?}")))
}

fn parse_position(position_json: &str) -> Result<bg_core::Position, FacadeError> {
    let dto: PositionDto = from_json(position_json, "position")?;
    let pos = dto.to_core();
    pos.validate()
        .map_err(|e| err(format!("invalid position: {e:?}")))?;
    Ok(pos)
}

/// Evaluate a position for `bot` at the given level (higher is better).
pub fn bot_evaluate(position_json: &str, bot: &str, level: &str) -> Result<f64, FacadeError> {
    let pos = parse_position(position_json)?;
    let player = parse_bot(bot)?.to_core();
    Ok(evaluate_position(&pos, player, parse_level(level)?))
}

/// Pick one maximal legal play for `bot` from the `PlayDto[]` JSON. Returns
/// `null` when there is no non-empty play.
pub fn bot_choose_play(
    position_json: &str,
    plays_json: &str,
    bot: &str,
    level: &str,
) -> Result<String, FacadeError> {
    let pos = parse_position(position_json)?;
    let player = parse_bot(bot)?.to_core();
    let level = parse_level(level)?;
    let plays: Vec<PlayDto> = from_json(plays_json, "plays")?;
    let core_plays: Vec<bg_core::Play> = plays.iter().map(PlayDto::to_core).collect();
    match choose_bot_play(&pos, &core_plays, player, level) {
        Some(play) => to_json(&PlayDto::from_core(&play)),
        None => Ok("null".to_owned()),
    }
}

/// Should the bot offer the cube now? (Caller still checks game legality.)
pub fn bot_should_offer_double(
    position_json: &str,
    bot: &str,
    level: &str,
) -> Result<bool, FacadeError> {
    let pos = parse_position(position_json)?;
    let player = parse_bot(bot)?.to_core();
    Ok(should_offer_double(&pos, player, parse_level(level)?))
}

/// Should the bot take a double to `doubled_value`? False means pass.
pub fn bot_should_take_double(
    position_json: &str,
    bot: &str,
    level: &str,
    doubled_value: u16,
) -> Result<bool, FacadeError> {
    let pos = parse_position(position_json)?;
    let player = parse_bot(bot)?.to_core();
    Ok(should_take_double(
        &pos,
        player,
        parse_level(level)?,
        doubled_value,
    ))
}

fn replay_label(op: &OpDto) -> String {
    match op {
        OpDto::OpeningRolled => "Opening roll".to_owned(),
        OpDto::Rolled => "Roll".to_owned(),
        OpDto::DoubleOffered => "Double offered".to_owned(),
        OpDto::DoubleAccepted => "Double accepted".to_owned(),
        OpDto::DoubleDeclined => "Double declined".to_owned(),
        OpDto::TurnPassed => "No legal move — passed".to_owned(),
        OpDto::MoveApplied { m } => {
            let from = match m.from {
                crate::dto::LocationDto::Point { point } => point.to_string(),
                crate::dto::LocationDto::Bar => "bar".to_owned(),
                crate::dto::LocationDto::Off => "off".to_owned(),
            };
            let to = match m.to {
                crate::dto::LocationDto::Point { point } => point.to_string(),
                crate::dto::LocationDto::Bar => "bar".to_owned(),
                crate::dto::LocationDto::Off => "off".to_owned(),
            };
            format!("Move {from}/{to} ({})", m.die)
        }
    }
}

/// Replay a finished game's operation log, returning `ReplayFrameDto[]` JSON:
/// the starting frame followed by one frame per logged operation. The final
/// state is verified against the snapshot exactly like `restore_game`.
pub fn replay_frames(snapshot_json: &str) -> Result<String, FacadeError> {
    let save: SaveDto = from_json(snapshot_json, "snapshot")?;
    if save.version != SAVE_VERSION {
        return Err(err(format!(
            "unsupported snapshot version {} (this build reads {SAVE_VERSION})",
            save.version
        )));
    }
    let seed_u64 = parse_seed(&save.seed)?;
    let options = GameOptions {
        crawford: save.crawford,
        jacoby: save.jacoby,
    };
    let mut inner = match &save.start {
        StartDto::New => bg_core::Game::new_with_options(seed_u64, options),
        StartDto::Position { position } => {
            let core = position.to_core();
            core.validate()
                .map_err(|e| err(format!("invalid saved position: {e:?}")))?;
            bg_core::Game::with_position_with_options(core, seed_u64, options)
        }
    };
    let mut frames = vec![ReplayFrameDto::from_game(&inner, "Start")];
    for op in &save.ops {
        replay_op(&mut inner, op)?;
        frames.push(ReplayFrameDto::from_game(&inner, replay_label(op)));
    }
    verify_state(&inner, &save.state)?;
    to_json(&frames)
}

/// Match play across games (rules.md §8): first to `target` points. The
/// match owns scores; a finished game yields a result the match applies.
pub struct Match {
    inner: bg_core::Match,
}

/// A new match: first to `target` points. `Err` when `target` is 0 (the
/// engine's `Match::new` assertion can never fire).
pub fn create_match(target: u16) -> Result<Match, FacadeError> {
    create_match_with_options(target, true, false)
}

/// New match with explicit Crawford/Jacoby options.
pub fn create_match_with_options(
    target: u16,
    crawford: bool,
    jacoby: bool,
) -> Result<Match, FacadeError> {
    if target == 0 {
        return Err(err("Match::new: target must be > 0"));
    }
    Ok(Match {
        inner: bg_core::Match::new_with_options(target, MatchOptions { crawford, jacoby }),
    })
}

impl Match {
    /// `[white, black]` match points as [`MatchDto`] JSON.
    pub fn score(&self) -> Result<String, FacadeError> {
        to_json(&MatchDto::from_core(&self.inner))
    }

    /// Play to N.
    #[must_use]
    pub fn target(&self) -> u16 {
        self.inner.target
    }

    /// Apply a finished game's points (as [`GameResultDto`] JSON) to the
    /// winner's score (§8). Returns the [`MatchOutcomeDto`] JSON.
    pub fn apply_game(&mut self, result_json: &str) -> Result<String, FacadeError> {
        let result: GameResultDto = from_json(result_json, "game result")?;
        let outcome = self.inner.apply_game(&bg_core::GameResult {
            winner: result.winner.to_core(),
            points: result.points,
        });
        to_json(&MatchOutcomeDto::from_core(outcome))
    }

    /// The match save: version, score, target. Canonical JSON.
    pub fn snapshot(&self) -> Result<String, FacadeError> {
        to_json(&MatchSaveDto {
            version: SAVE_VERSION,
            score: self.inner.score,
            target: self.inner.target,
            crawford_enabled: self.inner.options.crawford,
            jacoby: self.inner.options.jacoby,
            crawford_game: self.inner.crawford,
            crawford_played: self.inner.crawford_played,
        })
    }
}

/// Rebuild a match from a [`MatchSaveDto`] JSON. Scores are plain data (no
/// RNG continuity); the target must be > 0.
pub fn restore_match(snapshot_json: &str) -> Result<Match, FacadeError> {
    let save: MatchSaveDto = from_json(snapshot_json, "match snapshot")?;
    if save.version != SAVE_VERSION {
        return Err(err(format!(
            "unsupported match snapshot version {} (this build reads {SAVE_VERSION})",
            save.version
        )));
    }
    if save.target == 0 {
        return Err(err("Match::new: target must be > 0"));
    }
    Ok(Match {
        inner: bg_core::Match {
            score: save.score,
            target: save.target,
            options: MatchOptions {
                crawford: save.crawford_enabled,
                jacoby: save.jacoby,
            },
            crawford: save.crawford_game,
            crawford_played: save.crawford_played,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dto::PlayerDto;

    fn initial_position_json() -> String {
        to_json(&PositionDto::from_core(&bg_core::Position::initial())).unwrap()
    }

    fn phase_kind(game: &Game) -> PhaseKindDto {
        let text = game.phase().unwrap();
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        match v["kind"].as_str().unwrap() {
            "openingroll" => PhaseKindDto::OpeningRoll,
            "preroll" => PhaseKindDto::PreRoll,
            "cubeoffered" => PhaseKindDto::CubeOffered,
            "moving" => PhaseKindDto::Moving,
            "gameover" => PhaseKindDto::GameOver,
            other => panic!("unknown phase kind {other}"),
        }
    }

    #[test]
    fn seed_parsing() {
        assert!(create_game("0").is_ok());
        assert!(create_game("42").is_ok());
        assert!(create_game("18446744073709551615").is_ok()); // u64::MAX
        assert!(create_game("abc").is_err());
        assert!(create_game("").is_err());
        assert!(create_game("-1").is_err());
        assert!(create_game("18446744073709551616").is_err()); // u64::MAX + 1
        assert!(create_game("1.5").is_err());
        assert!(create_game(" 42").is_err());
    }

    #[test]
    fn seed_round_trips_as_decimal_string() {
        let g = create_game("18446744073709551615").unwrap();
        assert_eq!(g.seed(), "18446744073709551615");
    }

    #[test]
    fn new_game_starts_at_opening_roll() {
        let g = create_game("1").unwrap();
        assert_eq!(phase_kind(&g), PhaseKindDto::OpeningRoll);
        assert!(g.result().unwrap() == "null");
    }

    #[test]
    fn roll_opening_twice_is_err() {
        let mut g = create_game("1").unwrap();
        assert!(g.roll_opening().is_ok());
        assert!(g.roll_opening().is_err()); // already past OpeningRoll
    }

    #[test]
    fn roll_outside_preroll_is_err() {
        let mut g = create_game("1").unwrap();
        assert!(g.roll().is_err()); // OpeningRoll phase
        g.roll_opening().unwrap();
        // §9: the opening roll moves DIRECTLY to Moving, never PreRoll.
        assert_eq!(phase_kind(&g), PhaseKindDto::Moving);
        assert!(g.roll().is_err()); // Moving: the cube window is closed
    }

    #[test]
    fn cube_actions_outside_state_are_err() {
        let mut g = create_game("1").unwrap();
        assert!(g.offer_double().is_err()); // OpeningRoll: not allowed
        assert!(g.accept_double().is_err()); // nothing on the table
        assert!(g.decline_double().is_err());
        assert!(g.offer_double().is_err());
    }

    #[test]
    fn cube_flow_accept_doubles_and_transfers_ownership() {
        // From the initial position, white (to_move) offers, black accepts.
        let mut g = create_game_from_position(&initial_position_json(), "7").unwrap();
        assert_eq!(phase_kind(&g), PhaseKindDto::PreRoll);
        assert!(g.can_offer_double());
        g.offer_double().unwrap();
        assert_eq!(phase_kind(&g), PhaseKindDto::CubeOffered);
        g.accept_double().unwrap();
        // Back to PreRoll (the offerer still rolls); value doubled, black owns.
        assert_eq!(phase_kind(&g), PhaseKindDto::PreRoll);
        let pos: PositionDto = serde_json::from_str(&g.position().unwrap()).unwrap();
        assert_eq!(pos.cube.value, 2);
        assert_eq!(pos.cube.owner, Some(PlayerDto::Black));
        // Once-per-turn: no further offer this turn (§7).
        assert!(!g.can_offer_double());
        assert!(g.offer_double().is_err());
        // The turn proceeds normally at the doubled value.
        g.roll().unwrap();
    }

    #[test]
    fn cube_flow_decline_ends_game_at_pre_double_value() {
        let mut g = create_game_from_position(&initial_position_json(), "7").unwrap();
        g.offer_double().unwrap();
        g.decline_double().unwrap();
        assert_eq!(phase_kind(&g), PhaseKindDto::GameOver);
        let res: GameResultDto = serde_json::from_str(&g.result().unwrap()).unwrap();
        assert_eq!(res.winner, PlayerDto::White); // the offerer
        assert_eq!(res.points, 1); // pre-double cube value
    }
}

#[cfg(test)]
mod parity_tests {
    use super::*;

    fn phase_kind(game: &Game) -> PhaseKindDto {
        let text = game.phase().unwrap();
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        match v["kind"].as_str().unwrap() {
            "openingroll" => PhaseKindDto::OpeningRoll,
            "preroll" => PhaseKindDto::PreRoll,
            "cubeoffered" => PhaseKindDto::CubeOffered,
            "moving" => PhaseKindDto::Moving,
            "gameover" => PhaseKindDto::GameOver,
            other => panic!("unknown phase kind {other}"),
        }
    }

    fn core_phase_kind(core: &bg_core::Game) -> PhaseKindDto {
        match core.phase() {
            Phase::OpeningRoll => PhaseKindDto::OpeningRoll,
            Phase::PreRoll => PhaseKindDto::PreRoll,
            Phase::CubeOffered => PhaseKindDto::CubeOffered,
            Phase::Moving { .. } => PhaseKindDto::Moving,
            Phase::GameOver => PhaseKindDto::GameOver,
        }
    }

    /// Harness cap on ops per game — a test-only guard against an infinite
    /// loop, NOT a spec limit (TODO: no engine-pinned bound exists).
    const OP_CAP: usize = 10_000;

    /// Drive a facade game to GameOver with a deterministic policy: never
    /// double, play the first offered legal move, pass only when nothing is
    /// legal. After every op, the facade position and phase must equal a
    /// directly driven [`bg_core::Game`] with the same seed — the Phase 7
    /// byte-parity gate's seed for the facade itself.
    fn parity_smoke(seed: &str) {
        let mut g = create_game(seed).unwrap();
        let mut core = bg_core::Game::new(parse_seed(seed).unwrap());
        let mut ops = 0usize;
        loop {
            ops += 1;
            assert!(ops <= OP_CAP, "game did not finish within the harness cap");
            assert_eq!(phase_kind(&g), core_phase_kind(&core));
            match phase_kind(&g) {
                PhaseKindDto::GameOver => break,
                PhaseKindDto::OpeningRoll => {
                    let _ = g.roll_opening().unwrap();
                    let _ = core.roll_opening();
                }
                PhaseKindDto::PreRoll => {
                    g.roll().unwrap();
                    core.roll();
                }
                PhaseKindDto::CubeOffered => {
                    g.accept_double().unwrap();
                    core.accept_double();
                }
                PhaseKindDto::Moving => {
                    if g.has_legal_move() {
                        let moves: Vec<MoveDto> =
                            serde_json::from_str(&g.legal_next_moves().unwrap()).unwrap();
                        assert!(!moves.is_empty());
                        let m = moves[0];
                        g.apply_move(&serde_json::to_string(&m).unwrap()).unwrap();
                        core.apply_move(&m.to_core());
                    } else {
                        g.pass_turn().unwrap();
                        core.pass_turn();
                    }
                }
            }
            let expect = to_json(&PositionDto::from_core(&core.position())).unwrap();
            assert_eq!(g.position().unwrap(), expect, "op {ops}: position diverged");
        }
        let expect_result = match core.result() {
            Some(r) => to_json(&GameResultDto::from_core(&r)).unwrap(),
            None => "null".to_owned(),
        };
        assert_eq!(g.result().unwrap(), expect_result);
    }

    #[test]
    fn facade_matches_engine_under_deterministic_policy() {
        for seed in ["1", "42", "12345", "999999", "18446744073709551615"] {
            parity_smoke(seed);
        }
    }

    /// Drive a facade game to GameOver (same policy as [`parity_smoke`]).
    fn drive_to_end(game: &mut Game) {
        let mut ops = 0usize;
        loop {
            ops += 1;
            assert!(ops <= OP_CAP, "game did not finish within the harness cap");
            match phase_kind(game) {
                PhaseKindDto::GameOver => break,
                PhaseKindDto::OpeningRoll => {
                    let _ = game.roll_opening().unwrap();
                }
                PhaseKindDto::PreRoll => game.roll().unwrap(),
                PhaseKindDto::CubeOffered => game.accept_double().unwrap(),
                PhaseKindDto::Moving => {
                    if game.has_legal_move() {
                        let moves: Vec<MoveDto> =
                            serde_json::from_str(&game.legal_next_moves().unwrap()).unwrap();
                        let m = moves[0];
                        game.apply_move(&serde_json::to_string(&m).unwrap())
                            .unwrap();
                    } else {
                        game.pass_turn().unwrap();
                    }
                }
            }
        }
    }

    #[test]
    fn save_restore_continues_identically() {
        let seed = "987654321";
        let mut g = create_game(seed).unwrap();
        // Play a few ops, then snapshot mid-game.
        let _ = g.roll_opening().unwrap(); // → Moving (§9)
        if g.has_legal_move() {
            let moves: Vec<MoveDto> = serde_json::from_str(&g.legal_next_moves().unwrap()).unwrap();
            let m = moves[0];
            g.apply_move(&serde_json::to_string(&m).unwrap()).unwrap();
        } else {
            g.pass_turn().unwrap();
        }
        let snap = g.snapshot().unwrap();

        // Restoring must reproduce the recorded state exactly...
        let mut restored = restore_game(&snap).unwrap();
        assert_eq!(restored.snapshot().unwrap(), snap);

        // ...and continue both runs identically (RNG continuity via replay).
        drive_to_end(&mut g);
        drive_to_end(&mut restored);
        assert_eq!(g.position().unwrap(), restored.position().unwrap());
        assert_eq!(g.result().unwrap(), restored.result().unwrap());
    }
}

#[cfg(test)]
mod save_tests {
    use super::*;
    use crate::dto::{CubeDto, LocationDto, PlayerDto};

    fn mid_game_snapshot(seed: &str) -> String {
        let mut g = create_game(seed).unwrap();
        let _ = g.roll_opening().unwrap(); // → Moving (§9)
        if g.has_legal_move() {
            let moves: Vec<MoveDto> = serde_json::from_str(&g.legal_next_moves().unwrap()).unwrap();
            let m = moves[0];
            g.apply_move(&serde_json::to_string(&m).unwrap()).unwrap();
        } else {
            g.pass_turn().unwrap();
        }
        g.snapshot().unwrap()
    }

    #[test]
    fn snapshots_are_deterministic_for_same_seed_and_ops() {
        let a = mid_game_snapshot("555");
        let b = mid_game_snapshot("555");
        assert_eq!(a, b);
        // Position JSON is canonical: fixed field order, points first.
        let g = create_game("555").unwrap();
        assert!(g.position().unwrap().starts_with("{\"points\":["));
    }

    #[test]
    fn tampered_state_field_is_rejected() {
        let snap = mid_game_snapshot("555");
        let mut v: serde_json::Value = serde_json::from_str(&snap).unwrap();
        // Flip a checker count in the recorded state.
        v["state"]["position"]["points"][0] = serde_json::json!(99);
        assert!(restore_game(&serde_json::to_string(&v).unwrap()).is_err());
    }

    #[test]
    fn tampered_op_log_is_rejected() {
        let snap = mid_game_snapshot("555");
        let mut v: serde_json::Value = serde_json::from_str(&snap).unwrap();
        // Drop the roll op: replay then diverges from the recorded state.
        v["ops"].as_array_mut().unwrap().remove(1);
        assert!(restore_game(&serde_json::to_string(&v).unwrap()).is_err());
    }

    #[test]
    fn corrupt_op_out_of_phase_is_rejected() {
        let snap = mid_game_snapshot("555");
        let mut v: serde_json::Value = serde_json::from_str(&snap).unwrap();
        // Replace the roll with a second opening roll (impossible ordering).
        v["ops"].as_array_mut().unwrap()[1] = serde_json::json!({"op": "opening_rolled"});
        assert!(restore_game(&serde_json::to_string(&v).unwrap()).is_err());
    }

    #[test]
    fn version_mismatch_is_rejected() {
        let snap = mid_game_snapshot("555");
        let mut v: serde_json::Value = serde_json::from_str(&snap).unwrap();
        v["version"] = serde_json::json!(SAVE_VERSION + 1);
        let e = restore_game(&serde_json::to_string(&v).unwrap())
            .err()
            .unwrap();
        assert!(e.to_string().contains("unsupported snapshot version"));
    }

    #[test]
    fn malformed_snapshot_is_rejected() {
        assert!(restore_game("not json").is_err());
        assert!(restore_game("{}").is_err());
    }

    #[test]
    fn invalid_position_input_is_rejected() {
        // All-zero points: 15 checkers missing — validate() must fail.
        let bad = PositionDto {
            points: [0; 24],
            bar: [0, 0],
            off: [0, 0],
            cube: CubeDto {
                value: 1,
                owner: None,
            },
            to_move: PlayerDto::White,
        };
        let json = serde_json::to_string(&bad).unwrap();
        assert!(create_game_from_position(&json, "1").is_err());
        assert!(create_game_from_position("not json", "1").is_err());
        assert!(create_game_from_position("{\"points\":[1]}", "1").is_err());
    }

    #[test]
    fn invalid_move_and_play_json_is_rejected() {
        let mut g = create_game("1").unwrap();
        assert!(g.apply_move("not json").is_err());
        assert!(g.apply_play("not json").is_err());
        // Valid MoveDto outside Moving is still rejected.
        let m = MoveDto {
            from: LocationDto::Point { point: 1 },
            to: LocationDto::Point { point: 3 },
            die: 1,
        };
        assert!(g.apply_move(&serde_json::to_string(&m).unwrap()).is_err());
        // Queries outside Moving answer with empty arrays.
        assert_eq!(g.legal_next_moves().unwrap(), "[]");
        assert_eq!(g.legal_plays().unwrap(), "[]");
    }

    #[test]
    fn match_scoring_and_restore_round_trip() {
        assert!(create_match(0).is_err());
        let mut m = create_match(5).unwrap();
        assert_eq!(m.target(), 5);

        let win1 = serde_json::json!({"winner": "white", "points": 1});
        let out: serde_json::Value =
            serde_json::from_str(&m.apply_game(&win1.to_string()).unwrap()).unwrap();
        assert_eq!(out["over"], false);
        let score: MatchDto = serde_json::from_str(&m.score().unwrap()).unwrap();
        assert_eq!(score.score, [1, 0]);

        // White reaches the target: the match is over.
        let win_big = serde_json::json!({"winner": "white", "points": 4});
        let out: serde_json::Value =
            serde_json::from_str(&m.apply_game(&win_big.to_string()).unwrap()).unwrap();
        assert_eq!(out["over"], true);
        assert_eq!(out["winner"], "white");

        let snap = m.snapshot().unwrap();
        let restored = restore_match(&snap).unwrap();
        assert_eq!(restored.target(), 5);
        assert_eq!(restored.score().unwrap(), m.score().unwrap());

        let mut bad: serde_json::Value = serde_json::from_str(&snap).unwrap();
        bad["version"] = serde_json::json!(SAVE_VERSION + 1);
        assert!(restore_match(&serde_json::to_string(&bad).unwrap()).is_err());
        bad["version"] = serde_json::json!(SAVE_VERSION);
        bad["target"] = serde_json::json!(0);
        assert!(restore_match(&serde_json::to_string(&bad).unwrap()).is_err());
    }

    #[test]
    fn replay_frames_follow_the_operation_log() {
        let mut g = create_game("7").unwrap();
        g.roll_opening().unwrap();
        let plays: Vec<serde_json::Value> =
            serde_json::from_str(&g.legal_plays().unwrap()).unwrap();
        let first =
            serde_json::from_str::<MoveDto>(&serde_json::to_string(&plays[0]["moves"][0]).unwrap())
                .unwrap();
        g.apply_move(&serde_json::to_string(&first).unwrap())
            .unwrap();
        let snap = g.snapshot().unwrap();
        let frames_json = replay_frames(&snap).unwrap();
        let frames: Vec<ReplayFrameDto> = serde_json::from_str(&frames_json).unwrap();
        assert_eq!(frames.len(), 3); // start + opening roll + one move
        assert_eq!(frames[0].label, "Start");
        assert_eq!(frames[1].label, "Opening roll");
        let final_position: PositionDto = serde_json::from_str(&g.position().unwrap()).unwrap();
        assert_eq!(frames.last().unwrap().position, final_position);
    }

    #[test]
    fn bot_cube_and_play_helpers() {
        let pos = to_json(&PositionDto::from_core(&bg_core::Position::initial())).unwrap();
        let plays = {
            let g = create_game("7").unwrap();
            let mut g = g;
            g.roll_opening().unwrap();
            g.legal_plays().unwrap()
        };
        assert!(bot_evaluate(&pos, "white", "medium").unwrap().is_finite());
        assert!(bot_choose_play(&pos, &plays, "white", "medium")
            .unwrap()
            .starts_with('{'));
        assert!(bot_choose_play(&pos, "[]", "white", "easy").unwrap() == "null");
        assert!(bot_choose_play(&pos, &plays, "nobody", "medium").is_err());
        assert!(bot_evaluate(&pos, "white", "grandmaster").is_err());
        assert!(!bot_should_offer_double(&pos, "white", "easy").unwrap());
        assert!(bot_should_take_double(&pos, "white", "hard", 2).is_ok());
    }

    #[test]
    fn game_options_round_trip_and_legacy_defaults() {
        let g = create_game_with_options("7", true, true).unwrap();
        assert!(g.crawford());
        assert!(g.jacoby());
        let snap = g.snapshot().unwrap();
        let value: serde_json::Value = serde_json::from_str(&snap).unwrap();
        assert_eq!(value["crawford"], true);
        assert_eq!(value["jacoby"], true);
        let restored = restore_game(&snap).unwrap();
        assert!(restored.crawford());
        assert!(restored.jacoby());
        assert!(!restored.can_offer_double());

        // Pre-B1 snapshots have no option fields: they restore as the legacy
        // (Crawford off, Jacoby off) game.
        let legacy_game = create_game("7").unwrap();
        let mut legacy: serde_json::Value =
            serde_json::from_str(&legacy_game.snapshot().unwrap()).unwrap();
        legacy.as_object_mut().unwrap().remove("crawford");
        legacy.as_object_mut().unwrap().remove("jacoby");
        let restored = restore_game(&serde_json::to_string(&legacy).unwrap()).unwrap();
        assert!(!restored.crawford());
        assert!(!restored.jacoby());
    }

    #[test]
    fn match_options_round_trip_and_legacy_defaults() {
        let mut m = create_match_with_options(5, true, true).unwrap();
        let win4 = serde_json::json!({"winner": "white", "points": 4});
        m.apply_game(&win4.to_string()).unwrap();
        let dto: MatchDto = serde_json::from_str(&m.score().unwrap()).unwrap();
        assert!(dto.crawford_enabled);
        assert!(dto.jacoby);
        assert!(dto.crawford_game);
        let snap = m.snapshot().unwrap();
        let restored = restore_match(&snap).unwrap();
        assert_eq!(restored.score().unwrap(), m.score().unwrap());

        let mut legacy: serde_json::Value = serde_json::from_str(&snap).unwrap();
        for key in [
            "crawford_enabled",
            "jacoby",
            "crawford_game",
            "crawford_played",
        ] {
            legacy.as_object_mut().unwrap().remove(key);
        }
        let restored = restore_match(&serde_json::to_string(&legacy).unwrap()).unwrap();
        let dto: MatchDto = serde_json::from_str(&restored.score().unwrap()).unwrap();
        assert!(!dto.crawford_enabled);
        assert!(!dto.jacoby);
        assert!(!dto.crawford_game);
        assert!(!dto.crawford_played);
    }
}
