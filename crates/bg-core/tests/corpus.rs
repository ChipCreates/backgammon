//! Corpus loader and phase-1 corpus tests.
//!
//! Loads every case in `tests/corpus/*.json` into loader-local structs
//! (parsed via `serde_json::Value`; `serde_json` is a DEV-dependency only —
//! ADR 0011 "zero runtime dependencies"), converts the `position` block to
//! [`bg_core::Position`] at the boundary, and runs [`Position::validate`].
//!
//! Expectation blocks phase 1 does not need (`expect`, `dice`,
//! `description`) are IGNORED by the loader, not reinterpreted. Move-legality
//! assertions land in a later phase against the same loader.

use std::fs;
use std::path::PathBuf;

use bg_core::{Cube, Player, Position};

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

/// Loader-local mirror of a corpus case. Only the fields phase 1 needs are
/// kept; `description`, `dice`, and `expect` are ignored.
struct RawCase {
    id: String,
    /// Parsed but unused in phase 1; later phases filter by rule section.
    #[allow(dead_code)]
    rule: String,
    position: RawPosition,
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

fn parse_case(v: &serde_json::Value) -> Result<RawCase, String> {
    let position = v
        .get("position")
        .ok_or_else(|| "'position' missing".to_string())?;
    Ok(RawCase {
        id: as_str(v, "id")?,
        rule: as_str(v, "rule")?,
        position: parse_position(position)?,
    })
}

/// Load and validate every corpus case. Panics (with the case id) on the
/// first case that fails to parse, convert, or validate.
fn load_and_validate_all() -> usize {
    let mut files: Vec<PathBuf> = fs::read_dir(corpus_dir())
        .expect("read corpus dir")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("json"))
        .collect();
    files.sort();
    assert!(!files.is_empty(), "corpus directory has no cases");

    let mut loaded = 0;
    for path in &files {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let text = fs::read_to_string(path).unwrap_or_else(|e| panic!("{name}: read failed: {e}"));
        let value: serde_json::Value =
            serde_json::from_str(&text).unwrap_or_else(|e| panic!("{name}: invalid JSON: {e}"));
        let case = parse_case(&value).unwrap_or_else(|e| panic!("{name}: parse failed: {e}"));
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
