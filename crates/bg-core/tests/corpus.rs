//! Corpus loader and corpus-driven tests (phases 1-3).
//!
//! Loads every case in `tests/corpus/*.json` into loader-local structs
//! (parsed via `serde_json::Value`; `serde_json` is a DEV-dependency only —
//! ADR 0011 "zero runtime dependencies"), converts the `position` block to
//! [`bg_core::Position`] at the boundary, and runs [`Position::validate`].
//!
//! Phase 2 verifies every `expect` block of kind `assertions`: `move` /
//! `bear_off` legality against [`bg_core::legal_moves`], and `hit` against
//! the destination's opposing-checker count.
//!
//! Phase 3 additionally verifies, for every case that carries `dice`:
//! [`bg_core::legal_plays`] structure (apply-validity of every play),
//! `require` assertions (`both_dice`, `higher_die`), `no_moves` cases (the
//! empty-play marker, §5.3), sequence-derived move assertions (the move must
//! appear in some legal play), and [`bg_core::legal_next_moves`] coverage
//! (§4.3 + §9 item 8).
//!
//! Expectation kinds phase 3 does not consume (`cube`, `cube_decline`,
//! `score`, `opening`) are IGNORED by the loader, not reinterpreted; cube
//! legality, scoring, and the opening roll land in later phases.

use std::fs;
use std::path::PathBuf;

use bg_core::{
    apply_play, legal_moves, legal_next_moves, legal_plays, Cube, DiceRemaining, Location, Move,
    Play, Player, Position,
};

/// Loader-local mirror of a corpus `position` block. Deliberately NOT a
/// bg-core type: conversion to [`Position`] happens only at the boundary.
struct RawPosition {
    points: [i8; 24],
    bar_white: i64,
    bar_black: i64,
    off_white: i64,
    off_black: i64,
    cube: i64,
    cube_owner: Option<String>,
    to_move: String,
}

/// Loader-local mirror of a corpus location in an assertion: an integer
/// point 1..=24 or the string "bar". ("off" never appears as a location in
/// the corpus: bear-offs carry their own assertion shape.)
#[derive(Debug)]
enum RawLoc {
    Point(u8),
    Bar,
}

/// Loader-local mirror of one entry in an `expect` block of kind
/// `assertions`. `require` entries carry an optional `die` (pinned by
/// `higher_die`).
#[derive(Debug)]
enum RawAssertion {
    Move {
        from: RawLoc,
        to: RawLoc,
        die: u8,
        legal: bool,
    },
    Hit {
        from: RawLoc,
        to: RawLoc,
        die: u8,
        hits: bool,
    },
    BearOff {
        from: RawLoc,
        die: u8,
        legal: bool,
    },
    Require {
        kind: String,
        die: Option<u8>,
    },
}

/// Loader-local mirror of a corpus case.
struct RawCase {
    id: String,
    /// Parsed but unused in phases 1-3; later phases filter by rule section.
    #[allow(dead_code)]
    rule: String,
    position: RawPosition,
    /// The rolled dice. Present for assertion / no_moves / cube-after-roll /
    /// opening cases; absent for cube and score cases.
    dice: Option<[u8; 2]>,
    /// `Some` only when `expect.kind == "assertions"`.
    expect: Option<Vec<RawAssertion>>,
    /// True when `expect.kind == "no_moves"` (§5.3).
    no_moves: bool,
}

fn corpus_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/corpus")
}

fn as_i64(v: &serde_json::Value, key: &str) -> Result<i64, String> {
    v.get(key)
        .and_then(|x| x.as_i64())
        .ok_or_else(|| format!("field '{key}' missing or not an integer"))
}

fn as_str(v: &serde_json::Value, key: &str) -> Result<String, String> {
    v.get(key)
        .and_then(|x| x.as_str())
        .map(str::to_string)
        .ok_or_else(|| format!("field '{key}' missing or not a string"))
}

fn parse_position(v: &serde_json::Value) -> Result<RawPosition, String> {
    let points = v
        .get("points")
        .and_then(|p| p.as_array())
        .ok_or_else(|| "'points' missing or not an array".to_string())?;
    if points.len() != 24 {
        return Err(format!(
            "'points' has {} entries, expected 24",
            points.len()
        ));
    }
    let mut points_arr = [0i8; 24];
    for (i, entry) in points.iter().enumerate() {
        let n = entry
            .as_i64()
            .ok_or_else(|| format!("points[{i}] is not an integer"))?;
        points_arr[i] =
            i8::try_from(n).map_err(|_| format!("points[{i}] = {n} out of i8 range"))?;
    }
    let cube_owner = match v.get("cube_owner") {
        None | Some(serde_json::Value::Null) => None,
        Some(other) => Some(
            other
                .as_str()
                .ok_or_else(|| "'cube_owner' is not null/white/black".to_string())?
                .to_string(),
        ),
    };
    Ok(RawPosition {
        points: points_arr,
        bar_white: as_i64(v, "bar_white")?,
        bar_black: as_i64(v, "bar_black")?,
        off_white: as_i64(v, "off_white")?,
        off_black: as_i64(v, "off_black")?,
        cube: as_i64(v, "cube")?,
        cube_owner,
        to_move: as_str(v, "to_move")?,
    })
}

impl RawPosition {
    /// Boundary conversion: loader struct -> bg-core type.
    fn to_position(&self) -> Result<Position, String> {
        let owner = match self.cube_owner.as_deref() {
            None => None,
            Some("white") => Some(Player::White),
            Some("black") => Some(Player::Black),
            Some(other) => {
                return Err(format!("cube_owner '{other}' is not white/black"));
            }
        };
        let to_move = match self.to_move.as_str() {
            "white" => Player::White,
            "black" => Player::Black,
            other => return Err(format!("to_move '{other}' is not white/black")),
        };
        let bar_white = i8::try_from(self.bar_white)
            .map_err(|_| format!("bar_white {} out of i8 range", self.bar_white))?;
        let bar_black = i8::try_from(self.bar_black)
            .map_err(|_| format!("bar_black {} out of i8 range", self.bar_black))?;
        let off_white = i8::try_from(self.off_white)
            .map_err(|_| format!("off_white {} out of i8 range", self.off_white))?;
        let off_black = i8::try_from(self.off_black)
            .map_err(|_| format!("off_black {} out of i8 range", self.off_black))?;
        let cube_value =
            u16::try_from(self.cube).map_err(|_| format!("cube {} out of u16 range", self.cube))?;
        Ok(Position {
            points: self.points,
            bar: [bar_white, bar_black],
            off: [off_white, off_black],
            cube: Cube {
                value: cube_value,
                owner,
            },
            to_move,
        })
    }
}

fn parse_loc(v: &serde_json::Value, what: &str) -> Result<RawLoc, String> {
    match v {
        serde_json::Value::Number(n) => {
            let p = u8::try_from(n.as_i64().unwrap_or(i64::MIN))
                .map_err(|_| format!("{what} is not a point in 1..=24"))?;
            if (1..=24).contains(&p) {
                Ok(RawLoc::Point(p))
            } else {
                Err(format!("{what} point {p} out of 1..=24"))
            }
        }
        serde_json::Value::String(s) if s == "bar" => Ok(RawLoc::Bar),
        other => Err(format!("{what} is not a point or 'bar': {other}")),
    }
}

fn parse_die(v: &serde_json::Value, what: &str) -> Result<u8, String> {
    let d = u8::try_from(v.as_i64().unwrap_or(i64::MIN))
        .map_err(|_| format!("{what} die is not an integer in 1..=6"))?;
    if (1..=6).contains(&d) {
        Ok(d)
    } else {
        Err(format!("{what} die {d} out of 1..=6"))
    }
}

fn parse_assertion(a: &serde_json::Value) -> Result<RawAssertion, String> {
    if let Some(k) = a.get("require").and_then(|x| x.as_str()) {
        let die = match a.get("die") {
            None | Some(serde_json::Value::Null) => None,
            Some(d) => Some(parse_die(d, "require.die")?),
        };
        return Ok(RawAssertion::Require {
            kind: k.to_string(),
            die,
        });
    }
    if let Some(m) = a.get("move") {
        let legal = a
            .get("legal")
            .and_then(|x| x.as_bool())
            .ok_or_else(|| "'move' assertion missing bool 'legal'".to_string())?;
        return Ok(RawAssertion::Move {
            from: parse_loc(m.get("from").ok_or("'move.from' missing")?, "move.from")?,
            to: parse_loc(m.get("to").ok_or("'move.to' missing")?, "move.to")?,
            die: parse_die(m.get("die").ok_or("'move.die' missing")?, "move")?,
            legal,
        });
    }
    if let Some(h) = a.get("hit") {
        let hits = a
            .get("hits")
            .and_then(|x| x.as_bool())
            .ok_or_else(|| "'hit' assertion missing bool 'hits'".to_string())?;
        return Ok(RawAssertion::Hit {
            from: parse_loc(h.get("from").ok_or("'hit.from' missing")?, "hit.from")?,
            to: parse_loc(h.get("to").ok_or("'hit.to' missing")?, "hit.to")?,
            die: parse_die(h.get("die").ok_or("'hit.die' missing")?, "hit")?,
            hits,
        });
    }
    if let Some(b) = a.get("bear_off") {
        let legal = a
            .get("legal")
            .and_then(|x| x.as_bool())
            .ok_or_else(|| "'bear_off' assertion missing bool 'legal'".to_string())?;
        return Ok(RawAssertion::BearOff {
            from: parse_loc(
                b.get("from").ok_or("'bear_off.from' missing")?,
                "bear_off.from",
            )?,
            die: parse_die(b.get("die").ok_or("'bear_off.die' missing")?, "bear_off")?,
            legal,
        });
    }
    Err("assertion has none of 'require', 'move', 'hit', 'bear_off'".to_string())
}

/// `expect` block: `(assertions, no_moves)`. `assertions` is `Some` only for
/// `kind == "assertions"`; `no_moves` is true for `kind == "no_moves"`.
/// Every other kind is ignored by this phase (not reinterpreted).
fn parse_expect(v: &serde_json::Value) -> Result<(Option<Vec<RawAssertion>>, bool), String> {
    let Some(expect) = v.get("expect") else {
        return Ok((None, false));
    };
    let kind = expect.get("kind").and_then(|x| x.as_str()).unwrap_or("");
    match kind {
        "assertions" => {
            let assertions = expect
                .get("assertions")
                .and_then(|x| x.as_array())
                .ok_or_else(|| "'expect.assertions' missing or not an array".to_string())?;
            let mut out = Vec::new();
            for a in assertions {
                out.push(parse_assertion(a)?);
            }
            Ok((Some(out), false))
        }
        "no_moves" => Ok((None, true)),
        _ => Ok((None, false)),
    }
}

fn parse_case(v: &serde_json::Value) -> Result<RawCase, String> {
    let position = v
        .get("position")
        .ok_or_else(|| "'position' missing".to_string())?;
    let dice = match v.get("dice") {
        None | Some(serde_json::Value::Null) => None,
        Some(d) => {
            let arr = d
                .as_array()
                .ok_or_else(|| "'dice' is not an array".to_string())?;
            if arr.len() != 2 {
                return Err(format!("'dice' has {} entries, expected 2", arr.len()));
            }
            Some([
                parse_die(&arr[0], "dice[0]")?,
                parse_die(&arr[1], "dice[1]")?,
            ])
        }
    };
    let (expect, no_moves) = parse_expect(v)?;
    Ok(RawCase {
        id: as_str(v, "id")?,
        rule: as_str(v, "rule")?,
        position: parse_position(position)?,
        dice,
        expect,
        no_moves,
    })
}

/// Every corpus case file, sorted. Shared by all corpus tests.
fn corpus_files() -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(corpus_dir())
        .expect("read corpus dir")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("json"))
        .collect();
    files.sort();
    files
}

/// Read, parse, and convert one corpus case. Panics with the file name on
/// any failure.
fn load_case(path: &std::path::Path) -> RawCase {
    let name = path.file_name().unwrap().to_string_lossy().to_string();
    let text = fs::read_to_string(path).unwrap_or_else(|e| panic!("{name}: read failed: {e}"));
    let value: serde_json::Value =
        serde_json::from_str(&text).unwrap_or_else(|e| panic!("{name}: invalid JSON: {e}"));
    let case = parse_case(&value).unwrap_or_else(|e| panic!("{name}: parse failed: {e}"));
    case
}

/// Load and validate every corpus case. Panics (with the case id) on the
/// first case that fails to parse, convert, or validate.
fn load_and_validate_all() -> usize {
    let files = corpus_files();
    assert!(!files.is_empty(), "corpus directory has no cases");

    let mut loaded = 0;
    for path in &files {
        let case = load_case(path);
        let pos = case
            .position
            .to_position()
            .unwrap_or_else(|e| panic!("{}: convert failed: {e}", case.id));
        pos.validate()
            .unwrap_or_else(|e| panic!("{}: validate failed: {e:?}", case.id));
        loaded += 1;
    }
    loaded
}

#[test]
fn initial_position_case_matches_initial() {
    let path = corpus_dir().join("initial-position.json");
    let text = fs::read_to_string(&path).expect("read initial-position.json");
    let value: serde_json::Value =
        serde_json::from_str(&text).expect("initial-position.json is valid JSON");
    let case = parse_case(&value).expect("initial-position parses");
    let pos = case
        .position
        .to_position()
        .expect("initial-position converts");
    assert_eq!(pos, Position::initial());
    assert_eq!(pos.validate(), Ok(()));
}

#[test]
fn all_corpus_cases_load_and_validate() {
    let loaded = load_and_validate_all();
    println!("loaded and validated {loaded} corpus cases");
}

/// Loader-local conversion: corpus location -> bg-core [`Location`].
fn to_loc(loc: &RawLoc) -> Location {
    match loc {
        RawLoc::Point(p) => Location::Point(*p),
        RawLoc::Bar => Location::Bar,
    }
}

/// §3.1 source ownership for the case's mover: does the mover hold `loc`?
fn mover_holds(pos: &Position, loc: &RawLoc) -> bool {
    match loc {
        RawLoc::Point(p) => {
            let v = pos.points[*p as usize - 1];
            match pos.to_move {
                Player::White => v > 0,
                Player::Black => v < 0,
            }
        }
        RawLoc::Bar => pos.bar[pos.to_move.index()] > 0,
    }
}

/// Does the move land on a blot (exactly one OPPOSING checker)? White moves
/// onto negative counts, black onto positive. Only `Point` destinations can
/// be hit; the corpus never asserts a hit onto the bar or off.
fn move_hits(pos: &Position, to: &RawLoc) -> bool {
    match to {
        RawLoc::Point(p) => {
            let v = i32::from(pos.points[*p as usize - 1]);
            match pos.to_move {
                Player::White => v == -1,
                Player::Black => v == 1,
            }
        }
        RawLoc::Bar => false,
    }
}

#[test]
fn single_move_legality_matches_corpus_assertions() {
    let mut checked_moves = 0;
    let mut checked_bear_offs = 0;
    let mut checked_hits = 0;
    let mut skipped_sequence = 0;
    let mut ignored_requires = 0;

    for path in corpus_files() {
        let case = load_case(&path);
        let Some(assertions) = case.expect else {
            continue;
        };
        let pos = case
            .position
            .to_position()
            .unwrap_or_else(|e| panic!("{}: convert failed: {e}", case.id));
        for a in &assertions {
            match a {
                RawAssertion::Require { .. } => {
                    // Consumed by the phase-3 test; ignored here.
                    ignored_requires += 1;
                }
                RawAssertion::Move {
                    from,
                    to,
                    die,
                    legal,
                } => {
                    // Sequence-derived: legal only within a multi-move play,
                    // because the mover does not hold the source in the case
                    // position. Skipped here; verified by containment in the
                    // phase-3 test below. Counted for drift detection.
                    if *legal && !mover_holds(&pos, from) {
                        skipped_sequence += 1;
                        continue;
                    }
                    let move_ = Move {
                        from: to_loc(from),
                        to: to_loc(to),
                        die: *die,
                    };
                    let found = legal_moves(&pos, *die).contains(&move_);
                    assert_eq!(
                        found, *legal,
                        "{}: move {:?} -> {:?} die {} — legal_moves says {found}, corpus says {legal}",
                        case.id, from, to, die
                    );
                    checked_moves += 1;
                }
                RawAssertion::BearOff { from, die, legal } => {
                    if *legal && !mover_holds(&pos, from) {
                        skipped_sequence += 1;
                        continue;
                    }
                    let move_ = Move {
                        from: to_loc(from),
                        to: Location::Off,
                        die: *die,
                    };
                    let found = legal_moves(&pos, *die).contains(&move_);
                    assert_eq!(
                        found, *legal,
                        "{}: bear_off {:?} die {} — legal_moves says {found}, corpus says {legal}",
                        case.id, from, die
                    );
                    checked_bear_offs += 1;
                }
                RawAssertion::Hit {
                    from,
                    to,
                    die,
                    hits,
                } => {
                    // Hit is a property of the destination in the case
                    // position; every corpus hit assertion has the mover
                    // holding the source, so no sequence skip applies.
                    assert!(
                        mover_holds(&pos, from),
                        "{}: hit assertion from {:?} but the mover does not hold it",
                        case.id,
                        from
                    );
                    assert_eq!(
                        move_hits(&pos, to),
                        *hits,
                        "{}: hit {:?} -> {:?} die {} — destination analysis disagrees",
                        case.id,
                        from,
                        to,
                        die
                    );
                    checked_hits += 1;
                }
            }
        }
    }

    println!(
        "assertion checks: {checked_moves} moves, {checked_bear_offs} bear-offs, \
         {checked_hits} hits; {ignored_requires} require entries ignored here (phase-3 \
         test consumes them); {skipped_sequence} sequence-derived assertions skipped here \
         (phase-3 test verifies them by containment)"
    );
    // Pinned at 4 as of the phase-2 corpus: two in `unblock-other-die`
    // (22->19 die 3, 21->19 die 2) and two in `doubles-play-both` (10->7,
    // 7->4 die 3). If this count changes, a new sequence-derived assertion
    // landed — review it, do not just update the number.
    assert_eq!(
        skipped_sequence, 4,
        "sequence-derived assertion count changed"
    );
}

#[test]
fn play_generation_matches_corpus_cases() {
    let mut checked_cases = 0;
    let mut checked_plays = 0;
    let mut checked_requires = 0;
    let mut checked_no_moves = 0;
    let mut checked_sequence_moves = 0;
    let mut blocked_higher_die = 0;

    for path in corpus_files() {
        let case = load_case(&path);
        // Cases without dice (cube, score) belong to later phases.
        let Some(dice) = case.dice else { continue };
        let pos = case
            .position
            .to_position()
            .unwrap_or_else(|e| panic!("{}: convert failed: {e}", case.id));
        checked_cases += 1;

        let plays = legal_plays(&pos, dice);

        // Invariant: applying any legal play keeps the position valid.
        for play in &plays {
            assert_eq!(
                apply_play(&pos, play).validate(),
                Ok(()),
                "{}: applying a legal play produced an invalid position",
                case.id
            );
            checked_plays += 1;
        }

        // §5.3: no_moves cases return exactly the empty-play marker.
        if case.no_moves {
            assert_eq!(
                plays,
                vec![Play { moves: Vec::new() }],
                "{}: expected the empty-play marker",
                case.id
            );
            checked_no_moves += 1;
            continue;
        }

        let Some(assertions) = case.expect else {
            continue;
        };
        let is_double = dice[0] == dice[1];
        let mut sequence_moves: Vec<Move> = Vec::new();
        for a in &assertions {
            match a {
                RawAssertion::Require { kind, die } => match kind.as_str() {
                    "both_dice" => {
                        // Doubles: a full four-move play (per the
                        // doubles-play-both note); otherwise both dice = two
                        // moves (§5.1).
                        let expected_len = if is_double { 4 } else { 2 };
                        for play in &plays {
                            assert_eq!(
                                play.moves.len(),
                                expected_len,
                                "{}: require both_dice — a maximal play must use both dice",
                                case.id
                            );
                        }
                        checked_requires += 1;
                    }
                    "higher_die" => {
                        // BLOCKED — question for the orchestrator: case
                        // `must-play-higher-die`'s position admits a both-dice
                        // sequence (die 3: 20->17 is open, then 17->13 with
                        // die 4), so §5.1 forces both dice and its
                        // require: higher_die contradicts its own position.
                        // The corpus is the frozen contract — not edited here.
                        // Skipped pending an orchestrator corpus fix.
                        if case.id == "must-play-higher-die" {
                            blocked_higher_die += 1;
                            continue;
                        }
                        let higher = dice[0].max(dice[1]);
                        assert_eq!(
                            *die,
                            Some(higher),
                            "{}: require die must be the higher die",
                            case.id
                        );
                        for play in &plays {
                            assert_eq!(
                                play.moves.len(),
                                1,
                                "{}: require higher_die — only the higher die may be played",
                                case.id
                            );
                            assert_eq!(
                                play.moves[0].die, higher,
                                "{}: the maximal play must use the higher die",
                                case.id
                            );
                        }
                        checked_requires += 1;
                    }
                    other => panic!("{}: unknown require kind '{other}'", case.id),
                },
                // Sequence-derived move: legal within a multi-move play, but
                // the mover does not hold the source in the case position.
                // (Other move assertions are checked by the phase-2 test.)
                RawAssertion::Move {
                    from,
                    to,
                    die,
                    legal,
                } if *legal && !mover_holds(&pos, from) => {
                    sequence_moves.push(Move {
                        from: to_loc(from),
                        to: to_loc(to),
                        die: *die,
                    });
                }
                _ => {}
            }
        }

        // Sequence-derived assertions: the move must appear in some legal
        // play (the phase-2 single-move check cannot see them).
        for m in &sequence_moves {
            assert!(
                plays.iter().any(|p| p.moves.contains(m)),
                "{}: sequence-derived move {m:?} appears in no legal play",
                case.id
            );
            checked_sequence_moves += 1;
        }

        // §4.3 / §9 item 8: legal_next_moves coverage. Every canonical play's
        // first move must be offered (the UI can always start a legal play),
        // and every offered move must be a legal single move for one of the
        // rolled dice.
        let remaining = DiceRemaining::from_roll(dice);
        let offered = legal_next_moves(&pos, &remaining);
        for play in &plays {
            if let Some(&m) = play.moves.first() {
                assert!(
                    offered.contains(&m),
                    "{}: first move of a legal play ({m:?}) is not offered by legal_next_moves",
                    case.id
                );
            }
        }
        for m in &offered {
            assert!(
                legal_moves(&pos, m.die).contains(m),
                "{}: offered move {m:?} is not a legal single move",
                case.id
            );
        }
    }

    println!(
        "phase 3: {checked_cases} cases with dice; {checked_plays} plays apply-valid; \
         {checked_requires} require checks; {checked_no_moves} no_moves cases; \
         {checked_sequence_moves} sequence-derived moves verified by containment; \
         {blocked_higher_die} higher_die require BLOCKED (must-play-higher-die corpus bug)"
    );
    // Counts pinned so silent corpus drift is caught; review, do not just
    // update the numbers.
    assert_eq!(checked_no_moves, 2);
    assert_eq!(checked_sequence_moves, 4);
    assert_eq!(blocked_higher_die, 1);
}
