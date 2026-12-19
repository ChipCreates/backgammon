//! Phase 5 fuzz cross-checks (engine-architecture §5, §9 item 3):
//!
//! 1. Stratified brute-force cross-check — the fast generator's output is
//!    compared against the independent brute enumerator (tests/common/) on
//!    generated positions from every §5 stratum: set equality of final
//!    positions, equal dice-used counts, and the §5.3 no-move marker.
//! 2. Corpus cases as targeted examples in the same harness.
//! 3. Mirror-symmetry property tests (final positions and offered moves):
//!    swap colors, map p <-> 25-p, flip to_move — legal plays must mirror.
//!
//! Determinism: fixed literal seeds; failures are reproducible.

mod common;

use std::collections::HashSet;

use bg_core::rng::Xoshiro256ss;
use bg_core::{apply_play, legal_next_moves, legal_plays, DiceRemaining, Move, Position};
use common::{
    cross_check, gen_position, load_corpus_cases_with_dice, mirror_loc, mirror_play,
    mirror_position, random_dice, BruteBoard, Stratum,
};

/// Fixed literal seeds (engine-architecture §5: failures reproducible).
const FUZZ_SEED: u64 = 0x2026_1219_0005;
const MIRROR_SEED: u64 = 0x4D4952524F52;

/// Positions per stratum. Generous for CI, but bounded: the brute
/// enumeration of doubles (four applications) is the cost driver.
const POSITIONS_PER_STRATUM: usize = 20;

#[test]
fn brute_cross_check_stratified() {
    let mut rng = Xoshiro256ss::new(FUZZ_SEED);
    let strata = [
        Stratum::Uniform,
        Stratum::BearOffHeavy,
        Stratum::BarBlockedEntry,
        Stratum::DoublesPartial,
        Stratum::ContactRace,
    ];
    let mut checked = 0;
    let mut no_move_positions = 0;
    for stratum in strata {
        for i in 0..POSITIONS_PER_STRATUM {
            let pos = gen_position(stratum, &mut rng);
            // Invariant property (§9 item 4): conservation, non-negative
            // bar/off, cube value set.
            assert!(
                pos.validate().is_ok(),
                "{stratum:?} #{i}: generated position invalid: {:?}",
                pos.validate()
            );
            let dice = random_dice(&mut rng);
            cross_check(&pos, dice, &format!("{stratum:?} #{i}, dice {dice:?}"));
            checked += 1;
            if stratum == Stratum::BarBlockedEntry {
                // Every position in this stratum has a bar checker with all
                // entry points blocked by 2+ opponents: NO die yields any
                // legal move (§4 + §5.3), for any roll.
                let fast = legal_plays(&pos, dice);
                assert!(
                    fast.len() == 1 && fast[0].moves.is_empty(),
                    "{stratum:?} #{i}: expected the no-move marker for {dice:?}"
                );
                no_move_positions += 1;
            }
        }
    }
    println!("phase 5: {checked} stratified cross-checks, {no_move_positions} no-move positions");
    // Pinned so silent drift is caught; review, do not just update.
    assert_eq!(checked, strata.len() * POSITIONS_PER_STRATUM);
    assert_eq!(no_move_positions, POSITIONS_PER_STRATUM);
}

#[test]
fn brute_cross_check_corpus_cases() {
    // Corpus cases with dice, as targeted examples in the same harness (§5).
    let cases = load_corpus_cases_with_dice();
    for case in &cases {
        cross_check(&case.pos, case.dice.expect("loaded with dice"), &case.id);
    }
    println!("phase 5: {} corpus cases cross-checked", cases.len());
    // Pinned: 27 of the 37 corpus cases carry a dice array; the other 10 are
    // cube/score cases with dice: null. Review, do not just update.
    assert_eq!(cases.len(), 27);
}

#[test]
fn mirror_symmetry_final_positions() {
    let mut rng = Xoshiro256ss::new(MIRROR_SEED);
    let strata = [
        Stratum::Uniform,
        Stratum::BearOffHeavy,
        Stratum::BarBlockedEntry,
        Stratum::DoublesPartial,
        Stratum::ContactRace,
    ];
    let mut checked = 0;
    for stratum in strata {
        for _ in 0..POSITIONS_PER_STRATUM {
            let pos = gen_position(stratum, &mut rng);
            let dice = random_dice(&mut rng);
            let mirrored = mirror_position(&pos);

            let plays = legal_plays(&pos, dice);
            let mirrored_plays = legal_plays(&mirrored, dice);

            let marker = plays.len() == 1 && plays[0].moves.is_empty();
            let mirrored_marker = mirrored_plays.len() == 1 && mirrored_plays[0].moves.is_empty();
            assert_eq!(
                marker, mirrored_marker,
                "{stratum:?} dice {dice:?}: no-move marker is not mirror-symmetric"
            );
            if marker {
                checked += 1;
                continue;
            }

            // Final-position sets must mirror exactly, and the dice-used
            // counts must agree (maximality is mirror-symmetric).
            let finals: HashSet<Position> = plays.iter().map(|p| apply_play(&pos, p)).collect();
            let mirrored_finals: HashSet<Position> = mirrored_plays
                .iter()
                .map(|p| apply_play(&mirrored, p))
                .collect();
            let mirrored_of_original: HashSet<Position> =
                finals.iter().map(mirror_position).collect();
            assert_eq!(
                mirrored_of_original, mirrored_finals,
                "{stratum:?} dice {dice:?}: final positions do not mirror"
            );
            let lens: HashSet<usize> = plays.iter().map(|p| p.moves.len()).collect();
            let mirrored_lens: HashSet<usize> =
                mirrored_plays.iter().map(|p| p.moves.len()).collect();
            assert_eq!(
                lens, mirrored_lens,
                "{stratum:?} dice {dice:?}: dice-used counts do not mirror"
            );
            // Whole-play mirror check: mirroring each play and applying it
            // to the mirrored position must be legal (apply_play panics on
            // an illegal move) and must land on the mirrored final position.
            for play in &plays {
                let landed = apply_play(&mirrored, &mirror_play(play));
                assert_eq!(
                    landed,
                    mirror_position(&apply_play(&pos, play)),
                    "{stratum:?} dice {dice:?}: mirrored play does not land on the mirrored final"
                );
            }
            checked += 1;
        }
    }
    println!("phase 5: {checked} mirror-symmetry final-position checks");
    assert_eq!(checked, strata.len() * POSITIONS_PER_STRATUM);
}

#[test]
fn mirror_symmetry_offered_moves() {
    // Move-level mirror check, independent of dedup ordering: the set of
    // moves offered by legal_next_moves must mirror EXACTLY (a die value is
    // unchanged by the mirror; Bar and Off stay put; Point(p) -> Point(25-p)).
    let mut rng = Xoshiro256ss::new(MIRROR_SEED);
    let mut checked = 0;
    for stratum in [
        Stratum::Uniform,
        Stratum::BearOffHeavy,
        Stratum::DoublesPartial,
        Stratum::ContactRace,
    ] {
        for _ in 0..POSITIONS_PER_STRATUM {
            let pos = gen_position(stratum, &mut rng);
            let dice = random_dice(&mut rng);
            let mirrored = mirror_position(&pos);
            let remaining = DiceRemaining::from_roll(dice);

            let offered: HashSet<Move> = legal_next_moves(&pos, &remaining)
                .into_iter()
                .map(|m| Move {
                    from: mirror_loc(&m.from),
                    to: mirror_loc(&m.to),
                    die: m.die,
                })
                .collect();
            let offered_mirrored: HashSet<Move> = legal_next_moves(&mirrored, &remaining)
                .into_iter()
                .collect();
            assert_eq!(
                offered, offered_mirrored,
                "{stratum:?} dice {dice:?}: offered moves do not mirror"
            );
            checked += 1;
        }
    }
    println!("phase 5: {checked} mirror-symmetry offered-move checks");
    assert_eq!(checked, 4 * POSITIONS_PER_STRATUM);
}

#[test]
fn doubles_partial_play_targeted() {
    // DERIVATION (hand-checked; the cross-check caught two wrong drafts —
    // see the comment at the bottom):
    // white {10:1, 4:1, 5:2, 6:2} + 9 off; black {1:2, 2:2, 3:2, 19:9};
    // doubles 3.
    // - Die 3 from the start: internal 10->7 (destination empty, open);
    //   4->1, 5->2, 6->3 are each blocked by 2 black checkers (§3.3); no
    //   bear-off (the checker on 10 is outside the home board, §6). The ONLY
    //   move is 10->7.
    // - After 10->7: internal 7->4 (white-owned destination, open); the rest
    //   still blocked; no bear-off (7 is outside the home board). The ONLY
    //   move is 7->4.
    // - After 7->4: white {4:2, 5:2, 6:2}: internals 4->1, 5->2, 6->3 all
    //   blocked by 2 black checkers; bear-off: no exact 3, and the farthest
    //   need is 6 > die 3, so no oversized bear (§6.1.2). Nothing legal.
    // Maximal play: TWO of the four applications — a genuine partial play.
    //
    // (Draft one, white {1:13, 5:2}, allows FOUR: after the internal move and
    // the oversized bear from 2, point 1 still holds need 1 < 3, so every
    // remaining die bears again. Draft two, {1:14, 4:1}, allows FOUR for the
    // same reason. The fast generator was right both times; the hand
    // derivations were wrong — exactly what the cross-check is for. The
    // corpus cases `doubles-partial-play` and `bar-entry-doubles-partial`
    // are the pinned targeted examples; this test pins the count against the
    // brute enumerator as well.)
    let pos = Position {
        points: {
            let mut p = [0i8; 24];
            p[9] = 1; // white 1 on point 10
            p[3] = 1; // white 1 on point 4
            p[4] = 2; // white 2 on point 5
            p[5] = 2; // white 2 on point 6
            p[0] = -2; // black 2 on point 1
            p[1] = -2; // black 2 on point 2
            p[2] = -2; // black 2 on point 3
            p[18] = -9; // black 9 on point 19
            p
        },
        bar: [0, 0],
        off: [9, 0],
        cube: bg_core::Cube {
            value: 1,
            owner: None,
        },
        to_move: bg_core::Player::White,
    };
    assert!(pos.validate().is_ok());
    // The fast generator and the brute enumerator MUST agree on the maximal
    // play — that is the phase-5 contract — and the hand-derived count is 2.
    cross_check(&pos, [3, 3], "doubles-partial-targeted");
    let plays = legal_plays(&pos, [3, 3]);
    assert_eq!(
        plays.iter().map(|p| p.moves.len()).max(),
        Some(2),
        "doubles 3 should yield a two-application maximal play"
    );
    let brute = common::brute_maximal_plays(&BruteBoard::from_position(&pos), [3, 3]);
    assert_eq!(
        brute.dice_used, 2,
        "brute enumerator agrees on the dice count"
    );
}
