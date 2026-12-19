//! `Position`, `Cube`, the initial position, and invariant validation
//! (engine-architecture §2.3, ADR 0012).
//!
//! Storage mirrors the corpus schema field-for-field (ADR 0012): absolute
//! points 1..24, `points[i]` is point `i+1`, positive = white, negative =
//! black. `bar`/`off` are `[white, black]` (see [`crate::Player::index`]).

use crate::player::Player;

/// The doubling cube (docs/rules.md §7).
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Cube {
    /// One of 1, 2, 4, 8, 16, 32, 64. This spec caps the cube at 64
    /// (ADR 0010, a labelled variant); `u16` leaves headroom above the cap.
    pub value: u16,
    /// None until a double is accepted; then the acceptor owns the cube.
    pub owner: Option<Player>,
}

/// A full board state. Mirrors the corpus schema exactly so corpus cases
/// load directly (ADR 0012).
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Position {
    /// Index i = point i+1. Positive = white, negative = black.
    pub points: [i8; 24],
    /// `[white, black]` checkers on the bar.
    pub bar: [i8; 2],
    /// `[white, black]` checkers borne off.
    pub off: [i8; 2],
    pub cube: Cube,
    pub to_move: Player,
}

/// One violated [`Position::validate`] invariant, with the specifics.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PositionError {
    /// A bar count is negative.
    NegativeBar { side: Player },
    /// An off-pile count is negative.
    NegativeOff { side: Player },
    /// Cube value is not one of {1, 2, 4, 8, 16, 32, 64}.
    InvalidCubeValue { value: u16 },
    /// The side's checkers across points + bar + off do not total 15.
    CheckerCount { side: Player, total: i32 },
}

impl Position {
    /// The standard start (docs/rules.md §2): white 2@24, 5@13, 3@8, 5@6;
    /// black 2@1, 5@12, 3@17, 5@19; cube 1 unowned; white to move.
    ///
    /// `to_move: White` matches corpus case `initial-position`. Note:
    /// rules.md §2 does not state the first mover — §9 says the opening
    /// roll decides it — so this value is pinned by the corpus case, not
    /// by the rules table.
    pub fn initial() -> Position {
        let mut points = [0i8; 24];
        points[23] = 2; // white 2 on point 24
        points[12] = 5; // white 5 on point 13
        points[7] = 3; // white 3 on point 8
        points[5] = 5; // white 5 on point 6
        points[0] = -2; // black 2 on point 1
        points[11] = -5; // black 5 on point 12
        points[16] = -3; // black 3 on point 17
        points[18] = -5; // black 5 on point 19
        Position {
            points,
            bar: [0, 0],
            off: [0, 0],
            cube: Cube {
                value: 1,
                owner: None,
            },
            to_move: Player::White,
        }
    }

    /// Debug/assertion aid (engine-architecture §2.3). Checks, in this
    /// deterministic order:
    ///
    /// 1. `bar` counts non-negative (white, then black)
    /// 2. `off` counts non-negative (white, then black)
    /// 3. `cube.value` in {1, 2, 4, 8, 16, 32, 64}
    /// 4. white checkers across points + bar + off total 15
    /// 5. black checkers across points + bar + off total 15
    ///
    /// Returns the FIRST violation found; `Ok(())` means all hold. The
    /// "no point holds both colors" invariant is deliberately NOT checked:
    /// with one signed count per point a point holding both colors is not
    /// representable — a property of the encoding, not a rule (§2.3).
    pub fn validate(&self) -> Result<(), PositionError> {
        for side in [Player::White, Player::Black] {
            let i = side.index();
            if self.bar[i] < 0 {
                return Err(PositionError::NegativeBar { side });
            }
            if self.off[i] < 0 {
                return Err(PositionError::NegativeOff { side });
            }
        }
        if !matches!(self.cube.value, 1 | 2 | 4 | 8 | 16 | 32 | 64) {
            return Err(PositionError::InvalidCubeValue {
                value: self.cube.value,
            });
        }
        let mut white =
            i32::from(self.bar[Player::White.index()]) + i32::from(self.off[Player::White.index()]);
        let mut black =
            i32::from(self.bar[Player::Black.index()]) + i32::from(self.off[Player::Black.index()]);
        for &p in &self.points {
            if p > 0 {
                white += i32::from(p);
            } else {
                black += i32::from(-p);
            }
        }
        if white != 15 {
            return Err(PositionError::CheckerCount {
                side: Player::White,
                total: white,
            });
        }
        if black != 15 {
            return Err(PositionError::CheckerCount {
                side: Player::Black,
                total: black,
            });
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One failing case per validate() invariant, plus the clean case.
    #[test]
    fn initial_validates_clean() {
        assert_eq!(Position::initial().validate(), Ok(()));
    }

    #[test]
    fn negative_bar_is_rejected() {
        let mut pos = Position::initial();
        pos.bar[Player::White.index()] = -1;
        assert_eq!(
            pos.validate(),
            Err(PositionError::NegativeBar {
                side: Player::White
            })
        );
    }

    #[test]
    fn negative_off_is_rejected() {
        let mut pos = Position::initial();
        pos.off[Player::Black.index()] = -1;
        assert_eq!(
            pos.validate(),
            Err(PositionError::NegativeOff {
                side: Player::Black
            })
        );
    }

    #[test]
    fn invalid_cube_value_is_rejected() {
        let mut pos = Position::initial();
        pos.cube.value = 3; // not in {1,2,4,8,16,32,64}
        assert_eq!(
            pos.validate(),
            Err(PositionError::InvalidCubeValue { value: 3 })
        );
    }

    #[test]
    fn white_checker_count_is_enforced() {
        // Remove one white checker: white totals 14.
        let mut pos = Position::initial();
        pos.points[23] = 1; // white 2@24 -> 1@24
        assert_eq!(
            pos.validate(),
            Err(PositionError::CheckerCount {
                side: Player::White,
                total: 14
            })
        );
    }

    #[test]
    fn black_checker_count_is_enforced() {
        let mut pos = Position::initial();
        pos.points[0] = -1; // black 2@1 -> 1@1
        assert_eq!(
            pos.validate(),
            Err(PositionError::CheckerCount {
                side: Player::Black,
                total: 14
            })
        );
    }

    #[test]
    fn initial_matches_rules_md_s2_table() {
        // docs/rules.md §2 table, transcribed: white 2@24, 5@13, 3@8, 5@6;
        // black 2@1, 5@12, 3@17, 5@19; all other points empty; bars and
        // off piles 0; cube 1 unowned.
        let mut expected = [0i8; 24];
        expected[23] = 2; // white 2 on point 24
        expected[12] = 5; // white 5 on point 13
        expected[7] = 3; // white 3 on point 8
        expected[5] = 5; // white 5 on point 6
        expected[0] = -2; // black 2 on point 1
        expected[11] = -5; // black 5 on point 12
        expected[16] = -3; // black 3 on point 17
        expected[18] = -5; // black 5 on point 19
        let pos = Position::initial();
        assert_eq!(pos.points, expected);
        assert_eq!(pos.bar, [0, 0]);
        assert_eq!(pos.off, [0, 0]);
        assert_eq!(
            pos.cube,
            Cube {
                value: 1,
                owner: None
            }
        );
    }
}
