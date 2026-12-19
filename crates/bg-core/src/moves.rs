//! Single-move legality (engine-architecture §4.1; rules.md §3, §4, §6).
//!
//! `legal_moves(pos, die)` answers "which single moves may `pos.to_move`
//! play with this die?" — the building block for play generation (§4.2,
//! later phase). Maximality (§5) is NOT applied here; it lives in
//! `legal_plays`.

use crate::player::Player;
use crate::position::Position;

/// Where a checker sits: a board point (1..=24), the bar, or the off pile.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Location {
    Point(u8),
    Bar,
    Off,
}

/// One checker movement: `from` -> `to` using `die`.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Move {
    pub from: Location,
    pub to: Location,
    pub die: u8,
}

/// Every legal single move for `pos.to_move` with `die`.
///
/// Rules implemented (rules.md):
/// - §3.1 source ownership: the mover must hold the source point (or the bar).
/// - §3.2/§3.3 distance + destination: target = source ± die on a point
///   1..=24; the destination holds 0 or 1 OPPOSING checkers (own checkers
///   never block; exactly one opposing is a hit — legal, never mandatory).
/// - §4 bar priority: while the mover has a bar checker, the only legal
///   moves are entries into the opponent's home board (white enters 25-die,
///   black enters die); a blocked entry yields no move.
/// - §6 bear-off: legal only when every active checker is in the home board
///   and the bar is empty; then exact match (§6.1.1) or, failing that,
///   oversized from the farthest occupied home point iff the die exceeds
///   every occupied need (§6.1.2). Bearing off is never mandatory (§6.2):
///   a die may bear off OR make an internal move — both may appear here.
///
/// Deterministic order: bar-entry move first (when present, it is the only
/// source); otherwise internal moves in ascending source-point order, then
/// at most one bear-off move. `die` must be in 1..=6 (corpus and dice.rs
/// guarantee this).
pub fn legal_moves(pos: &Position, die: u8) -> Vec<Move> {
    let mover = pos.to_move;
    let mut moves = Vec::new();

    // §4: bar priority — entries only while the bar is occupied.
    if pos.bar[mover.index()] > 0 {
        let entry = match mover {
            Player::White => 25 - die, // white enters points 19..24
            Player::Black => die,      // black enters points 1..6
        };
        if destination_open(pos, entry, mover) {
            moves.push(Move {
                from: Location::Bar,
                to: Location::Point(entry),
                die,
            });
        }
        return moves;
    }

    // Internal moves: target = source + direction * die, on a point 1..=24,
    // destination open (§3.2, §3.3).
    for point in 1..=24u8 {
        if !holds(pos, point, mover) {
            continue;
        }
        let target = i16::from(point) + i16::from(mover.direction()) * i16::from(die);
        if !(1..=24).contains(&target) {
            continue;
        }
        let target = target as u8;
        if destination_open(pos, target, mover) {
            moves.push(Move {
                from: Location::Point(point),
                to: Location::Point(target),
                die,
            });
        }
    }

    // Bear-off (§6): only when every active checker is home (bar empty here,
    // since entries took precedence above).
    if all_active_in_home(pos, mover) {
        // §6.1.1 exact: the home point whose need equals the die (need is
        // injective per colour, so at most one).
        if let Some(point) = (1..=24u8).find(|&p| holds(pos, p, mover) && need(p, mover) == die) {
            moves.push(Move {
                from: Location::Point(point),
                to: Location::Off,
                die,
            });
        } else if let Some(farthest) = farthest_home_point(pos, mover) {
            // §6.1.2 oversized: die must exceed the need of EVERY occupied
            // home point; the farthest point holds the largest need, so
            // comparing against it is the whole test. No exact match exists
            // in this branch, and a die <= the farthest need bears nothing.
            if die > need(farthest, mover) {
                moves.push(Move {
                    from: Location::Point(farthest),
                    to: Location::Off,
                    die,
                });
            }
        }
    }

    moves
}

/// §3.1 source ownership: the mover holds at least one checker on `point`.
fn holds(pos: &Position, point: u8, mover: Player) -> bool {
    let v = pos.points[point as usize - 1];
    match mover {
        Player::White => v > 0,
        Player::Black => v < 0,
    }
}

/// Number of OPPOSING checkers on `point` for `mover` (own checkers never
/// block). White moves onto black checkers (negative counts); black moves
/// onto white checkers (positive counts). Computed in i32 so no i8 negation
/// can overflow.
fn opposing_count(pos: &Position, point: u8, mover: Player) -> i32 {
    let v = i32::from(pos.points[point as usize - 1]);
    match mover {
        Player::White => (-v).max(0),
        Player::Black => v.max(0),
    }
}

/// §3.3: a destination is open when it holds 0 or 1 opposing checkers.
fn destination_open(pos: &Position, point: u8, mover: Player) -> bool {
    opposing_count(pos, point, mover) <= 1
}

/// §6 precondition: the bar is empty AND every checker not yet borne off is
/// in the mover's home board. (Checkers already off are irrelevant — the
/// test applies to active checkers, not a literal count of 15.)
fn all_active_in_home(pos: &Position, mover: Player) -> bool {
    if pos.bar[mover.index()] > 0 {
        return false;
    }
    (1..=24u8).all(|p| !holds(pos, p, mover) || mover.is_home(p))
}

/// §6: need(p) = the die that bears a checker off point p.
/// White (home 1..6): need = p. Black (home 19..24): need = 25 - p.
fn need(point: u8, mover: Player) -> u8 {
    match mover {
        Player::White => point,
        Player::Black => 25 - point,
    }
}

/// §6.1.2: the occupied home point with the LARGEST need — the checker
/// farthest from bearing off. Only eligible for an oversized bear-off.
fn farthest_home_point(pos: &Position, mover: Player) -> Option<u8> {
    let mut best: Option<u8> = None;
    for p in 1..=24u8 {
        if holds(pos, p, mover)
            && mover.is_home(p)
            && best.is_none_or(|b| need(p, mover) > need(b, mover))
        {
            best = Some(p);
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::position::Cube;

    /// Build a points array from (point, MAGNITUDE) pairs: white entries are
    /// stored positive, black entries are stored NEGATIVE (the corpus
    /// convention). Totals are the caller's responsibility; legal_moves does
    /// not re-check conservation.
    fn make(white: &[(u8, i8)], black: &[(u8, i8)]) -> [i8; 24] {
        let mut a = [0i8; 24];
        for &(p, v) in white {
            a[p as usize - 1] = v;
        }
        for &(p, v) in black {
            a[p as usize - 1] = -v;
        }
        a
    }

    fn pos(points: [i8; 24], bar: [i8; 2], off: [i8; 2], to_move: Player) -> Position {
        Position {
            points,
            bar,
            off,
            cube: Cube {
                value: 1,
                owner: None,
            },
            to_move,
        }
    }

    fn to_point(from: u8, to: u8, die: u8) -> Move {
        Move {
            from: Location::Point(from),
            to: Location::Point(to),
            die,
        }
    }

    fn to_off(from: u8, die: u8) -> Move {
        Move {
            from: Location::Point(from),
            to: Location::Off,
            die,
        }
    }

    fn from_bar(to: u8, die: u8) -> Move {
        Move {
            from: Location::Bar,
            to: Location::Point(to),
            die,
        }
    }

    #[test]
    fn initial_position_die6() {
        // White {24:2, 13:5, 8:3, 6:5}: 8->2, 13->7, 24->18 open; 6->0 is
        // not an internal move (bear-off precondition fails: not all home).
        let pos = Position::initial();
        assert_eq!(
            legal_moves(&pos, 6),
            vec![to_point(8, 2, 6), to_point(13, 7, 6), to_point(24, 18, 6)]
        );
    }

    #[test]
    fn initial_position_die1_blocked_by_stack() {
        // 13->12 lands on 5 black checkers: blocked (§3.3). Others open.
        let pos = Position::initial();
        assert_eq!(
            legal_moves(&pos, 1),
            vec![to_point(6, 5, 1), to_point(8, 7, 1), to_point(24, 23, 1)]
        );
    }

    #[test]
    fn two_opposing_block_the_destination() {
        let pos = pos(
            make(&[(10, 1), (1, 14)], &[(7, 2), (19, 13)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        // Die 3: 10->7 lands on 2 black checkers -> blocked (§3.3).
        assert!(!legal_moves(&pos, 3).contains(&to_point(10, 7, 3)));
        // Die 2: 10->8 is an open destination -> legal.
        assert!(legal_moves(&pos, 2).contains(&to_point(10, 8, 2)));
    }

    #[test]
    fn own_stack_never_blocks() {
        let pos = pos(
            make(&[(10, 1), (12, 1), (1, 13)], &[(19, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let moves = legal_moves(&pos, 2);
        assert!(moves.contains(&to_point(12, 10, 2))); // lands on own checker
        assert!(moves.contains(&to_point(10, 8, 2)));
    }

    #[test]
    fn one_opposing_is_a_legal_hit() {
        // §3.1/§3.3: exactly one opposing checker is a hit — legal, and
        // never mandatory: with die 3 the hit (10->7) and a non-hit
        // (8->5) are both returned.
        let pos = pos(
            make(&[(10, 1), (8, 1), (1, 13)], &[(7, 1), (19, 14)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let moves = legal_moves(&pos, 3);
        assert!(moves.contains(&to_point(10, 7, 3))); // hit
        assert!(moves.contains(&to_point(8, 5, 3))); // non-hit alternative
    }

    #[test]
    fn bar_priority_white_entry_only() {
        // Initial position with one white checker on the bar.
        let mut pos = Position::initial();
        pos.points[23] = 1; // 2@24 -> 1@24; the bar holds the other
        pos.bar[Player::White.index()] = 1;
        // Die 3: entry 25-3 = 22, empty -> the ONLY legal move (§4).
        assert_eq!(legal_moves(&pos, 3), vec![from_bar(22, 3)]);
        // Die 6: entry 19 holds 5 black checkers -> blocked, no moves.
        assert!(legal_moves(&pos, 6).is_empty());
    }

    #[test]
    fn bar_entry_black_uses_die_directly() {
        // Black to move with one checker on the bar; white all on point 1.
        let pos = pos(make(&[(1, 15)], &[(24, 14)]), [0, 1], [0, 0], Player::Black);
        // Black enters point `die`: die 2 -> 2, die 6 -> 6; both empty.
        assert_eq!(legal_moves(&pos, 2), vec![from_bar(2, 2)]);
        assert_eq!(legal_moves(&pos, 6), vec![from_bar(6, 6)]);
    }

    #[test]
    fn bear_off_exact() {
        // All active checkers home; die 5 exactly matches point 5.
        // Internal from 1 or 5 is impossible (targets <= 0); only the bear.
        let pos = pos(
            make(&[(1, 14), (5, 1)], &[(19, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        assert_eq!(legal_moves(&pos, 5), vec![to_off(5, 5)]);
    }

    #[test]
    fn bear_off_oversized_takes_only_the_farthest() {
        // {1,2,3} occupied, die 5: no exact match, 5 exceeds every need,
        // bear ONLY point 3 (the farthest). Points 1 and 2 are not bearable.
        let board_a = pos(
            make(&[(1, 13), (2, 1), (3, 1)], &[(19, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        assert_eq!(legal_moves(&board_a, 5), vec![to_off(3, 5)]);
        // {1,4} occupied, die 5: bear point 4, not 1 (§6.1 worked example).
        let board_b = pos(
            make(&[(1, 14), (4, 1)], &[(19, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        assert_eq!(legal_moves(&board_b, 5), vec![to_off(4, 5)]);
    }

    #[test]
    fn bear_off_below_farthest_bears_nothing_internal_still_legal() {
        // §6.1 worked example: {1,4}, die 3 -> no exact 3, 3 < 4 (farthest),
        // so the die bears NOTHING; it may still be played as 4->1 (§6.2).
        let pos = pos(
            make(&[(1, 14), (4, 1)], &[(19, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        assert_eq!(legal_moves(&pos, 3), vec![to_point(4, 1, 3)]);
    }

    #[test]
    fn bear_off_requires_every_active_checker_home() {
        // One white checker on 13 (outside home): the §6 precondition fails,
        // so no bear-off is legal even though 13->7 is open.
        let pos = pos(
            make(&[(13, 1), (1, 13), (6, 1)], &[(19, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let moves = legal_moves(&pos, 6);
        assert!(!moves.iter().any(|m| m.to == Location::Off));
        assert!(moves.contains(&to_point(13, 7, 6)));
    }

    #[test]
    fn bar_checker_blocks_bear_off() {
        // White {1:13, 5:1} + 1 on the bar = 15. Die 5 would exactly bear
        // point 5, but the bar is occupied -> only the bar entry is legal.
        let pos = pos(
            make(&[(1, 13), (5, 1)], &[(19, 15)]),
            [1, 0],
            [0, 0],
            Player::White,
        );
        let moves = legal_moves(&pos, 5);
        assert_eq!(moves, vec![from_bar(20, 5)]); // 25-5 = 20, empty
        assert!(!moves.iter().any(|m| m.to == Location::Off));
    }

    #[test]
    fn bear_off_after_some_checkers_already_off() {
        // White has borne off 4; the 11 remaining are all in home (points 3
        // and 5). The test applies to ACTIVE checkers, not a literal 15.
        let pos = pos(
            make(&[(3, 6), (5, 5)], &[(19, 15)]),
            [0, 0],
            [4, 0],
            Player::White,
        );
        // Die 6: no exact match (needs 3, 5), 6 > 5 (farthest) -> bear 5.
        assert_eq!(legal_moves(&pos, 6), vec![to_off(5, 6)]);
        // Die 3: exact bear on point 3 AND the internal 5->2 both legal.
        assert_eq!(legal_moves(&pos, 3), vec![to_point(5, 2, 3), to_off(3, 3)]);
    }

    #[test]
    fn bear_off_not_mandatory_both_choices_exist() {
        // §6.2 / corpus bear-off-optional: white {1:13, 5:1, 6:1}. Die 5 may
        // bear point 5 exactly OR play the internal move 6->1; both legal.
        let pos = pos(
            make(&[(1, 13), (5, 1), (6, 1)], &[(19, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        assert_eq!(legal_moves(&pos, 5), vec![to_point(6, 1, 5), to_off(5, 5)]);
    }

    #[test]
    fn black_bear_off_mirrors_white() {
        // Black home 19..24, need(p) = 25 - p. Black {19:14, 24:1}, die 1:
        // exact bear on point 24 (need 1); internal 19->20 is open.
        let pos = pos(
            make(&[(1, 15)], &[(19, 14), (24, 1)]),
            [0, 0],
            [0, 0],
            Player::Black,
        );
        assert_eq!(
            legal_moves(&pos, 1),
            vec![to_point(19, 20, 1), to_off(24, 1)]
        );
        // Die 6: need(19) = 6 -> exact bear on point 19; 24+6 is off-board.
        assert_eq!(legal_moves(&pos, 6), vec![to_off(19, 6)]);
    }
}
