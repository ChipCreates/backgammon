//! Boundary DTOs (ADR 0011): the serde shapes that cross the wasm/JS
//! boundary. `bg-core` stays serde-free; every type here converts
//! explicitly to/from its `bg-core` counterpart.
//!
//! Canonical serialization contract (the Phase 7 parity gate compares bytes):
//! - Every DTO is a struct with a FIXED field declaration order; serde emits
//!   fields in declaration order, so output is deterministic.
//! - No `HashMap`/`HashSet` iteration may leak into any serialized value:
//!   all collections here are arrays or `Vec`s with engine-pinned order.
//! - Seeds cross as DECIMAL STRINGS (u64 precision; JS numbers lose
//!   precision above 2^53). Pinned by the orchestrator for Phase 6.
//! - Players are `"white"` / `"black"`; locations are tagged objects
//!   (`{"kind":"point","point":n}`, `{"kind":"bar"}`, `{"kind":"off"}`).

use bg_core::{
    Cube, DiceRemaining, GameResult, Location, Match, MatchOutcome, Move, OpeningRoll, Phase, Play,
    Player, Position,
};
use serde::{Deserialize, Serialize};

/// The two sides, as JSON strings.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlayerDto {
    White,
    Black,
}

impl PlayerDto {
    #[must_use]
    pub fn to_core(self) -> Player {
        match self {
            PlayerDto::White => Player::White,
            PlayerDto::Black => Player::Black,
        }
    }

    #[must_use]
    pub fn from_core(p: Player) -> Self {
        match p {
            Player::White => PlayerDto::White,
            Player::Black => PlayerDto::Black,
        }
    }
}

/// Where a checker sits, as a tagged object.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum LocationDto {
    Point { point: u8 },
    Bar,
    Off,
}

impl LocationDto {
    #[must_use]
    pub fn to_core(self) -> Location {
        match self {
            LocationDto::Point { point } => Location::Point(point),
            LocationDto::Bar => Location::Bar,
            LocationDto::Off => Location::Off,
        }
    }

    #[must_use]
    pub fn from_core(l: &Location) -> Self {
        match l {
            Location::Point(p) => LocationDto::Point { point: *p },
            Location::Bar => LocationDto::Bar,
            Location::Off => LocationDto::Off,
        }
    }
}

/// One checker movement.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct MoveDto {
    pub from: LocationDto,
    pub to: LocationDto,
    pub die: u8,
}

impl MoveDto {
    #[must_use]
    pub fn to_core(self) -> Move {
        Move {
            from: self.from.to_core(),
            to: self.to.to_core(),
            die: self.die,
        }
    }

    #[must_use]
    pub fn from_core(m: &Move) -> Self {
        MoveDto {
            from: LocationDto::from_core(&m.from),
            to: LocationDto::from_core(&m.to),
            die: m.die,
        }
    }
}

/// An ordered move sequence.
#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct PlayDto {
    pub moves: Vec<MoveDto>,
}

impl PlayDto {
    #[must_use]
    pub fn from_core(p: &Play) -> Self {
        PlayDto {
            moves: p.moves.iter().map(MoveDto::from_core).collect(),
        }
    }

    #[must_use]
    pub fn to_core(&self) -> Play {
        Play {
            moves: self.moves.iter().map(|m| m.to_core()).collect(),
        }
    }
}

/// The doubling cube.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct CubeDto {
    pub value: u16,
    pub owner: Option<PlayerDto>,
}

impl CubeDto {
    #[must_use]
    pub fn to_core(self) -> Cube {
        Cube {
            value: self.value,
            owner: self.owner.map(PlayerDto::to_core),
        }
    }

    #[must_use]
    pub fn from_core(c: &Cube) -> Self {
        CubeDto {
            value: c.value,
            owner: c.owner.map(PlayerDto::from_core),
        }
    }
}

/// A full board state. Mirrors the corpus schema field-for-field (ADR 0012):
/// `points[i]` is point `i+1`, positive = white, negative = black;
/// `bar`/`off` are `[white, black]`.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct PositionDto {
    pub points: [i8; 24],
    pub bar: [i8; 2],
    pub off: [i8; 2],
    pub cube: CubeDto,
    pub to_move: PlayerDto,
}

impl PositionDto {
    #[must_use]
    pub fn to_core(self) -> Position {
        Position {
            points: self.points,
            bar: self.bar,
            off: self.off,
            cube: self.cube.to_core(),
            to_move: self.to_move.to_core(),
        }
    }

    #[must_use]
    pub fn from_core(p: &Position) -> Self {
        PositionDto {
            points: p.points,
            bar: p.bar,
            off: p.off,
            cube: CubeDto::from_core(&p.cube),
            to_move: PlayerDto::from_core(p.to_move),
        }
    }
}

/// Phase names as JSON strings.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PhaseKindDto {
    OpeningRoll,
    PreRoll,
    CubeOffered,
    Moving,
    GameOver,
}

/// The dice still unplayed this turn (§4.3) in engine shape (`values[4]` +
/// `len`), so a restore can rebuild a `DiceRemaining` exactly.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct DiceRemainingDto {
    pub values: [u8; 4],
    pub len: u8,
}

impl DiceRemainingDto {
    #[must_use]
    pub fn from_core(d: &DiceRemaining) -> Self {
        DiceRemainingDto {
            values: d.values,
            len: d.len,
        }
    }

    #[must_use]
    pub fn to_core(self) -> DiceRemaining {
        DiceRemaining {
            values: self.values,
            len: self.len,
        }
    }
}

/// The outcome of a finished game.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct GameResultDto {
    pub winner: PlayerDto,
    pub points: u16,
}

impl GameResultDto {
    #[must_use]
    pub fn from_core(r: &GameResult) -> Self {
        GameResultDto {
            winner: PlayerDto::from_core(r.winner),
            points: r.points,
        }
    }
}

/// The opening-roll outcome (§9).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct OpeningRollDto {
    pub first: PlayerDto,
    /// The two dice just rolled, higher first.
    pub dice: [u8; 2],
}

impl OpeningRollDto {
    #[must_use]
    pub fn from_core(o: &OpeningRoll) -> Self {
        OpeningRollDto {
            first: PlayerDto::from_core(o.first),
            dice: o.dice,
        }
    }
}

/// Match play state.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct MatchDto {
    /// `[white, black]` match points.
    pub score: [u16; 2],
    /// Play to N.
    pub target: u16,
    /// Whether the Crawford rule is enabled for this match.
    pub crawford_enabled: bool,
    /// Whether the optional Jacoby scoring rule is enabled.
    pub jacoby: bool,
    /// True while the current/next game is the Crawford game.
    pub crawford_game: bool,
    /// True once the single Crawford game has been played.
    pub crawford_played: bool,
}

impl MatchDto {
    #[must_use]
    pub fn from_core(m: &Match) -> Self {
        MatchDto {
            score: m.score,
            target: m.target,
            crawford_enabled: m.options.crawford,
            jacoby: m.options.jacoby,
            crawford_game: m.crawford,
            crawford_played: m.crawford_played,
        }
    }
}

/// Outcome of applying a game result to a match.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct MatchOutcomeDto {
    pub over: bool,
    /// `Some` exactly when `over` is true.
    pub winner: Option<PlayerDto>,
}

impl MatchOutcomeDto {
    #[must_use]
    pub fn from_core(o: MatchOutcome) -> Self {
        match o {
            MatchOutcome::InProgress => MatchOutcomeDto {
                over: false,
                winner: None,
            },
            MatchOutcome::Over(p) => MatchOutcomeDto {
                over: true,
                winner: Some(PlayerDto::from_core(p)),
            },
        }
    }
}

/// Phase, plus the dice still unplayed when `Moving`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PhaseDto {
    pub kind: PhaseKindDto,
    /// `Some` only while `Moving`; die values still unplayed, in roll order.
    pub dice_remaining: Option<Vec<u8>>,
}

impl PhaseDto {
    #[must_use]
    pub fn from_core(phase: Phase) -> Self {
        let (kind, dice_remaining) = match phase {
            Phase::OpeningRoll => (PhaseKindDto::OpeningRoll, None),
            Phase::PreRoll => (PhaseKindDto::PreRoll, None),
            Phase::CubeOffered => (PhaseKindDto::CubeOffered, None),
            Phase::Moving { dice_remaining } => (
                PhaseKindDto::Moving,
                Some(dice_remaining.values[..usize::from(dice_remaining.len)].to_vec()),
            ),
            Phase::GameOver => (PhaseKindDto::GameOver, None),
        };
        PhaseDto {
            kind,
            dice_remaining,
        }
    }
}
