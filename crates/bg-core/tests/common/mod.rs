//! Shared test harness for engine cross-checks (engine-architecture §5).
//!
//! This module lives OUTSIDE the crate (`tests/common/`, not `src/`), so the
//! brute-force reference enumerator here is structurally independent of the
//! fast path: it has its OWN board type ([`BruteBoard`]), its OWN move type
//! ([`BruteMove`]), its OWN legality check and apply function, re-derived
//! from the text of `docs/rules.md` — it NEVER calls `legal_moves`,
//! `legal_plays`, `apply_move`, or `apply_play`. It converts to/from the
//! public [`Position`] only at the boundary, and it applies the §5 maximality
//! filter itself.
//!
//! Also here: the stratified position generator (§5 strata: bear-off-heavy,
//! bar-with-blocked-entry, doubles-partial, contact vs race, uniform), the
//! mirror transform (p <-> 25-p, colors swapped, `to_move` flipped), and a
//! minimal corpus reader so corpus cases can serve as targeted examples in
//! the same harness.
//!
//! Determinism: every generator is seeded from a fixed literal seed in the
//! test, using the project's own [`Xoshiro256ss`] — failures are
//! reproducible.

use std::collections::HashSet;

use bg_core::rng::Xoshiro256ss;
use bg_core::{Cube, Location, Play, Player, Position};

/// The brute board: a plain signed point array plus bar/off counts and the
/// mover. Deliberately minimal and separate from [`Position`]; the cube is
/// carried opaquely (no move ever touches it) so results convert back 1:1.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct BruteBoard {
    /// Index i = point i+1. Positive = white, negative = black (the corpus
    /// convention, pinned by rules.md §1 / engine-architecture §2.1).
    pub points: [i8; 24],
    /// `[white, black]` checkers on the bar.
    pub bar: [i8; 2],
    /// `[white, black]` checkers borne off.
    pub off: [i8; 2],
    /// Copied through untouched: the doubling cube never changes mid-turn.
    pub cube: Cube,
    pub to_move: Player,
}

/// Where a checker is on a [`BruteBoard`]. `from` is never `Off`; `to` is
/// never `Bar` (a checker cannot move from off or to the bar).
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum BruteLoc {
    Point(u8),
    Bar,
    Off,
}

/// One checker movement on a [`BruteBoard`], with the die that plays it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct BruteMove {
    pub from: BruteLoc,
    pub to: BruteLoc,
    pub die: u8,
}

/// Boundary conversion: fast-path position -> brute board. The only place
/// the two representations meet.
impl BruteBoard {
    #[must_use]
    pub fn from_position(pos: &Position) -> BruteBoard {
        BruteBoard {
            points: pos.points,
            bar: pos.bar,
            off: pos.off,
            cube: pos.cube,
            to_move: pos.to_move,
        }
    }

    /// Boundary conversion back, for comparison against the fast generator's
    /// final positions. `BruteBoard` is `Copy`, so `self` by value.
    #[must_use]
    pub fn to_position(self) -> Position {
        Position {
            points: self.points,
            bar: self.bar,
            off: self.off,
            cube: self.cube,
            to_move: self.to_move,
        }
    }
}

/// Own-checker count on `point` for the mover (white checkers count positive
/// for white; black checkers count positive for black). Zero if the point
/// holds only the opponent's checkers.
fn own_count(board: &BruteBoard, point: u8) -> i32 {
    let v = i32::from(board.points[point as usize - 1]);
    match board.to_move {
        Player::White => v.max(0),
        Player::Black => (-v).max(0),
    }
}

/// Opposing-checker count on `point` for the mover.
fn opp_count(board: &BruteBoard, point: u8) -> i32 {
    let v = i32::from(board.points[point as usize - 1]);
    match board.to_move {
        Player::White => (-v).max(0),
        Player::Black => v.max(0),
    }
}

/// §3.3: a destination is open when it holds at most one OPPOSING checker.
/// Own checkers never block; exactly one opposing is a hit (§3.1) — legal
/// and never mandatory.
fn destination_open(board: &BruteBoard, point: u8) -> bool {
    opp_count(board, point) <= 1
}

/// True when `p` is in `mover`'s home board: white 1..6, black 19..24.
fn in_home(mover: Player, p: u8) -> bool {
    match mover {
        Player::White => (1..=6).contains(&p),
        Player::Black => (19..=24).contains(&p),
    }
}

/// §6 precondition: the bar is empty AND every checker not yet borne off is
/// in the mover's home board. Applied to ACTIVE checkers, not a literal 15.
fn all_active_home(board: &BruteBoard) -> bool {
    if board.bar[board.to_move.index()] > 0 {
        return false;
    }
    (1..=24u8).all(|p| own_count(board, p) == 0 || in_home(board.to_move, p))
}

/// §6: the die that bears a checker off point `p`. White needs `p`; black
/// needs `25 - p`.
fn need(p: u8, mover: Player) -> u8 {
    match mover {
        Player::White => p,
        Player::Black => 25 - p,
    }
}

/// Every legal single move for the mover with `die` (rules.md §3, §4, §6),
/// re-derived here in the brute enumerator's own terms.
#[must_use]
pub fn brute_legal_moves(board: &BruteBoard, die: u8) -> Vec<BruteMove> {
    let mut moves = Vec::new();
    let mover = board.to_move;

    // §4 bar priority: while the mover has a bar checker, the ONLY legal
    // moves are entries into the opponent's home board. White enters at
    // 25 - die (points 19..24); black enters at die (points 1..6). A blocked
    // entry yields nothing.
    if board.bar[mover.index()] > 0 {
        let entry = match mover {
            Player::White => 25 - die,
            Player::Black => die,
        };
        if destination_open(board, entry) {
            moves.push(BruteMove {
                from: BruteLoc::Bar,
                to: BruteLoc::Point(entry),
                die,
            });
        }
        return moves;
    }

    // Internal moves (§3.2, §3.3): target = source + direction * die, on a
    // point 1..=24 with an open destination. White direction -1 (24 -> 1),
    // black +1 (1 -> 24).
    let dir = match mover {
        Player::White => -1i16,
        Player::Black => 1,
    };
    for p in 1..=24u8 {
        if own_count(board, p) == 0 {
            continue;
        }
        let target = i16::from(p) + dir * i16::from(die);
        if (1..=24).contains(&target) && destination_open(board, target as u8) {
            moves.push(BruteMove {
                from: BruteLoc::Point(p),
                to: BruteLoc::Point(target as u8),
                die,
            });
        }
    }

    // Bear-off (§6): bar is empty here (entries took precedence). Exact match
    // first (§6.1.1: the occupied home point whose need equals the die);
    // failing that, an oversized bear (§6.1.2) ONLY from the farthest
    // occupied home point, and only when the die exceeds every occupied need.
    if all_active_home(board) {
        let mut exact: Option<u8> = None;
        let mut farthest: Option<u8> = None;
        for p in 1..=24u8 {
            if own_count(board, p) == 0 || !in_home(mover, p) {
                continue;
            }
            if need(p, mover) == die {
                exact = Some(p);
            }
            if farthest.is_none_or(|f| need(p, mover) > need(f, mover)) {
                farthest = Some(p);
            }
        }
        if let Some(p) = exact {
            moves.push(BruteMove {
                from: BruteLoc::Point(p),
                to: BruteLoc::Off,
                die,
            });
        } else if let Some(f) = farthest {
            if die > need(f, mover) {
                moves.push(BruteMove {
                    from: BruteLoc::Point(f),
                    to: BruteLoc::Off,
                    die,
                });
            }
        }
    }

    moves
}

/// Apply one move to the brute board: the source loses one mover checker, the
/// destination gains it; landing on exactly one opposing checker (a blot)
/// sends that checker to its bar (§3.1); `Off` increments the mover's off
/// pile. Own checkers at the destination simply merge.
#[must_use]
pub fn brute_apply(board: &BruteBoard, m: &BruteMove) -> BruteBoard {
    let mut next = *board;
    let mover = board.to_move;
    let opp = mover.opponent();
    // +1 for white-owned checkers, -1 for black-owned.
    let sign: i8 = if mover == Player::White { 1 } else { -1 };

    match m.from {
        BruteLoc::Point(p) => next.points[p as usize - 1] -= sign,
        BruteLoc::Bar => next.bar[mover.index()] -= 1,
        BruteLoc::Off => panic!("brute_apply: a checker cannot move from the off pile"),
    }
    match m.to {
        BruteLoc::Point(q) => {
            let at = next.points[q as usize - 1];
            if at == -sign {
                // Blot hit: the single opposing checker goes to its bar.
                next.bar[opp.index()] += 1;
                next.points[q as usize - 1] = sign;
            } else {
                next.points[q as usize - 1] += sign;
            }
        }
        BruteLoc::Off => next.off[mover.index()] += 1,
        BruteLoc::Bar => panic!("brute_apply: a checker cannot move to the bar"),
    }
    next
}

/// Apply a whole brute sequence, in order.
#[must_use]
pub fn brute_apply_seq(board: &BruteBoard, seq: &[BruteMove]) -> BruteBoard {
    let mut b = *board;
    for m in seq {
        b = brute_apply(&b, m);
    }
    b
}

/// Result of the brute enumeration for one (position, dice):
/// - `no_move`: nothing at all is legal (§5.3 — the turn would pass).
/// - `finals`: every distinct final position reachable by a MAXIMAL play.
/// - `dice_used`: how many dice each maximal play uses (uniform: maximality
///   keeps only max-length sequences, so all share one count). 0 when
///   `no_move`.
#[derive(Debug)]
pub struct BruteOutcome {
    pub no_move: bool,
    pub finals: HashSet<Position>,
    pub dice_used: usize,
}

/// Enumerate by brute recursion over dice application order — for doubles,
/// every ordering of up to FOUR applications — collecting every reachable
/// sequence, then apply the §5 maximality filter HERE, independently of the
/// fast generator: keep only max-length sequences, then apply the §5.2
/// higher-die tie-break (only when no sequence uses both dice and both dice
/// are individually playable from the start).
#[must_use]
pub fn brute_maximal_plays(board: &BruteBoard, dice: [u8; 2]) -> BruteOutcome {
    // Doubles carry four applications of the same value (rules.md §5).
    let values: Vec<u8> = if dice[0] == dice[1] {
        vec![dice[0]; 4]
    } else {
        vec![dice[0], dice[1]]
    };

    let mut sequences: Vec<Vec<BruteMove>> = Vec::new();
    recurse(board, &values, &mut Vec::new(), &mut sequences);

    let max_len = sequences.iter().map(|s| s.len()).max().unwrap_or(0);
    if max_len == 0 {
        // §5.3: nothing legal anywhere.
        return BruteOutcome {
            no_move: true,
            finals: HashSet::new(),
            dice_used: 0,
        };
    }

    let mut maximal: Vec<Vec<BruteMove>> = sequences
        .into_iter()
        .filter(|s| s.len() == max_len)
        .collect();

    // §5.2 (independent derivation): non-doubles only. If no maximal play
    // uses both dice (max_len == 1) and EACH die is individually playable
    // from the starting position, the player must play the HIGHER die.
    if max_len == 1 {
        let mut distinct: Vec<u8> = Vec::new();
        for &v in &values {
            if !distinct.contains(&v) {
                distinct.push(v);
            }
        }
        distinct.sort_unstable();
        if distinct.len() >= 2
            && distinct
                .iter()
                .all(|&v| !brute_legal_moves(board, v).is_empty())
        {
            let higher = *distinct.last().unwrap();
            maximal.retain(|seq| seq.iter().all(|m| m.die == higher));
        }
    }

    let mut finals: HashSet<Position> = HashSet::new();
    for seq in &maximal {
        finals.insert(brute_apply_seq(board, seq).to_position());
    }
    BruteOutcome {
        no_move: false,
        finals,
        dice_used: max_len,
    }
}

/// Recursive enumeration of every legal move sequence over the multiset
/// `values`. At each step, distinct values in first-appearance order are
/// tried; one copy of the value is consumed per branch.
fn recurse(
    board: &BruteBoard,
    values: &[u8],
    cur: &mut Vec<BruteMove>,
    out: &mut Vec<Vec<BruteMove>>,
) {
    out.push(cur.clone());
    if values.is_empty() {
        return;
    }
    let mut seen: Vec<u8> = Vec::new();
    for &v in values {
        if !seen.contains(&v) {
            seen.push(v);
        }
    }
    for v in seen {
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
        for m in brute_legal_moves(board, v) {
            let next = brute_apply(board, &m);
            cur.push(m);
            recurse(&next, &rest, cur, out);
            cur.pop();
        }
    }
}

/// Pick a value in `0..n` from the RNG.
fn pick(rng: &mut Xoshiro256ss, n: usize) -> usize {
    (rng.next_u64() % n as u64) as usize
}

/// One stratum of generated positions (engine-architecture §5). Uniform-only
/// fuzzing almost never exercises the interesting rules, so generation is
/// stratified.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Stratum {
    /// Random checker counts per point, bar, off — validated via the 15-total.
    Uniform,
    /// Most checkers home/off; stresses farthest-only and active-checker
    /// bear-off.
    BearOffHeavy,
    /// A bar checker with every entry point blocked by 2+ opponents: the
    /// no-legal-move path.
    BarBlockedEntry,
    /// Mover checkers clustered low in the home board; with doubles, fewer
    /// than four applications are usually playable.
    DoublesPartial,
    /// Blot-heavy contact positions and clean stacked race positions.
    ContactRace,
}

/// Scatter `count` checkers of `sign` (+1 white, -1 black) onto random points
/// in `range` (inclusive). Stack sizes are unbounded (up to `count`). Points
/// already holding the OPPOSING color are skipped: the signed encoding cannot
/// represent both colors on one point, and `validate()` would (correctly)
/// reject such a position.
fn scatter(rng: &mut Xoshiro256ss, count: i32, range: (u8, u8), sign: i8, points: &mut [i8; 24]) {
    let mut remaining = count;
    let span = (range.1 - range.0 + 1) as usize;
    while remaining > 0 {
        let p = range.0 + pick(rng, span) as u8;
        let cur = points[p as usize - 1];
        if cur != 0 && (cur > 0) != (sign > 0) {
            continue; // opposite color occupies the point
        }
        points[p as usize - 1] += sign;
        remaining -= 1;
    }
}

/// Scatter `count` checkers of `sign` onto random points in `range`, with at
/// most `cap` checkers per point (points visited in random order). Points
/// holding the opposing color are skipped (same reason as `scatter`).
fn scatter_capped(
    rng: &mut Xoshiro256ss,
    count: i32,
    range: (u8, u8),
    cap: i8,
    sign: i8,
    points: &mut [i8; 24],
) {
    let mut order: Vec<u8> = (range.0..=range.1).collect();
    // Fisher-Yates with the project RNG.
    for i in (1..order.len()).rev() {
        order.swap(i, pick(rng, i + 1));
    }
    let mut remaining = count;
    for &p in &order {
        if remaining == 0 {
            break;
        }
        let cur = points[p as usize - 1];
        if cur != 0 && (cur > 0) != (sign > 0) {
            continue; // opposite color occupies the point
        }
        let room = i32::from(cap) - i32::from(cur.abs());
        if room <= 0 {
            continue;
        }
        let add = room.min(remaining);
        points[p as usize - 1] += sign * add as i8;
        remaining -= add;
    }
    debug_assert_eq!(remaining, 0, "scatter_capped ran out of points");
}

/// Generate one position for `stratum`. Totals always respect the 15-per-side
/// invariant; the test validates every generated position regardless.
#[must_use]
pub fn gen_position(stratum: Stratum, rng: &mut Xoshiro256ss) -> Position {
    let mut points = [0i8; 24];
    let (bar, off, to_move) = match stratum {
        Stratum::Uniform => {
            let off_w = pick(rng, 3) as i8;
            let bar_w = pick(rng, 2) as i8;
            scatter(
                rng,
                15 - i32::from(off_w) - i32::from(bar_w),
                (1, 24),
                1,
                &mut points,
            );
            let off_b = pick(rng, 3) as i8;
            let bar_b = pick(rng, 2) as i8;
            scatter(
                rng,
                15 - i32::from(off_b) - i32::from(bar_b),
                (1, 24),
                -1,
                &mut points,
            );
            ([bar_w, bar_b], [off_w, off_b], random_player(rng))
        }
        Stratum::BearOffHeavy => {
            let mover = random_player(rng);
            let off = 6 + pick(rng, 7) as i8; // 6..12 borne off
            let active = 15 - i32::from(off); // 3..9 still active
            let (mover_range, opp_range, sign) = match mover {
                Player::White => ((1, 6), (19, 24), 1i8),
                Player::Black => ((19, 24), (1, 6), -1),
            };
            scatter(rng, active, mover_range, sign, &mut points);
            scatter(rng, 15, opp_range, -sign, &mut points);
            let mut bar = [0i8; 2];
            let mut off_arr = [0i8; 2];
            bar[mover.index()] = 0;
            off_arr[mover.index()] = off;
            (bar, off_arr, mover)
        }
        Stratum::BarBlockedEntry => {
            let mover = random_player(rng);
            let bar_count = 1 + pick(rng, 2) as i8; // 1..2 on the bar
            let sign: i8 = if mover == Player::White { 1 } else { -1 };
            // Mover's active checkers stay OUTSIDE the entry range, so the
            // opponent's blocking stacks are never diluted by own checkers.
            let active_range = match mover {
                Player::White => (1, 18),
                Player::Black => (7, 24),
            };
            scatter(
                rng,
                15 - i32::from(bar_count),
                active_range,
                sign,
                &mut points,
            );
            // Opponent blocks EVERY entry point with 2 checkers (12 total),
            // then 3 more scattered anywhere: white entry 19..24, black 1..6.
            let entry_range = match mover {
                Player::White => (19, 24),
                Player::Black => (1, 6),
            };
            for p in entry_range.0..=entry_range.1 {
                points[p as usize - 1] += -sign * 2;
            }
            scatter(rng, 3, (1, 24), -sign, &mut points);
            let mut bar_arr = [0i8; 2];
            bar_arr[mover.index()] = bar_count;
            (bar_arr, [0, 0], mover)
        }
        Stratum::DoublesPartial => {
            // White 10..13 borne off, the rest clustered on low home points
            // 1..4; black full on 19..24; white to move. With doubles the
            // bear-off/internal choices usually run out before four uses.
            let off = 10 + pick(rng, 4) as i8;
            scatter(rng, 15 - i32::from(off), (1, 4), 1, &mut points);
            scatter(rng, 15, (19, 24), -1, &mut points);
            ([0, 0], [off, 0], Player::White)
        }
        Stratum::ContactRace => {
            if pick(rng, 2) == 0 {
                // Contact: blots everywhere — stacks capped at 2.
                scatter_capped(rng, 15, (1, 24), 2, 1, &mut points);
                scatter_capped(rng, 15, (1, 24), 2, -1, &mut points);
                ([0, 0], [0, 0], random_player(rng))
            } else {
                // Race: two big stacks per side, split across the board, so
                // landing zones are mostly empty.
                let mover = random_player(rng);
                let (mover_range, opp_range) = match mover {
                    Player::White => ((1, 12), (13, 24)),
                    Player::Black => ((13, 24), (1, 12)),
                };
                let sign: i8 = if mover == Player::White { 1 } else { -1 };
                let p1 = mover_range.0 + pick(rng, 12) as u8;
                let p2 = p1 % 12 + mover_range.0;
                points[p1 as usize - 1] += sign * 7;
                points[p2 as usize - 1] += sign * 8;
                let q1 = opp_range.0 + pick(rng, 12) as u8;
                let q2 = q1 % 12 + opp_range.0;
                points[q1 as usize - 1] += -sign * 7;
                points[q2 as usize - 1] += -sign * 8;
                ([0, 0], [0, 0], mover)
            }
        }
    };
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

fn random_player(rng: &mut Xoshiro256ss) -> Player {
    if pick(rng, 2) == 0 {
        Player::White
    } else {
        Player::Black
    }
}

/// A random roll: two independent dice (doubles arise naturally).
#[must_use]
pub fn random_dice(rng: &mut Xoshiro256ss) -> [u8; 2] {
    [
        1 + (rng.next_u64() % 6) as u8,
        1 + (rng.next_u64() % 6) as u8,
    ]
}

/// Mirror a position (engine-architecture §5): swap colors (negate point
/// counts), map every point `p <-> 25 - p`, flip `to_move`, swap bars/off,
/// swap the cube owner. The cube VALUE is unchanged.
#[must_use]
pub fn mirror_position(pos: &Position) -> Position {
    let mut points = [0i8; 24];
    for i in 0..24 {
        // Point i+1 mirrors to point 25 - (i + 1) = 24 - i, i.e. index
        // 23 - i.
        points[23 - i] = -pos.points[i];
    }
    Position {
        points,
        bar: [pos.bar[1], pos.bar[0]],
        off: [pos.off[1], pos.off[0]],
        cube: Cube {
            value: pos.cube.value,
            owner: pos.cube.owner.map(Player::opponent),
        },
        to_move: pos.to_move.opponent(),
    }
}

/// Mirror one location: `Point(p) -> Point(25 - p)`; `Bar` and `Off` are
/// unchanged (the bar and off piles are color-indexed, not board positions).
#[must_use]
pub fn mirror_loc(loc: &Location) -> Location {
    match loc {
        Location::Point(p) => Location::Point(25 - p),
        other => *other,
    }
}

/// Mirror a whole play: every move's locations mirrored, dice unchanged (a
/// die moves a white checker `d` points down and a black checker `d` points
/// up; the mirror swaps the roles, so the same values play).
#[must_use]
pub fn mirror_play(play: &Play) -> Play {
    Play {
        moves: play
            .moves
            .iter()
            .map(|m| bg_core::Move {
                from: mirror_loc(&m.from),
                to: mirror_loc(&m.to),
                die: m.die,
            })
            .collect(),
    }
}

/// THE cross-check (engine-architecture §5): compare the fast generator's
/// output against the brute enumerator on one (position, dice):
/// - set equality of final positions,
/// - equal dice-used counts for each final position,
/// - the §5.3 no-move marker agrees with the brute `no_move` verdict.
///
/// The fast side uses the public API (`legal_plays`, `apply_play` — applying
/// a fast play also verifies every move is legal, since `apply_move` panics
/// otherwise); the brute side never sees those calls.
pub fn cross_check(pos: &Position, dice: [u8; 2], context: &str) {
    let fast = bg_core::legal_plays(pos, dice);
    let marker = fast.len() == 1 && fast[0].moves.is_empty();
    let brute = brute_maximal_plays(&BruteBoard::from_position(pos), dice);

    if marker {
        assert!(
            brute.no_move,
            "{context}: fast generator says no-move, brute found {} finals",
            brute.finals.len()
        );
        return;
    }
    assert!(
        !brute.no_move,
        "{context}: brute says no-move, fast returned {} plays",
        fast.len()
    );

    // §2.4 dedup invariant: one canonical play per distinct final position.
    let fast_finals: HashSet<Position> = fast.iter().map(|p| bg_core::apply_play(pos, p)).collect();
    assert_eq!(
        fast_finals.len(),
        fast.len(),
        "{context}: §2.4 dedup violated ({} plays, {} finals)",
        fast.len(),
        fast_finals.len()
    );
    assert_eq!(
        fast_finals, brute.finals,
        "{context}: final-position sets differ for dice {dice:?}"
    );
    for play in &fast {
        assert_eq!(
            play.moves.len(),
            brute.dice_used,
            "{context}: dice-used count differs for dice {dice:?}"
        );
    }
}

/// Minimal corpus reader: id, position, and dice only — enough for targeted
/// examples in the same harness (engine-architecture §5: "keep the corpus
/// cases as targeted examples in the same harness"). Expectation blocks are
/// NOT reinterpreted here; cases without dice are skipped by callers.
pub struct CorpusCase {
    pub id: String,
    pub pos: Position,
    pub dice: Option<[u8; 2]>,
}

/// Load every case in `tests/corpus/*.json` that carries a `dice` array.
/// Panics with the file name on any malformed input.
#[must_use]
pub fn load_corpus_cases_with_dice() -> Vec<CorpusCase> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/corpus");
    let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("read corpus dir: {e}"))
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("json"))
        .collect();
    files.sort();

    let mut out = Vec::new();
    for path in files {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let text =
            std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{name}: read failed: {e}"));
        let value: serde_json::Value =
            serde_json::from_str(&text).unwrap_or_else(|e| panic!("{name}: invalid JSON: {e}"));

        let dice = match value.get("dice") {
            None | Some(serde_json::Value::Null) => None,
            Some(serde_json::Value::Array(arr)) if arr.len() == 2 => Some([
                arr[0].as_u64().unwrap_or_else(|| panic!("{name}: dice[0]")) as u8,
                arr[1].as_u64().unwrap_or_else(|| panic!("{name}: dice[1]")) as u8,
            ]),
            Some(_) => panic!("{name}: 'dice' is not null or a 2-element array"),
        };
        if dice.is_none() {
            continue;
        }

        let pos = parse_corpus_position(&value, &name);
        out.push(CorpusCase {
            id: value
                .get("id")
                .and_then(|x| x.as_str())
                .unwrap_or("?")
                .to_string(),
            pos,
            dice,
        });
    }
    out
}

fn parse_corpus_position(value: &serde_json::Value, name: &str) -> Position {
    let v = value
        .get("position")
        .unwrap_or_else(|| panic!("{name}: 'position' missing"));
    let points_arr = v
        .get("points")
        .and_then(|x| x.as_array())
        .unwrap_or_else(|| panic!("{name}: 'points' missing"));
    assert_eq!(
        points_arr.len(),
        24,
        "{name}: 'points' must have 24 entries"
    );
    let mut points = [0i8; 24];
    for (i, entry) in points_arr.iter().enumerate() {
        let n = entry
            .as_i64()
            .unwrap_or_else(|| panic!("{name}: points[{i}] not an integer"));
        points[i] = i8::try_from(n).unwrap_or_else(|_| panic!("{name}: points[{i}] out of i8"));
    }
    let owner = match v.get("cube_owner") {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(s)) if s == "white" => Some(Player::White),
        Some(serde_json::Value::String(s)) if s == "black" => Some(Player::Black),
        Some(_) => panic!("{name}: 'cube_owner' is not null/white/black"),
    };
    let to_move = match v.get("to_move").and_then(|x| x.as_str()) {
        Some("white") => Player::White,
        Some("black") => Player::Black,
        _ => panic!("{name}: 'to_move' is not white/black"),
    };
    let num = |key: &str| -> i8 {
        let n = v
            .get(key)
            .and_then(|x| x.as_i64())
            .unwrap_or_else(|| panic!("{name}: '{key}' missing"));
        i8::try_from(n).unwrap_or_else(|_| panic!("{name}: '{key}' out of i8 range"))
    };
    let cube_value = v
        .get("cube")
        .and_then(|x| x.as_u64())
        .unwrap_or_else(|| panic!("{name}: 'cube' missing")) as u16;
    Position {
        points,
        bar: [num("bar_white"), num("bar_black")],
        off: [num("off_white"), num("off_black")],
        cube: Cube {
            value: cube_value,
            owner,
        },
        to_move,
    }
}
