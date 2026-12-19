//! Legal-play generation with maximality (engine-architecture §4.2, §4.3,
//! §2.4; docs/rules.md §5).
//!
//! Two layers on top of [`crate::moves::legal_moves`]:
//!
//! - [`legal_plays`] enumerates the full sequence space (dice in either
//!   order; up to four applications on doubles), applies the §5 maximality
//!   filter, and dedups to one canonical sequence per distinct final
//!   position (§2.4).
//! - [`legal_next_moves`] offers, for the one-checker-at-a-time UI, only
//!   moves extendable to a maximal play given the dice still unplayed.
//!
//! [`apply_move`] / [`apply_play`] implement the board bookkeeping (points,
//! bar, off) for a legal move; they assume the move came from
//! [`crate::moves::legal_moves`] and panic otherwise. The brute-force
//! reference enumerator (§5 of the architecture doc) deliberately does NOT
//! use these — it has its own board type and apply function.

use std::collections::HashSet;

use crate::moves::{legal_moves, Location, Move};
use crate::player::Player;
use crate::position::Position;

/// An ordered sequence of moves applying the dice (§2.4). At most 4 moves
/// (doubles), at most 2 otherwise. Stored in application order; each
/// distinct final position keeps ONE canonical sequence — the first in the
/// deterministic enumeration order of [`legal_plays`].
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Play {
    pub moves: Vec<Move>,
}

/// Apply one legal move to `pos`, returning the new position.
///
/// Precondition: `m` was produced by [`legal_moves`] for `pos` (or is an
/// equivalent legal move). Applying anything else panics: a move from the
/// off pile or to the bar is not a backgammon move, and silently accepting
/// it would corrupt the board.
///
/// Bookkeeping: the source loses one mover checker (point or bar); the
/// destination gains it, hitting a blot (exactly one opposing checker) sends
/// that checker to its bar (§3.1); `Off` increments the mover's off pile.
pub fn apply_move(pos: &Position, m: &Move) -> Position {
    let mut next = *pos;
    let mover = pos.to_move;
    let opponent = mover.opponent();
    // Sign of a mover-owned checker: white positive, black negative.
    let own: i8 = match mover {
        Player::White => 1,
        Player::Black => -1,
    };
    match m.from {
        Location::Point(p) => next.points[p as usize - 1] -= own,
        Location::Bar => next.bar[mover.index()] -= 1,
        Location::Off => panic!("apply_move: a checker cannot move from the off pile"),
    }
    match m.to {
        Location::Point(q) => {
            let v = next.points[q as usize - 1];
            if v == -own {
                // Hit (§3.1): the single opposing checker goes to its bar;
                // the mover's checker takes the point.
                next.bar[opponent.index()] += 1;
                next.points[q as usize - 1] = own;
            } else {
                next.points[q as usize - 1] += own;
            }
        }
        Location::Off => next.off[mover.index()] += 1,
        Location::Bar => panic!("apply_move: a checker cannot move to the bar"),
    }
    next
}

/// Apply a whole play (each move in order). Same preconditions as
/// [`apply_move`].
pub fn apply_play(pos: &Position, play: &Play) -> Position {
    let mut p = *pos;
    for m in &play.moves {
        p = apply_move(&p, m);
    }
    p
}

/// The dice still unplayed this turn (§4.3). A normal roll holds two values;
/// a double holds up to FOUR. `len` counts values still to apply and never
/// exceeds the roll's arity, so a mid-turn state is fully described by
/// `(position, DiceRemaining)`.
///
/// Maximality invariant: because `legal_next_moves` offers only moves
/// extendable to a maximal play from a full-dice start, each step re-filters
/// against the dice that remain, so any sequence of choices terminates in a
/// maximal play. Caveat: UI undo MUST restore the exact earlier
/// `(position, DiceRemaining)` state, or the invariant breaks.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct DiceRemaining {
    /// Die values still to play, in the order they were rolled. Entries
    /// beyond `len` are ignored (zero-padded for doubles).
    pub values: [u8; 4],
    /// How many entries of `values` are still unplayed.
    pub len: u8,
}

impl DiceRemaining {
    /// The full roll for a turn: the two dice, four entries on a double.
    pub fn from_roll(dice: [u8; 2]) -> DiceRemaining {
        let mut values = [0u8; 4];
        values[0] = dice[0];
        values[1] = dice[1];
        if dice[0] == dice[1] {
            values[2] = dice[0];
            values[3] = dice[1];
        }
        DiceRemaining {
            values,
            len: if dice[0] == dice[1] { 4 } else { 2 },
        }
    }
}

/// Enumerate every legal move sequence (all lengths, dice in either order)
/// from `pos` using the multiset `values`. Deterministic order: at each
/// step, distinct values in first-appearance order, moves in
/// [`legal_moves`] order.
fn enumerate(pos: &Position, values: &[u8], cur: Vec<Move>, out: &mut Vec<Vec<Move>>) {
    out.push(cur.clone());
    // Distinct values, first-appearance order.
    let mut seen_values: Vec<u8> = Vec::new();
    for &v in values {
        if !seen_values.contains(&v) {
            seen_values.push(v);
        }
    }
    for v in seen_values {
        // Remove one copy of v from the multiset.
        let mut rest: Vec<u8> = Vec::with_capacity(values.len() - 1);
        let mut removed = false;
        for &x in values {
            if !removed && x == v {
                removed = true;
                continue;
            }
            rest.push(x);
        }
        for m in legal_moves(pos, v) {
            // `pos` here is the position after the moves in `cur`; sibling
            // branches each start from the same board with one copy of `v`
            // consumed.
            let p = apply_move(pos, &m);
            let mut next_cur = cur.clone();
            next_cur.push(m);
            enumerate(&p, &rest, next_cur, out);
        }
    }
}

/// Maximal legal sequences for an arbitrary multiset of die values (§5):
/// enumerate the full sequence space, keep only the maximal length, apply the
/// §5.2 higher-die tie-break. NOT deduplicated — see [`legal_next_moves`] for
/// why the pre-dedup set is the right one for the UI.
fn maximal_sequences(pos: &Position, values: &[u8]) -> Vec<Vec<Move>> {
    if values.is_empty() {
        return Vec::new();
    }
    let mut sequences: Vec<Vec<Move>> = Vec::new();
    enumerate(pos, values, Vec::new(), &mut sequences);

    // §5.3: nothing legal anywhere -> no maximal sequences (the caller
    // interprets this: legal_plays returns the empty-play marker).
    let max_len = sequences.iter().map(|s| s.len()).max().unwrap_or(0);
    if max_len == 0 {
        return Vec::new();
    }

    // Keep only maximal-length sequences, in enumeration order.
    let maximal: Vec<Vec<Move>> = sequences
        .into_iter()
        .filter(|s| s.len() == max_len)
        .collect();

    // §5.2 tie-break, non-doubles only: if no play can use both dice and
    // BOTH dice are individually playable from `pos`, only the higher die
    // may be played. (If only one die is playable, every maximal sequence
    // already uses it, so no filter is needed.)
    let distinct: Vec<u8> = {
        let mut d: Vec<u8> = Vec::new();
        for &v in values {
            if !d.contains(&v) {
                d.push(v);
            }
        }
        d.sort_unstable();
        d
    };
    let keep_higher_only: Option<u8> = if max_len == 1 && distinct.len() >= 2 {
        let both_playable = distinct.iter().all(|&v| !legal_moves(pos, v).is_empty());
        if both_playable {
            Some(*distinct.last().unwrap())
        } else {
            None
        }
    } else {
        None
    };
    match keep_higher_only {
        None => maximal,
        Some(higher) => maximal
            .into_iter()
            .filter(|seq| seq.iter().all(|m| m.die == higher))
            .collect(),
    }
}

/// Core generation: maximal sequences collapsed to one canonical `Play` per
/// distinct final position (§2.4).
fn plays_for_values(pos: &Position, values: &[u8]) -> Vec<Play> {
    if values.is_empty() {
        return Vec::new();
    }
    let maximal = maximal_sequences(pos, values);
    // §5.3: nothing legal -> the empty-play marker (turn passes).
    if maximal.is_empty() {
        return vec![Play { moves: Vec::new() }];
    }

    // §2.4 dedup: one canonical sequence per distinct final position.
    // "Canonical" = first in the deterministic enumeration order.
    let mut seen: HashSet<Position> = HashSet::new();
    let mut plays: Vec<Play> = Vec::new();
    for seq in maximal {
        let play = Play { moves: seq };
        let final_pos = apply_play(pos, &play);
        if seen.insert(final_pos) {
            plays.push(play);
        }
    }
    plays
}

/// Every legal play for `pos` with the two rolled dice (§4.2, rules.md §5):
/// maximal-dice filter over the full sequence space, one canonical sequence
/// per distinct final position. Returns the empty-play marker
/// (`Play { moves: [] }`) exactly when no move is legal (§5.3, turn passes).
pub fn legal_plays(pos: &Position, dice: [u8; 2]) -> Vec<Play> {
    // Doubles carry FOUR applications of the same value (rules.md §5), not
    // two: expand via DiceRemaining so the sequence space is correct.
    legal_plays_remaining(pos, &DiceRemaining::from_roll(dice))
}

/// Every legal play for the dice still UNPLAYED (§4.2, §5): the
/// remaining-value slice of [`legal_plays`]. Returns the empty-play marker
/// exactly when no move is legal (§5.3). The game state machine uses this to
/// offer whole plays mid-turn; [`legal_plays`] is the full-roll entry point.
pub fn legal_plays_remaining(pos: &Position, remaining: &DiceRemaining) -> Vec<Play> {
    plays_for_values(pos, &remaining.values[..usize::from(remaining.len)])
}

/// Legal moves available RIGHT NOW given the dice still unplayed (§4.3).
/// Returns only moves extendable to a maximal play, so the one-checker-at-a-
/// time UI never offers a dead end.
///
/// The offered set is computed over maximal SEQUENCES, not over the deduped
/// plays of [`legal_plays`]: §2.4 dedup collapses sequences that reach the
/// same final position to one canonical representative, but a move that
/// extends to ANY maximal sequence is still a legal move the UI must offer
/// (e.g. from the initial position with dice 1,2, the move 6→4 extends to
/// the maximal play 6→4, 4→3 even though 6→5, 5→3 reaches the same final
/// position and is the canonical representative). Hiding it would remove a
/// legal move from the player, which is worse than the dead ends this API
/// exists to prevent. The §5.2 tie-break IS applied (it is a §5 rule, not a
/// dedup concern).
///
/// Deterministic order: first-move order of the maximal sequences,
/// deduplicated by move identity. Empty when no dice remain or nothing is
/// legal.
pub fn legal_next_moves(pos: &Position, remaining: &DiceRemaining) -> Vec<Move> {
    let values = &remaining.values[..usize::from(remaining.len)];
    let mut out: Vec<Move> = Vec::new();
    for seq in maximal_sequences(pos, values) {
        if let Some(&m) = seq.first() {
            if !out.contains(&m) {
                out.push(m);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::position::Cube;

    /// Build a points array from (point, MAGNITUDE) pairs: white entries are
    /// stored positive, black entries NEGATIVE (corpus convention). Totals
    /// are the caller's responsibility.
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

    fn play(moves: Vec<Move>) -> Play {
        Play { moves }
    }

    // ---- apply_move / apply_play -----------------------------------------

    #[test]
    fn apply_move_hit_sends_blot_to_bar() {
        // White 10 hits the black blot on 7 (§3.1).
        let p = pos(
            make(&[(10, 1), (1, 14)], &[(7, 1), (19, 14)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let next = apply_move(&p, &to_point(10, 7, 3));
        assert_eq!(next.points[9], 0); // 10 emptied
        assert_eq!(next.points[6], 1); // white now on 7
        assert_eq!(next.bar[Player::Black.index()], 1); // blot to black's bar
        assert_eq!(next.validate(), Ok(()));
    }

    #[test]
    fn apply_move_bar_entry_and_bear_off_conserve() {
        // Bar entry: white bar checker enters 22 (25 - 3).
        let p = pos(make(&[(1, 14)], &[(24, 15)]), [1, 0], [0, 0], Player::White);
        let entered = apply_move(&p, &from_bar(22, 3));
        assert_eq!(entered.bar[Player::White.index()], 0);
        assert_eq!(entered.points[21], 1);
        assert_eq!(entered.validate(), Ok(()));
        // Bear-off: exact match on point 5.
        let b = pos(
            make(&[(1, 14), (5, 1)], &[(19, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let off = apply_move(&b, &to_off(5, 5));
        assert_eq!(off.points[4], 0);
        assert_eq!(off.off[Player::White.index()], 1);
        assert_eq!(off.validate(), Ok(()));
    }

    #[test]
    fn apply_play_keeps_position_valid() {
        // Every legal play of the initial position (dice 6,5) ends valid.
        let p = Position::initial();
        for play in legal_plays(&p, [6, 5]) {
            assert_eq!(apply_play(&p, &play).validate(), Ok(()));
        }
    }

    // ---- §5 maximality ----------------------------------------------------

    #[test]
    fn no_legal_move_returns_empty_play_marker() {
        // Corpus no-legal-move-pass: white 15 on point 10, dice 3 and 4,
        // both destinations hold 2 black checkers.
        let p = pos(
            make(&[(10, 15)], &[(1, 11), (6, 2), (7, 2)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        assert_eq!(legal_plays(&p, [3, 4]), vec![play(Vec::new())]);
        assert_eq!(legal_plays(&p, [4, 3]), vec![play(Vec::new())]);
    }

    #[test]
    fn must_play_both_dice_when_a_sequence_exists() {
        // Corpus must-play-both-dice: white 24, dice 1 and 2.
        let p = pos(
            make(&[(24, 1), (13, 14)], &[(1, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let plays = legal_plays(&p, [1, 2]);
        assert!(!plays.is_empty());
        for play in &plays {
            assert_eq!(play.moves.len(), 2, "§5.1: both dice must be played");
        }
        // The specific chain 24->23 (1) then 23->21 (2) exists.
        assert!(plays.contains(&play(vec![to_point(24, 23, 1), to_point(23, 21, 2)])));
    }

    #[test]
    fn higher_die_required_when_both_playable_but_no_sequence() {
        // §5.2 both-individually-playable branch: white 24 only; black walls
        // 18/19/20 with 2 each. Die 2 (24->22) and die 3 (24->21) are each
        // playable, but after either, the other die is blocked: no sequence
        // uses both dice. The higher die (3) must be played.
        let p = pos(
            make(&[(24, 1)], &[(18, 2), (19, 2), (20, 2)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        // Sanity: each die is individually playable.
        assert!(!legal_moves(&p, 2).is_empty());
        assert!(!legal_moves(&p, 3).is_empty());
        // No both-dice sequence exists (checked over the full space).
        assert!(legal_plays(&p, [2, 3]).iter().all(|pl| pl.moves.len() == 1));
        assert_eq!(
            legal_plays(&p, [2, 3]),
            vec![play(vec![to_point(24, 21, 3)])],
            "§5.2: higher die only"
        );
        // Order of the roll does not matter.
        assert_eq!(
            legal_plays(&p, [3, 2]),
            vec![play(vec![to_point(24, 21, 3)])]
        );
    }

    #[test]
    fn lower_die_played_when_only_it_is_playable() {
        // Corpus lower-die-only: die 4 blocked everywhere (24->20, 13->9 each
        // land on 2 black); die 3 playable (24->21, 13->10) and still blocked
        // afterwards. Max dice used = 1, and it is the LOWER die.
        let p = pos(
            make(
                &[(13, 14), (24, 1)],
                &[(1, 7), (6, 2), (9, 2), (17, 2), (20, 2)],
            ),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let plays = legal_plays(&p, [3, 4]);
        assert_eq!(plays.len(), 2);
        for play in &plays {
            assert_eq!(play.moves.len(), 1, "§5.2: only the lower die is playable");
            assert_eq!(play.moves[0].die, 3);
        }
        assert!(plays.contains(&play(vec![to_point(24, 21, 3)])));
        assert!(plays.contains(&play(vec![to_point(13, 10, 3)])));
    }

    #[test]
    fn doubles_partial_play_takes_the_maximum() {
        // §5.2 doubles partial-play clause, with a position where partial
        // play is genuine: single checkers on 13 and 24, dice 3,3. Moves
        // 13->10 and 24->21 are legal; afterwards 10->7 and 21->18 are each
        // blocked by 2 black, and no further move exists: 2 of 4 is maximal.
        // (The corpus case `doubles-partial-play` pins this rule but its
        // position holds 14 on point 13, where §3.3 own-stack repetition
        // allows a 4-move play — reported to the orchestrator; the corpus is
        // frozen and not edited here.)
        let p = pos(
            make(&[(2, 13), (13, 1), (24, 1)], &[(1, 11), (7, 2), (18, 2)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let plays = legal_plays(&p, [3, 3]);
        // The two moves are independent, so both orders reach the SAME final
        // position: §2.4 dedup keeps one canonical sequence (die-2-first is
        // not applicable here; the die-3 source order 13 before 24 decides).
        assert_eq!(plays.len(), 1);
        assert_eq!(plays[0].moves.len(), 2, "§5.2 doubles partial-play clause");
        assert_eq!(
            plays[0],
            play(vec![to_point(13, 10, 3), to_point(24, 21, 3)])
        );
    }

    #[test]
    fn dedup_keeps_one_canonical_sequence_per_final_position() {
        // §2.4 dedup: white {2:13, 24:2}, dice 2,3. Four 2-move sequences
        // exist, but they reach only TWO distinct final positions: the pairs
        // [24->22, 24->21]/[24->21, 24->22] and [24->22, 22->19]/
        // [24->21, 21->19] collide. Only the canonical (first in enumeration
        // order — the die-2 branch) representative of each is kept.
        let p = pos(
            make(&[(2, 13), (24, 2)], &[(1, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let plays = legal_plays(&p, [2, 3]);
        assert_eq!(plays.len(), 2);
        assert!(plays.contains(&play(vec![to_point(24, 22, 2), to_point(24, 21, 3)])));
        assert!(plays.contains(&play(vec![to_point(24, 22, 2), to_point(22, 19, 3)])));
        assert!(
            !plays.contains(&play(vec![to_point(24, 21, 3), to_point(24, 22, 2)])),
            "duplicate final position must be deduped to the canonical sequence"
        );
        assert!(
            !plays.contains(&play(vec![to_point(24, 21, 3), to_point(21, 19, 2)])),
            "duplicate final position must be deduped to the canonical sequence"
        );
    }

    #[test]
    fn bar_entry_doubles_partial_play() {
        // Corpus bar-entry-doubles-partial: white bar checker on 6,6. Entry
        // 25-6 = 19 is legal; nothing after it is (14->8 and 19->13 each
        // blocked by 2 black). Maximal play = the entry alone, 1 of 4 moves.
        let p = pos(
            make(&[(14, 14)], &[(1, 11), (8, 2), (13, 2)]),
            [1, 0],
            [0, 0],
            Player::White,
        );
        assert_eq!(legal_plays(&p, [6, 6]), vec![play(vec![from_bar(19, 6)])]);
    }

    #[test]
    fn bear_off_farthest_only_enables_both_dice() {
        // Corpus bear-off-farthest-enables-both-dice: white {1:12, 2:2, 5:1}.
        // Die 6 is oversized -> bears ONLY the farthest occupied home point.
        // Die 1 then bears point 1 exactly. A both-dice play exists, so both
        // dice are mandatory; the farthest-only choice is what makes it
        // possible. (An internal 5->4 with die 1 first is also legal — then
        // point 4 IS the farthest and die 6 bears it.)
        let p = pos(
            make(&[(1, 12), (2, 2), (5, 1)], &[(24, 15)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let plays = legal_plays(&p, [6, 1]);
        // [bear5, 2->1] and [2->1, bear5] reach the same final position and
        // dedup; [bear5, bear1] and [bear1, bear5] likewise.
        assert_eq!(plays.len(), 3);
        for play in &plays {
            assert_eq!(play.moves.len(), 2, "§5.1: a both-dice play exists");
            // §6.1 farthest-only: die 6 never bears points 1 or 2.
            for m in &play.moves {
                if m.to == Location::Off && m.die == 6 {
                    assert!(
                        m.from == Location::Point(5) || m.from == Location::Point(4),
                        "die-6 bear-off from an illegal point: {m:?}"
                    );
                }
            }
        }
        // Canonical first play: die 6 branch first, and at that level the
        // internal 2->1 (own stack) precedes the exact bear of point 1.
        assert_eq!(
            plays[0],
            play(vec![to_off(5, 6), to_point(2, 1, 1)]),
            "canonical = enumeration order"
        );
        // The pure bear-off chain exists too.
        assert!(plays.contains(&play(vec![to_off(5, 6), to_off(1, 1)])));
    }

    // ---- legal_next_moves (§4.3) ------------------------------------------

    #[test]
    fn next_moves_from_initial_are_all_extendable() {
        // Every legal single move from the initial position extends to a
        // maximal 2-move play, so legal_next_moves offers all of them.
        let p = Position::initial();
        let remaining = DiceRemaining::from_roll([1, 2]);
        let offered = legal_next_moves(&p, &remaining);
        let mut all: Vec<Move> = Vec::new();
        for die in [1u8, 2u8] {
            for m in legal_moves(&p, die) {
                assert!(
                    offered.contains(&m),
                    "move {m:?} is extendable but not offered"
                );
                if !all.contains(&m) {
                    all.push(m);
                }
            }
        }
        assert_eq!(offered.len(), all.len(), "offered set == every legal move");
    }

    #[test]
    fn next_moves_never_offer_a_dead_end_under_section_5_2() {
        // §5.2 scenario: only the higher die may be played. The UI must not
        // be offered the die-2 move (24->22) even though it is individually
        // legal, and after the forced die-3 move nothing remains.
        let p = pos(
            make(&[(24, 1)], &[(18, 2), (19, 2), (20, 2)]),
            [0, 0],
            [0, 0],
            Player::White,
        );
        let remaining = DiceRemaining::from_roll([2, 3]);
        let offered = legal_next_moves(&p, &remaining);
        assert_eq!(offered, vec![to_point(24, 21, 3)]);
        let after = apply_move(&p, &offered[0]);
        // The lower die (2) is the one still unplayed — and it is wasted:
        // §5.2 forced the higher die, so nothing may be played next.
        let remaining_after = DiceRemaining {
            values: [2, 0, 0, 0],
            len: 1,
        };
        assert!(legal_next_moves(&after, &remaining_after).is_empty());
    }

    #[test]
    fn next_moves_empty_when_no_dice_remain() {
        let p = Position::initial();
        let remaining = DiceRemaining {
            values: [0, 0, 0, 0],
            len: 0,
        };
        assert!(legal_next_moves(&p, &remaining).is_empty());
    }
}
