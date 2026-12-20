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
//! Phase 4 verifies the remaining expectation kinds: `cube` (ownership, cap,
//! and the before-the-roll window — §7), `cube_decline` (decline scores at
//! the pre-double value — §7), `score` (finished winner, multiplier, cube
//! points — §8), and `opening` (higher roller goes first and plays both dice
//! — §9).

use std::fs;
use std::path::PathBuf;

use bg_core::{
    apply_play, double_allowed, finished_winner, game_points, game_points_with_jacoby, legal_moves,
    legal_next_moves, legal_plays, multiplier, resolve_opening, Cube, DiceRemaining, Game,
    GameOptions, GameResult, Location, Move, OpeningRoll, Phase, Play, Player, Position,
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

/// Loader-local mirror of the expectation kinds phases 1-3 do not consume:
/// cube legality, cube decline, scoring, and the opening roll (§7-§9).
#[derive(Debug)]
enum RawSpecial {
    Cube {
        #[allow(dead_code)]
        action: String,
        allowed: bool,
        after_roll: bool,
    },
    CubeDecline {
        offerer: String,
        wins_at_cube: i64,
    },
    Score {
        winner: String,
        multiplier: i64,
        cube: i64,
        /// Optional effective points (Jacoby cases override cube x multiplier).
        points: Option<i64>,
    },
    Opening {
        first: String,
        dice: [u8; 2],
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
    /// Optional per-game rule toggles (Crawford / Jacoby); default false.
    game_options: GameOptions,
    expect: RawExpect,
}

/// Loader-local mirror of a corpus `expect` block. Exactly one of the three
/// fields carries the expectation for the case's `expect.kind`.
#[derive(Debug)]
struct RawExpect {
    /// `Some` only when `expect.kind == "assertions"`.
    assertions: Option<Vec<RawAssertion>>,
    /// True when `expect.kind == "no_moves"` (§5.3).
    no_moves: bool,
    /// `Some` for the `cube`, `cube_decline`, `score`, and `opening` kinds
    /// (phase 4).
    special: Option<RawSpecial>,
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

/// `expect` block -> [`RawExpect`]. Each kind fills exactly one field; an
/// unknown kind fills none (ignored, not reinterpreted).
fn parse_expect(v: &serde_json::Value) -> Result<RawExpect, String> {
    let Some(expect) = v.get("expect") else {
        return Ok(RawExpect {
            assertions: None,
            no_moves: false,
            special: None,
        });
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
            Ok(RawExpect {
                assertions: Some(out),
                no_moves: false,
                special: None,
            })
        }
        "no_moves" => Ok(RawExpect {
            assertions: None,
            no_moves: true,
            special: None,
        }),
        "cube" => Ok(RawExpect {
            assertions: None,
            no_moves: false,
            special: Some(RawSpecial::Cube {
                action: as_str(expect, "action")?,
                allowed: expect
                    .get("allowed")
                    .and_then(|x| x.as_bool())
                    .ok_or_else(|| "'cube' expect missing bool 'allowed'".to_string())?,
                after_roll: expect
                    .get("after_roll")
                    .and_then(|x| x.as_bool())
                    .unwrap_or(false),
            }),
        }),
        "cube_decline" => Ok(RawExpect {
            assertions: None,
            no_moves: false,
            special: Some(RawSpecial::CubeDecline {
                offerer: as_str(expect, "offerer")?,
                wins_at_cube: as_i64(expect, "wins_at_cube")?,
            }),
        }),
        "score" => Ok(RawExpect {
            assertions: None,
            no_moves: false,
            special: Some(RawSpecial::Score {
                winner: as_str(expect, "winner")?,
                multiplier: as_i64(expect, "multiplier")?,
                cube: as_i64(expect, "cube")?,
                points: expect.get("points").and_then(|x| x.as_i64()),
            }),
        }),
        "opening" => {
            let arr = expect
                .get("dice")
                .and_then(|x| x.as_array())
                .ok_or_else(|| "'opening' expect missing 'dice' array".to_string())?;
            if arr.len() != 2 {
                return Err(format!(
                    "'opening.dice' has {} entries, expected 2",
                    arr.len()
                ));
            }
            Ok(RawExpect {
                assertions: None,
                no_moves: false,
                special: Some(RawSpecial::Opening {
                    first: as_str(expect, "first")?,
                    dice: [
                        parse_die(&arr[0], "opening.dice[0]")?,
                        parse_die(&arr[1], "opening.dice[1]")?,
                    ],
                }),
            })
        }
        _ => Ok(RawExpect {
            assertions: None,
            no_moves: false,
            special: None,
        }),
    }
}

fn parse_player(s: &str) -> Result<Player, String> {
    match s {
        "white" => Ok(Player::White),
        "black" => Ok(Player::Black),
        other => Err(format!("'{other}' is not white/black")),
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
    let expect = parse_expect(v)?;
    let game_options = match v.get("game_options") {
        None | Some(serde_json::Value::Null) => GameOptions::default(),
        Some(o) => GameOptions {
            crawford: o
                .get("crawford")
                .and_then(|x| x.as_bool())
                .ok_or_else(|| "game_options.crawford missing/not bool".to_string())?,
            jacoby: o
                .get("jacoby")
                .and_then(|x| x.as_bool())
                .ok_or_else(|| "game_options.jacoby missing/not bool".to_string())?,
        },
    };
    Ok(RawCase {
        id: as_str(v, "id")?,
        rule: as_str(v, "rule")?,
        position: parse_position(position)?,
        dice,
        game_options,
        expect,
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
        let Some(assertions) = case.expect.assertions else {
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
        if case.expect.no_moves {
            assert_eq!(
                plays,
                vec![Play { moves: Vec::new() }],
                "{}: expected the empty-play marker",
                case.id
            );
            checked_no_moves += 1;
            continue;
        }

        let Some(assertions) = case.expect.assertions else {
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
         {checked_sequence_moves} sequence-derived moves verified by containment"
    );
    // Counts pinned so silent corpus drift is caught; review, do not just
    // update the numbers.
    assert_eq!(checked_no_moves, 2);
    assert_eq!(checked_sequence_moves, 4);
}

/// Phase 4: cube legality (§7), cube decline (§7), scoring (§8), and the
/// opening roll (§9) against the corpus cases carrying those expect kinds.
///
/// DERIVATIONS (hand-checked against rules.md):
/// - cube-first-double: cube 1, owner None -> EITHER player may offer the
///   first double (§7); to_move White -> allowed.
/// - cube-redouble-only-owner: cube 2 owned by Black, White to move ->
///   not the owner -> refused.
/// - cube-no-double-at-64: owner of a 64 cube may not double (ADR 0010
///   labelled variant) -> refused even though owner == to_move.
/// - cube-no-double-after-roll: ownership/cap would allow the redouble, but
///   the dice are already rolled and §7 permits offers only BEFORE the roll;
///   the engine enforces this structurally (phase != PreRoll after roll).
/// - cube-decline-scores: White offers at cube 2; decline ends the game and
///   White wins at the PRE-DOUBLE value, 2 points (multiplier 1, no gammon
///   check).
/// - score-*: winner bore off all 15; multiplier 1 (loser has borne off at
///   least one), 2 (gammon: nothing on the board), 3 (backgammon: bar
///   checker); points = cube x multiplier.
/// - opening-higher-plays-both: white 6 vs black 3 (ADR 0013 draw order:
///   white first); higher roller goes first and plays BOTH dice 6-3, never
///   6-6; ties re-roll so the first turn is never a double.
#[test]
fn cube_score_opening_cases_match_engine() {
    let mut counts = [0usize; 4]; // cube, cube_decline, score, opening
    for path in corpus_files() {
        let case = load_case(&path);
        let Some(special) = case.expect.special else {
            continue;
        };
        let pos = case
            .position
            .to_position()
            .unwrap_or_else(|e| panic!("{}: convert failed: {e}", case.id));
        match special {
            RawSpecial::Cube {
                allowed,
                after_roll,
                ..
            } => {
                counts[0] += 1;
                let mut game = Game::with_position_with_options(pos, 0, case.game_options);
                if after_roll {
                    // Timing is structural: before the roll the owner may
                    // offer; once the dice are rolled the phase is Moving and
                    // no offer is possible regardless of ownership/cap (§7).
                    assert!(
                        game.can_offer_double(),
                        "{}: pre-roll, owner may offer",
                        case.id
                    );
                    game.roll();
                    assert!(
                        !game.can_offer_double(),
                        "{}: after the roll the window is closed",
                        case.id
                    );
                } else {
                    // Ownership + cap, independent of timing; Crawford is a
                    // game-level toggle that can suppress an otherwise legal
                    // offer.
                    assert_eq!(
                        double_allowed(&pos) && !case.game_options.crawford,
                        allowed,
                        "{}: double_allowed (ownership/cap/crawford)",
                        case.id
                    );
                    // Fresh game in PreRoll: the cube window is open, so the
                    // state-machine answer must agree with the pure check.
                    assert_eq!(
                        game.can_offer_double(),
                        allowed,
                        "{}: pre-roll cube window",
                        case.id
                    );
                }
            }
            RawSpecial::CubeDecline {
                offerer,
                wins_at_cube,
            } => {
                counts[1] += 1;
                let offerer = parse_player(&offerer).unwrap_or_else(|e| panic!("{}: {e}", case.id));
                let mut game = Game::with_position(pos, 0);
                assert!(
                    game.can_offer_double(),
                    "{}: the offerer must be able to offer",
                    case.id
                );
                game.offer_double();
                assert_eq!(
                    game.phase(),
                    Phase::CubeOffered,
                    "{}: on the table",
                    case.id
                );
                game.decline_double();
                assert_eq!(
                    game.result(),
                    Some(GameResult {
                        winner: offerer,
                        points: u16::try_from(wins_at_cube).expect("wins_at_cube fits u16"),
                    }),
                    "{}: decline scores at the pre-double value",
                    case.id
                );
                assert_eq!(game.phase(), Phase::GameOver, "{}: game over", case.id);
            }
            RawSpecial::Score {
                winner,
                multiplier: mult,
                cube,
                points,
            } => {
                counts[2] += 1;
                let winner = parse_player(&winner).unwrap_or_else(|e| panic!("{}: {e}", case.id));
                assert_eq!(
                    finished_winner(&pos),
                    Some(winner),
                    "{}: finished winner",
                    case.id
                );
                assert_eq!(
                    multiplier(&pos, winner) as i64,
                    mult,
                    "{}: multiplier",
                    case.id
                );
                assert_eq!(
                    game_points(&pos, winner) as i64,
                    mult * cube,
                    "{}: game points = cube x multiplier",
                    case.id
                );
                assert_eq!(
                    game_points_with_jacoby(&pos, winner, case.game_options.jacoby) as i64,
                    points.unwrap_or(mult * cube),
                    "{}: effective game points (Jacoby-aware)",
                    case.id
                );
            }
            RawSpecial::Opening { first, dice } => {
                counts[3] += 1;
                let first = parse_player(&first).unwrap_or_else(|e| panic!("{}: {e}", case.id));
                // ADR 0013 draw order: white's die first, then black's; the
                // case's dice array follows the same order.
                assert_eq!(
                    resolve_opening(dice[0], dice[1]),
                    Some(OpeningRoll { first, dice }),
                    "{}: higher roller goes first and plays both dice",
                    case.id
                );
            }
        }
    }
    // Counts pinned so silent corpus drift is caught; review, do not just
    // update the numbers: 5 cube + 1 cube_decline + 8 score + 1 opening.
    assert_eq!(
        counts,
        [5, 1, 8, 1],
        "cube/cube_decline/score/opening counts"
    );
    println!(
        "phase 4: {} special-expect cases verified",
        counts.iter().sum::<usize>()
    );
}
