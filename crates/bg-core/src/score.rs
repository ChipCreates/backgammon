//! Scoring and winning (rules.md §8; engine-architecture §6).
//!
//! Two paths end a game (engine-architecture §6):
//!
//! 1. **Normal win** — the winner bears off the 15th checker. Point score =
//!    cube value x multiplier, where the multiplier is 1 (single: the loser
//!    bore off at least one checker), 2 (gammon: the loser bore off none),
//!    or 3 (backgammon: the loser bore off none AND, at the moment of the
//!    final bear-off, has a checker on the bar or on a point in the WINNER's
//!    home board). [`multiplier`] and [`game_points`] implement this on the
//!    final position.
//! 2. **Cube decline** — the game ends immediately and the offerer wins a
//!    single game at the PRE-DOUBLE cube value (multiplier 1; no gammon
//!    check). The arithmetic is trivial (`points = pre_double_cube`) and
//!    lives in `game.rs::Game::decline_double`; it is documented here
//!    because it is the only scoring path that does NOT read a final
//!    position.
//!
//! Cube cap (ADR 0010, labelled variant): the cube stops at 64, so the
//! largest possible game score is 64 x 3 = 192 — `u16` throughout, and
//! `GameResult.points` / `Match.score` stay consistent with the cap.

use crate::player::Player;
use crate::position::Position;

/// The side that has borne off all 15 checkers (§8), or `None` when the
/// position is not a finished game.
#[must_use]
pub fn finished_winner(pos: &Position) -> Option<Player> {
    if pos.off[Player::White.index()] == 15 {
        Some(Player::White)
    } else if pos.off[Player::Black.index()] == 15 {
        Some(Player::Black)
    } else {
        None
    }
}

/// Multiplier for a completed game (§8): 1 single, 2 gammon, 3 backgammon.
///
/// Evaluated on the FINAL position (the winner has borne off all 15):
/// - the loser has borne off at least one checker -> single (1);
/// - the loser has borne off none -> gammon (2), upgraded to backgammon (3)
///   when the loser still has a checker on the bar or on a point in the
///   WINNER's home board at the moment of the final bear-off.
///
/// Panics if `winner` has not borne off all 15 (not a completed game).
#[must_use]
pub fn multiplier(pos: &Position, winner: Player) -> u8 {
    assert_eq!(
        pos.off[winner.index()],
        15,
        "multiplier: winner has not borne off all 15"
    );
    let loser = winner.opponent();
    if pos.off[loser.index()] > 0 {
        return 1;
    }
    if pos.bar[loser.index()] > 0 {
        return 3;
    }
    // Winner's home board: white 1..6, black 19..24.
    let start: u8 = match winner {
        Player::White => 1,
        Player::Black => 19,
    };
    for point in start..=start + 5 {
        let v = pos.points[point as usize - 1];
        // Loser's checkers on that point: white loser -> positive count,
        // black loser -> negative count. Magnitudes are <= 15, so negating
        // in i8 cannot overflow.
        let loser_count = match loser {
            Player::White => v,
            Player::Black => -v,
        };
        if loser_count > 0 {
            return 3;
        }
    }
    2
}

/// Point score of a completed game: cube value x multiplier (§8).
/// Max 64 x 3 = 192 (cube cap, ADR 0010) — fits `u16`.
#[must_use]
pub fn game_points(pos: &Position, winner: Player) -> u16 {
    pos.cube.value * u16::from(multiplier(pos, winner))
}

/// Point score when the optional Jacoby rule is in force: while the cube is
/// still centred/turned (value 1), a gammon or backgammon counts as a single
/// game; once a double has been accepted (value > 1) normal scoring applies.
#[must_use]
pub fn game_points_with_jacoby(pos: &Position, winner: Player, jacoby: bool) -> u16 {
    if jacoby && pos.cube.value == 1 {
        pos.cube.value
    } else {
        game_points(pos, winner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::position::Cube;

    /// White has borne off all 15; `black_home` lists (point, MAGNITUDE) of
    /// black checkers still on the board. Totals conserving unless noted.
    fn white_won(off_black: i8, bar_black: i8, black_home: &[(u8, i8)]) -> Position {
        let mut points = [0i8; 24];
        for &(p, v) in black_home {
            points[p as usize - 1] = -v;
        }
        Position {
            points,
            bar: [0, bar_black],
            off: [15, off_black],
            cube: Cube {
                value: 1,
                owner: None,
            },
            to_move: Player::White,
        }
    }

    #[test]
    fn single_win_even_with_bar_checker() {
        // Loser bore off one checker -> single (1), bar irrelevant.
        let p = white_won(1, 1, &[(19, 13)]);
        assert_eq!(multiplier(&p, Player::White), 1);
    }

    #[test]
    fn gammon() {
        // Loser bore off none, nothing on the bar, nothing in white's home.
        let p = white_won(0, 0, &[(19, 15)]);
        assert_eq!(multiplier(&p, Player::White), 2);
    }

    #[test]
    fn backgammon_via_bar() {
        let p = white_won(0, 1, &[(19, 14)]);
        assert_eq!(multiplier(&p, Player::White), 3);
    }

    #[test]
    fn backgammon_via_winner_home_board() {
        // Loser has a checker in the WINNER's home board (white home 1..6).
        let p = white_won(0, 0, &[(19, 13), (3, 2)]);
        assert_eq!(multiplier(&p, Player::White), 3);
    }

    #[test]
    fn loser_checker_in_own_home_is_not_backgammon() {
        // Black's checker on 19 is in black's OWN home; only the winner's
        // home board counts for the backgammon upgrade.
        let p = white_won(0, 0, &[(19, 15)]);
        assert_eq!(multiplier(&p, Player::White), 2);
    }

    #[test]
    fn game_points_multiplies_by_cube() {
        let mut p = white_won(0, 0, &[(19, 15)]);
        assert_eq!(game_points(&p, Player::White), 2);
        p.cube.value = 4;
        assert_eq!(game_points(&p, Player::White), 8);
    }

    #[test]
    fn finished_winner_detects_the_bearer() {
        assert_eq!(finished_winner(&white_won(3, 0, &[])), Some(Player::White));
        let mut unfinished = white_won(3, 0, &[]);
        unfinished.off[0] = 2;
        assert_eq!(finished_winner(&unfinished), None);
    }

    #[test]
    #[should_panic]
    fn multiplier_panics_when_winner_has_not_finished() {
        let p = Position {
            points: [0i8; 24],
            bar: [0, 0],
            off: [2, 13],
            cube: Cube {
                value: 1,
                owner: None,
            },
            to_move: Player::White,
        };
        let _ = multiplier(&p, Player::White);
    }
}
