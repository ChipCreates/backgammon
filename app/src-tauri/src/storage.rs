//! Normalized SQLite storage for the Tauri shell.
//!
//! Web builds keep using `localStorage`. Only the native shell persists through
//! this module, with the frontend still exchanging the same JSON documents
//! (profiles, settings, tables, results, legacy single save). The shell maps
//! those documents into relational tables instead of storing JSON blobs:
//!
//! - profiles / opponents / active selection
//! - app settings
//! - saved tables, their saves, captured settings/extras and move history
//! - results and their two sides
//! - fallback documents for unknown or pre-rename keys
//!
//! Schema version 1 was the original `storage_entries` key/value layout; [`open`]
//! migrates it into this schema on first use.
#![forbid(unsafe_code)]

use std::collections::{BTreeMap, HashSet};
use std::fmt;
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

/// Filename inside Tauri's per-app data directory.
pub const DB_FILENAME: &str = "tabula.sqlite3";

const SCHEMA_VERSION: i64 = 2;

const PROFILES_KEY: &str = "tabula.profiles.v1";
const SETTINGS_KEY: &str = "tabula.settings.v1";
const TABLES_KEY: &str = "tabula.tables.v1";
const RESULTS_KEY: &str = "tabula.results.v1";
const SAVE_KEY: &str = "tabula.save.v1";

/// The legacy single-save document lives in `saves` under this reserved id.
const LEGACY_SAVE_ID: &str = "legacy";

#[derive(Debug)]
pub enum StorageError {
    Sqlite(rusqlite::Error),
    Json(serde_json::Error),
    UnsupportedSchema(i64),
    Corrupt(String),
}

impl fmt::Display for StorageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StorageError::Sqlite(error) => write!(f, "{error}"),
            StorageError::Json(error) => write!(f, "{error}"),
            StorageError::UnsupportedSchema(version) => {
                write!(
                    f,
                    "database schema version {version} is newer than this app supports"
                )
            }
            StorageError::Corrupt(message) => write!(f, "stored data is inconsistent: {message}"),
        }
    }
}

impl std::error::Error for StorageError {}

impl From<rusqlite::Error> for StorageError {
    fn from(error: rusqlite::Error) -> Self {
        StorageError::Sqlite(error)
    }
}

impl From<serde_json::Error> for StorageError {
    fn from(error: serde_json::Error) -> Self {
        StorageError::Json(error)
    }
}

// --------------------------------------------------------------- public API

/// Open (or create) the database, enable WAL + foreign keys, and migrate.
pub fn open(path: &Path) -> Result<Connection, StorageError> {
    let mut conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;\n\
         PRAGMA synchronous = NORMAL;\n\
         PRAGMA busy_timeout = 5000;\n\
         PRAGMA foreign_keys = ON;",
    )?;
    migrate(&mut conn)?;
    Ok(conn)
}

/// Apply pending schema migrations. Idempotent for a current database.
pub fn migrate(conn: &mut Connection) -> Result<(), StorageError> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version == SCHEMA_VERSION {
        return Ok(());
    }
    if version > SCHEMA_VERSION {
        return Err(StorageError::UnsupportedSchema(version));
    }

    let tx = conn.transaction()?;
    match version {
        0 => create_schema(&tx)?,
        1 => {
            create_schema(&tx)?;
            migrate_v1(&tx)?;
        }
        other => return Err(StorageError::UnsupportedSchema(other)),
    }
    tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    tx.commit()?;
    Ok(())
}

/// Every stored document, reconstructed from the normalized tables.
pub fn snapshot(conn: &Connection) -> Result<BTreeMap<String, String>, StorageError> {
    let mut out = BTreeMap::new();

    if let Some(store) = load_profiles(conn)? {
        out.insert(PROFILES_KEY.to_string(), serde_json::to_string(&store)?);
    }
    if let Some(settings) = load_settings(conn)? {
        out.insert(SETTINGS_KEY.to_string(), serde_json::to_string(&settings)?);
    }
    if let Some(store) = load_tables(conn)? {
        out.insert(TABLES_KEY.to_string(), serde_json::to_string(&store)?);
    }
    if let Some(store) = load_results(conn)? {
        out.insert(RESULTS_KEY.to_string(), serde_json::to_string(&store)?);
    }
    if let Some(save) = load_save(conn, LEGACY_SAVE_ID)? {
        out.insert(SAVE_KEY.to_string(), serde_json::to_string(&save)?);
    }

    // Unknown, pre-rename and unparseable canonical payloads are kept verbatim.
    let mut stmt = conn.prepare("SELECT key, value FROM fallback_documents ORDER BY key")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (key, value) = row?;
        out.insert(key, value);
    }

    Ok(out)
}

/// Insert or replace one document, normalizing it when the key/shape is known.
pub fn set(conn: &mut Connection, key: &str, value: &str) -> Result<(), StorageError> {
    let tx = conn.transaction()?;
    apply_document(&tx, key, value)?;
    tx.commit()?;
    Ok(())
}

/// Remove one document and all of its normalized rows.
pub fn remove(conn: &mut Connection, key: &str) -> Result<(), StorageError> {
    let tx = conn.transaction()?;
    clear_canonical(&tx, key)?;
    tx.execute("DELETE FROM fallback_documents WHERE key = ?1", [key])?;
    tx.commit()?;
    Ok(())
}

// ------------------------------------------------------------------- schema

fn create_schema(conn: &Connection) -> Result<(), StorageError> {
    conn.execute_batch(
        "CREATE TABLE profiles (
             id TEXT PRIMARY KEY NOT NULL,
             position INTEGER NOT NULL,
             name TEXT NOT NULL,
             created_at INTEGER NOT NULL
         );
         CREATE TABLE opponents (
             id TEXT PRIMARY KEY NOT NULL,
             position INTEGER NOT NULL,
             name TEXT NOT NULL,
             created_at INTEGER NOT NULL
         );
         CREATE TABLE profile_state (
             id INTEGER PRIMARY KEY CHECK (id = 1),
             active_profile_id TEXT NOT NULL,
             active_opponent_id TEXT NOT NULL
         );
         CREATE TABLE settings (
             id INTEGER PRIMARY KEY CHECK (id = 1),
             shadows INTEGER NOT NULL,
             tone_mapping INTEGER NOT NULL,
             camera TEXT NOT NULL,
             highlights INTEGER NOT NULL,
             sound INTEGER NOT NULL,
             dice_animation INTEGER NOT NULL
         );
         CREATE TABLE saves (
             id TEXT PRIMARY KEY NOT NULL,
             version INTEGER NOT NULL,
             saved_at INTEGER NOT NULL,
             game_snapshot TEXT NOT NULL,
             match_snapshot TEXT NOT NULL,
             target INTEGER NOT NULL,
             mode TEXT NOT NULL
         );
         CREATE TABLE save_settings (
             save_id TEXT PRIMARY KEY NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
             shadows INTEGER NOT NULL,
             tone_mapping INTEGER NOT NULL,
             camera TEXT NOT NULL,
             highlights INTEGER NOT NULL,
             sound INTEGER NOT NULL,
             dice_animation INTEGER NOT NULL
         );
         CREATE TABLE save_extras (
             save_id TEXT PRIMARY KEY NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
             turn_no INTEGER NOT NULL,
             move_count INTEGER NOT NULL,
             game_number INTEGER NOT NULL,
             seed_base TEXT NOT NULL,
             seed_cursor INTEGER NOT NULL,
             last_roll_white INTEGER,
             last_roll_black INTEGER,
             dice_nonce INTEGER NOT NULL,
             game_over_reason TEXT,
             fixture TEXT,
             white_name TEXT NOT NULL,
             black_name TEXT NOT NULL,
             white_profile_id TEXT,
             black_profile_id TEXT,
             black_bot_id TEXT
         );
         CREATE TABLE save_history (
             save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
             seq INTEGER NOT NULL,
             kind TEXT NOT NULL,
             turn_no INTEGER,
             player TEXT,
             dice_white INTEGER,
             dice_black INTEGER,
             opening INTEGER,
             note TEXT,
             event_text TEXT,
             event_tone TEXT,
             event_player TEXT,
             PRIMARY KEY (save_id, seq)
         );
         CREATE TABLE save_history_tokens (
             save_id TEXT NOT NULL,
             seq INTEGER NOT NULL,
             token_index INTEGER NOT NULL,
             token TEXT NOT NULL,
             PRIMARY KEY (save_id, seq, token_index),
             FOREIGN KEY (save_id, seq) REFERENCES save_history(save_id, seq) ON DELETE CASCADE
         );
         CREATE TABLE saved_tables (
             id TEXT PRIMARY KEY NOT NULL,
             save_id TEXT NOT NULL UNIQUE REFERENCES saves(id) ON DELETE CASCADE,
             position INTEGER NOT NULL,
             created_at INTEGER NOT NULL,
             updated_at INTEGER NOT NULL,
             mode TEXT NOT NULL,
             target INTEGER NOT NULL,
             white_name TEXT NOT NULL,
             black_name TEXT NOT NULL,
             white_profile_id TEXT,
             black_profile_id TEXT,
             black_bot_id TEXT,
             score_white INTEGER NOT NULL,
             score_black INTEGER NOT NULL,
             phase TEXT NOT NULL,
             to_move TEXT NOT NULL,
             game_number INTEGER NOT NULL,
             match_over INTEGER NOT NULL,
             match_winner TEXT,
             fixture TEXT,
             saved_at INTEGER NOT NULL
         );
         CREATE TABLE tables_state (
             id INTEGER PRIMARY KEY CHECK (id = 1),
             active_table_id TEXT
         );
         CREATE TABLE results (
             id TEXT PRIMARY KEY NOT NULL,
             position INTEGER NOT NULL,
             table_id TEXT NOT NULL,
             game_key TEXT NOT NULL,
             game_number INTEGER NOT NULL,
             at INTEGER NOT NULL,
             mode TEXT NOT NULL,
             target INTEGER NOT NULL,
             fixture TEXT,
             winner TEXT NOT NULL,
             points INTEGER NOT NULL,
             cube_value INTEGER NOT NULL,
             kind TEXT NOT NULL,
             score_white INTEGER NOT NULL,
             score_black INTEGER NOT NULL,
             match_over INTEGER NOT NULL,
             match_winner TEXT
         );
         CREATE TABLE result_sides (
             result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
             color TEXT NOT NULL CHECK (color IN ('white', 'black')),
             name TEXT NOT NULL,
             kind TEXT NOT NULL,
             profile_id TEXT,
             bot_id TEXT,
             PRIMARY KEY (result_id, color)
         );
         CREATE TABLE results_state (
             id INTEGER PRIMARY KEY CHECK (id = 1)
         );
         CREATE TABLE fallback_documents (
             key TEXT PRIMARY KEY NOT NULL,
             value TEXT NOT NULL
         );",
    )?;
    Ok(())
}

/// Move the original key/value rows into the normalized tables.
fn migrate_v1(conn: &Connection) -> Result<(), StorageError> {
    let mut stmt = conn.prepare("SELECT key, value FROM storage_entries ORDER BY key")?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);
    for (key, value) in rows {
        apply_document(conn, &key, &value)?;
    }
    conn.execute_batch("DROP TABLE storage_entries;")?;
    Ok(())
}

// --------------------------------------------------------------- write logic

enum Canonical {
    Profiles(ProfilesStore),
    Settings(Settings),
    Tables(TablesStore),
    Results(ResultsStore),
    Save(Box<SaveFile>),
}

fn apply_document(conn: &Connection, key: &str, value: &str) -> Result<(), StorageError> {
    match parse_canonical(key, value) {
        Some(document) => {
            clear_canonical(conn, key)?;
            match document {
                Canonical::Profiles(store) => write_profiles(conn, &store)?,
                Canonical::Settings(settings) => write_settings(conn, &settings)?,
                Canonical::Tables(store) => write_tables(conn, &store)?,
                Canonical::Results(store) => write_results(conn, &store)?,
                Canonical::Save(save) => insert_save(conn, LEGACY_SAVE_ID, &save)?,
            }
            conn.execute("DELETE FROM fallback_documents WHERE key = ?1", [key])?;
        }
        None => {
            // Unknown/legacy or malformed canonical data: preserve it raw so the
            // frontend sanitizers and legacy migration can still see it.
            clear_canonical(conn, key)?;
            conn.execute(
                "INSERT INTO fallback_documents (key, value) VALUES (?1, ?2)\n\
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )?;
        }
    }
    Ok(())
}

fn clear_canonical(conn: &Connection, key: &str) -> Result<(), StorageError> {
    match key {
        PROFILES_KEY => {
            conn.execute_batch(
                "DELETE FROM profiles;\nDELETE FROM opponents;\nDELETE FROM profile_state;",
            )?;
        }
        SETTINGS_KEY => {
            conn.execute("DELETE FROM settings", [])?;
        }
        TABLES_KEY => {
            conn.execute_batch(
                "DELETE FROM saves WHERE id IN (SELECT save_id FROM saved_tables);\n\
                 DELETE FROM saved_tables;\n\
                 DELETE FROM tables_state;",
            )?;
        }
        RESULTS_KEY => {
            conn.execute_batch("DELETE FROM results;\nDELETE FROM results_state;")?;
        }
        SAVE_KEY => {
            conn.execute("DELETE FROM saves WHERE id = ?1", [LEGACY_SAVE_ID])?;
        }
        _ => {}
    }
    Ok(())
}

fn write_profiles(conn: &Connection, store: &ProfilesStore) -> Result<(), StorageError> {
    for (position, profile) in store.profiles.iter().enumerate() {
        conn.execute(
            "INSERT INTO profiles (id, position, name, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![
                profile.id,
                position as i64,
                profile.name,
                profile.created_at
            ],
        )?;
    }
    for (position, opponent) in store.opponents.iter().enumerate() {
        conn.execute(
            "INSERT INTO opponents (id, position, name, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![
                opponent.id,
                position as i64,
                opponent.name,
                opponent.created_at
            ],
        )?;
    }
    conn.execute(
        "INSERT INTO profile_state (id, active_profile_id, active_opponent_id) VALUES (1, ?1, ?2)",
        params![store.active_profile_id, store.active_opponent_id],
    )?;
    Ok(())
}

fn write_settings(conn: &Connection, settings: &Settings) -> Result<(), StorageError> {
    conn.execute(
        "INSERT INTO settings (id, shadows, tone_mapping, camera, highlights, sound, dice_animation)\n\
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            settings.shadows,
            settings.tone_mapping,
            settings.camera,
            settings.highlights,
            settings.sound,
            settings.dice_animation
        ],
    )?;
    Ok(())
}

fn write_tables(conn: &Connection, store: &TablesStore) -> Result<(), StorageError> {
    for (position, table) in store.tables.iter().enumerate() {
        let save_id = table_save_id(&table.id);
        insert_save(conn, &save_id, &table.save)?;
        conn.execute(
            "INSERT INTO saved_tables (
                 id, save_id, position, created_at, updated_at, mode, target,
                 white_name, black_name, white_profile_id, black_profile_id, black_bot_id,
                 score_white, score_black, phase, to_move, game_number, match_over,
                 match_winner, fixture, saved_at
             ) VALUES (
                 ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                 ?8, ?9, ?10, ?11, ?12,
                 ?13, ?14, ?15, ?16, ?17, ?18,
                 ?19, ?20, ?21
             )",
            params![
                table.id,
                save_id,
                position as i64,
                table.created_at,
                table.updated_at,
                table.mode,
                table.target,
                table.white_name,
                table.black_name,
                table.white_profile_id,
                table.black_profile_id,
                table.black_bot_id,
                table.summary.score[0],
                table.summary.score[1],
                table.summary.phase,
                table.summary.to_move,
                table.summary.game_number,
                table.summary.match_over,
                table.summary.match_winner,
                table.summary.fixture,
                table.summary.saved_at
            ],
        )?;
    }
    conn.execute(
        "INSERT INTO tables_state (id, active_table_id) VALUES (1, ?1)",
        params![store.active_table_id],
    )?;
    Ok(())
}

fn write_results(conn: &Connection, store: &ResultsStore) -> Result<(), StorageError> {
    for (position, result) in store.results.iter().enumerate() {
        conn.execute(
            "INSERT INTO results (
                 id, position, table_id, game_key, game_number, at, mode, target,
                 fixture, winner, points, cube_value, kind, score_white, score_black,
                 match_over, match_winner
             ) VALUES (
                 ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                 ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17
             )",
            params![
                result.id,
                position as i64,
                result.table_id,
                result.game_key,
                result.game_number,
                result.at,
                result.mode,
                result.target,
                result.fixture,
                result.winner,
                result.points,
                result.cube_value,
                result.kind,
                result.score_after[0],
                result.score_after[1],
                result.match_over,
                result.match_winner
            ],
        )?;
        for (color, side) in [("white", &result.white), ("black", &result.black)] {
            conn.execute(
                "INSERT INTO result_sides (result_id, color, name, kind, profile_id, bot_id)\n\
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    result.id,
                    color,
                    side.name,
                    side.kind,
                    side.profile_id,
                    side.bot_id
                ],
            )?;
        }
    }
    conn.execute("INSERT INTO results_state (id) VALUES (1)", [])?;
    Ok(())
}

fn insert_save(conn: &Connection, save_id: &str, save: &SaveFile) -> Result<(), StorageError> {
    conn.execute(
        "INSERT INTO saves (id, version, saved_at, game_snapshot, match_snapshot, target, mode)\n\
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            save_id,
            save.version,
            save.saved_at,
            save.game_snapshot,
            save.match_snapshot,
            save.target,
            save.mode
        ],
    )?;
    insert_settings(conn, "save_settings", save_id, &save.settings)?;
    let extras = &save.extras;
    let (roll_white, roll_black) = pair_columns(extras.last_roll);
    conn.execute(
        "INSERT INTO save_extras (
             save_id, turn_no, move_count, game_number, seed_base, seed_cursor,
             last_roll_white, last_roll_black, dice_nonce, game_over_reason, fixture,
             white_name, black_name, white_profile_id, black_profile_id, black_bot_id
         ) VALUES (
             ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11,
             ?12, ?13, ?14, ?15, ?16
         )",
        params![
            save_id,
            extras.turn_no,
            extras.move_count,
            extras.game_number,
            extras.seed_base,
            extras.seed_cursor,
            roll_white,
            roll_black,
            extras.dice_nonce,
            extras.game_over_reason,
            extras.fixture,
            extras.white_name,
            extras.black_name,
            extras.white_profile_id,
            extras.black_profile_id,
            extras.black_bot_id
        ],
    )?;

    for (seq, record) in save.history.iter().enumerate() {
        match record {
            HistoryRecord::Turn {
                no,
                player,
                dice,
                tokens,
                opening,
                note,
            } => {
                let (die_white, die_black) = pair_columns(*dice);
                conn.execute(
                    "INSERT INTO save_history (
                         save_id, seq, kind, turn_no, player, dice_white, dice_black,
                         opening, note, event_text, event_tone, event_player
                     ) VALUES (?1, ?2, 'turn', ?3, ?4, ?5, ?6, ?7, ?8, NULL, NULL, NULL)",
                    params![save_id, seq as i64, no, player, die_white, die_black, opening, note],
                )?;
                for (index, token) in tokens.iter().enumerate() {
                    conn.execute(
                        "INSERT INTO save_history_tokens (save_id, seq, token_index, token)\n\
                         VALUES (?1, ?2, ?3, ?4)",
                        params![save_id, seq as i64, index as i64, token],
                    )?;
                }
            }
            HistoryRecord::Event { text, tone, player } => {
                conn.execute(
                    "INSERT INTO save_history (
                         save_id, seq, kind, turn_no, player, dice_white, dice_black,
                         opening, note, event_text, event_tone, event_player
                     ) VALUES (?1, ?2, 'event', NULL, NULL, NULL, NULL, NULL, NULL, ?3, ?4, ?5)",
                    params![save_id, seq as i64, text, tone, player],
                )?;
            }
        }
    }
    Ok(())
}

fn insert_settings(
    conn: &Connection,
    table: &str,
    save_id: &str,
    settings: &Settings,
) -> Result<(), StorageError> {
    // `table` is one of two compile-time constants, never user input.
    let sql = format!(
        "INSERT INTO {table} (save_id, shadows, tone_mapping, camera, highlights, sound, dice_animation)\n\
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
    );
    conn.execute(
        &sql,
        params![
            save_id,
            settings.shadows,
            settings.tone_mapping,
            settings.camera,
            settings.highlights,
            settings.sound,
            settings.dice_animation
        ],
    )?;
    Ok(())
}

fn pair_columns(pair: Option<[i64; 2]>) -> (Option<i64>, Option<i64>) {
    match pair {
        Some([first, second]) => (Some(first), Some(second)),
        None => (None, None),
    }
}

fn table_save_id(table_id: &str) -> String {
    format!("table:{table_id}")
}

// ---------------------------------------------------------------- read logic

fn load_profiles(conn: &Connection) -> Result<Option<ProfilesStore>, StorageError> {
    let state = conn
        .query_row(
            "SELECT active_profile_id, active_opponent_id FROM profile_state WHERE id = 1",
            [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    let Some((active_profile_id, active_opponent_id)) = state else {
        return Ok(None);
    };

    let mut profile_stmt =
        conn.prepare("SELECT id, name, created_at FROM profiles ORDER BY position, id")?;
    let profiles = profile_stmt
        .query_map([], |row| {
            Ok(LocalProfile {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(profile_stmt);

    let mut opponent_stmt =
        conn.prepare("SELECT id, name, created_at FROM opponents ORDER BY position, id")?;
    let opponents = opponent_stmt
        .query_map([], |row| {
            Ok(ComputerOpponent {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    Ok(Some(ProfilesStore {
        version: 1,
        profiles,
        opponents,
        active_profile_id,
        active_opponent_id,
    }))
}

fn load_settings(conn: &Connection) -> Result<Option<Settings>, StorageError> {
    let settings = conn
        .query_row(
            "SELECT shadows, tone_mapping, camera, highlights, sound, dice_animation\n\
             FROM settings WHERE id = 1",
            [],
            read_settings,
        )
        .optional()?;
    Ok(settings)
}

fn read_settings(row: &rusqlite::Row<'_>) -> rusqlite::Result<Settings> {
    Ok(Settings {
        shadows: row.get(0)?,
        tone_mapping: row.get(1)?,
        camera: row.get(2)?,
        highlights: row.get(3)?,
        sound: row.get(4)?,
        dice_animation: row.get(5)?,
    })
}

fn load_tables(conn: &Connection) -> Result<Option<TablesStore>, StorageError> {
    let active = conn
        .query_row(
            "SELECT active_table_id FROM tables_state WHERE id = 1",
            [],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()?;
    let Some(active_table_id) = active else {
        return Ok(None);
    };

    let mut stmt = conn.prepare(
        "SELECT id, created_at, updated_at, mode, target, white_name, black_name,
                white_profile_id, black_profile_id, black_bot_id,
                score_white, score_black, phase, to_move, game_number, match_over,
                match_winner, fixture, saved_at
         FROM saved_tables ORDER BY position, id",
    )?;
    let rows = stmt
        .query_map([], |row| {
            Ok(TableRow {
                id: row.get(0)?,
                created_at: row.get(1)?,
                updated_at: row.get(2)?,
                mode: row.get(3)?,
                target: row.get(4)?,
                white_name: row.get(5)?,
                black_name: row.get(6)?,
                white_profile_id: row.get(7)?,
                black_profile_id: row.get(8)?,
                black_bot_id: row.get(9)?,
                score_white: row.get(10)?,
                score_black: row.get(11)?,
                phase: row.get(12)?,
                to_move: row.get(13)?,
                game_number: row.get(14)?,
                match_over: row.get(15)?,
                match_winner: row.get(16)?,
                fixture: row.get(17)?,
                saved_at: row.get(18)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);

    let mut tables = Vec::with_capacity(rows.len());
    for row in rows {
        let save_id = table_save_id(&row.id);
        let save = load_save(conn, &save_id)?
            .ok_or_else(|| StorageError::Corrupt(format!("table {} has no save", row.id)))?;
        tables.push(TableRecord {
            id: row.id,
            created_at: row.created_at,
            updated_at: row.updated_at,
            mode: row.mode,
            target: row.target,
            white_name: row.white_name,
            black_name: row.black_name,
            white_profile_id: row.white_profile_id,
            black_profile_id: row.black_profile_id,
            black_bot_id: row.black_bot_id,
            summary: TableSummary {
                score: [row.score_white, row.score_black],
                phase: row.phase,
                to_move: row.to_move,
                game_number: row.game_number,
                match_over: row.match_over,
                match_winner: row.match_winner,
                fixture: row.fixture,
                saved_at: row.saved_at,
            },
            save,
        });
    }

    Ok(Some(TablesStore {
        version: 1,
        active_table_id,
        tables,
    }))
}

fn load_results(conn: &Connection) -> Result<Option<ResultsStore>, StorageError> {
    let present: i64 = conn.query_row(
        "SELECT count(*) FROM results_state WHERE id = 1",
        [],
        |row| row.get(0),
    )?;
    if present == 0 {
        return Ok(None);
    }

    let mut stmt = conn.prepare(
        "SELECT id, table_id, game_key, game_number, at, mode, target, fixture,
                winner, points, cube_value, kind, score_white, score_black,
                match_over, match_winner
         FROM results ORDER BY position, id",
    )?;
    let rows = stmt
        .query_map([], |row| {
            Ok(ResultRow {
                id: row.get(0)?,
                table_id: row.get(1)?,
                game_key: row.get(2)?,
                game_number: row.get(3)?,
                at: row.get(4)?,
                mode: row.get(5)?,
                target: row.get(6)?,
                fixture: row.get(7)?,
                winner: row.get(8)?,
                points: row.get(9)?,
                cube_value: row.get(10)?,
                kind: row.get(11)?,
                score_white: row.get(12)?,
                score_black: row.get(13)?,
                match_over: row.get(14)?,
                match_winner: row.get(15)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);

    let mut results = Vec::with_capacity(rows.len());
    for row in rows {
        let white = load_result_side(conn, &row.id, "white")?
            .ok_or_else(|| StorageError::Corrupt(format!("result {} has no white side", row.id)))?;
        let black = load_result_side(conn, &row.id, "black")?
            .ok_or_else(|| StorageError::Corrupt(format!("result {} has no black side", row.id)))?;
        results.push(GameResultRecord {
            id: row.id,
            table_id: row.table_id,
            game_key: row.game_key,
            game_number: row.game_number,
            at: row.at,
            mode: row.mode,
            target: row.target,
            fixture: row.fixture,
            white,
            black,
            winner: row.winner,
            points: row.points,
            cube_value: row.cube_value,
            kind: row.kind,
            score_after: [row.score_white, row.score_black],
            match_over: row.match_over,
            match_winner: row.match_winner,
        });
    }

    Ok(Some(ResultsStore {
        version: 1,
        results,
    }))
}

fn load_result_side(
    conn: &Connection,
    result_id: &str,
    color: &str,
) -> Result<Option<ResultSide>, StorageError> {
    let side = conn
        .query_row(
            "SELECT name, kind, profile_id, bot_id FROM result_sides\n\
             WHERE result_id = ?1 AND color = ?2",
            params![result_id, color],
            |row| {
                Ok(ResultSide {
                    name: row.get(0)?,
                    kind: row.get(1)?,
                    profile_id: row.get(2)?,
                    bot_id: row.get(3)?,
                })
            },
        )
        .optional()?;
    Ok(side)
}

fn load_save(conn: &Connection, save_id: &str) -> Result<Option<SaveFile>, StorageError> {
    let save = conn
        .query_row(
            "SELECT version, saved_at, game_snapshot, match_snapshot, target, mode\n\
             FROM saves WHERE id = ?1",
            [save_id],
            |row| {
                Ok(SaveCore {
                    version: row.get(0)?,
                    saved_at: row.get(1)?,
                    game_snapshot: row.get(2)?,
                    match_snapshot: row.get(3)?,
                    target: row.get(4)?,
                    mode: row.get(5)?,
                })
            },
        )
        .optional()?;
    let Some(core) = save else {
        return Ok(None);
    };

    let settings = conn
        .query_row(
            "SELECT shadows, tone_mapping, camera, highlights, sound, dice_animation\n\
             FROM save_settings WHERE save_id = ?1",
            [save_id],
            read_settings,
        )
        .optional()?
        .ok_or_else(|| StorageError::Corrupt(format!("save {save_id} has no settings")))?;

    let extras = conn
        .query_row(
            "SELECT turn_no, move_count, game_number, seed_base, seed_cursor,
                    last_roll_white, last_roll_black, dice_nonce, game_over_reason,
                    fixture, white_name, black_name, white_profile_id,
                    black_profile_id, black_bot_id
             FROM save_extras WHERE save_id = ?1",
            [save_id],
            |row| {
                Ok(SaveExtras {
                    turn_no: row.get(0)?,
                    move_count: row.get(1)?,
                    game_number: row.get(2)?,
                    seed_base: row.get(3)?,
                    seed_cursor: row.get(4)?,
                    last_roll: pair_value(row.get(5)?, row.get(6)?),
                    dice_nonce: row.get(7)?,
                    game_over_reason: row.get(8)?,
                    fixture: row.get(9)?,
                    white_name: row.get(10)?,
                    black_name: row.get(11)?,
                    white_profile_id: row.get(12)?,
                    black_profile_id: row.get(13)?,
                    black_bot_id: row.get(14)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| StorageError::Corrupt(format!("save {save_id} has no extras")))?;

    Ok(Some(SaveFile {
        version: core.version,
        saved_at: core.saved_at,
        game_snapshot: core.game_snapshot,
        match_snapshot: core.match_snapshot,
        target: core.target,
        mode: core.mode,
        history: load_history(conn, save_id)?,
        settings,
        extras,
    }))
}

struct HistoryRow {
    seq: i64,
    kind: String,
    turn_no: Option<i64>,
    player: Option<String>,
    dice_white: Option<i64>,
    dice_black: Option<i64>,
    opening: Option<bool>,
    note: Option<String>,
    event_text: Option<String>,
    event_tone: Option<String>,
    event_player: Option<String>,
}

fn load_history(conn: &Connection, save_id: &str) -> Result<Vec<HistoryRecord>, StorageError> {
    let mut stmt = conn.prepare(
        "SELECT seq, kind, turn_no, player, dice_white, dice_black, opening, note,
                event_text, event_tone, event_player
         FROM save_history WHERE save_id = ?1 ORDER BY seq",
    )?;
    let rows = stmt
        .query_map([save_id], |row| {
            Ok(HistoryRow {
                seq: row.get(0)?,
                kind: row.get(1)?,
                turn_no: row.get(2)?,
                player: row.get(3)?,
                dice_white: row.get(4)?,
                dice_black: row.get(5)?,
                opening: row.get(6)?,
                note: row.get(7)?,
                event_text: row.get(8)?,
                event_tone: row.get(9)?,
                event_player: row.get(10)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);

    let mut history = Vec::with_capacity(rows.len());
    for row in rows {
        match row.kind.as_str() {
            "turn" => {
                let no = row.turn_no.ok_or_else(|| {
                    StorageError::Corrupt(format!(
                        "history {} of {save_id} has no turn number",
                        row.seq
                    ))
                })?;
                let player = row.player.ok_or_else(|| {
                    StorageError::Corrupt(format!("history {} of {save_id} has no player", row.seq))
                })?;
                history.push(HistoryRecord::Turn {
                    no,
                    player,
                    dice: pair_value(row.dice_white, row.dice_black),
                    tokens: load_tokens(conn, save_id, row.seq)?,
                    opening: row.opening.unwrap_or(false),
                    note: row.note,
                });
            }
            "event" => {
                let text = row.event_text.ok_or_else(|| {
                    StorageError::Corrupt(format!(
                        "history {} of {save_id} has no event text",
                        row.seq
                    ))
                })?;
                let tone = row.event_tone.ok_or_else(|| {
                    StorageError::Corrupt(format!(
                        "history {} of {save_id} has no event tone",
                        row.seq
                    ))
                })?;
                history.push(HistoryRecord::Event {
                    text,
                    tone,
                    player: row.event_player,
                });
            }
            other => {
                return Err(StorageError::Corrupt(format!(
                    "history {} of {save_id} has unknown kind {other}",
                    row.seq
                )));
            }
        }
    }
    Ok(history)
}

fn load_tokens(conn: &Connection, save_id: &str, seq: i64) -> Result<Vec<String>, StorageError> {
    let mut stmt = conn.prepare(
        "SELECT token FROM save_history_tokens\n\
         WHERE save_id = ?1 AND seq = ?2 ORDER BY token_index",
    )?;
    let tokens = stmt
        .query_map(params![save_id, seq], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(tokens)
}

fn pair_value(first: Option<i64>, second: Option<i64>) -> Option<[i64; 2]> {
    match (first, second) {
        (Some(first), Some(second)) => Some([first, second]),
        _ => None,
    }
}

// ------------------------------------------------------------- DTO documents

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfilesStore {
    version: i64,
    profiles: Vec<LocalProfile>,
    opponents: Vec<ComputerOpponent>,
    active_profile_id: String,
    active_opponent_id: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalProfile {
    id: String,
    name: String,
    created_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ComputerOpponent {
    id: String,
    name: String,
    created_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    shadows: bool,
    tone_mapping: bool,
    camera: String,
    highlights: bool,
    sound: bool,
    dice_animation: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TablesStore {
    version: i64,
    active_table_id: Option<String>,
    tables: Vec<TableRecord>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TableRecord {
    id: String,
    created_at: i64,
    updated_at: i64,
    mode: String,
    target: i64,
    white_name: String,
    black_name: String,
    white_profile_id: Option<String>,
    black_profile_id: Option<String>,
    black_bot_id: Option<String>,
    summary: TableSummary,
    save: SaveFile,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TableSummary {
    score: [i64; 2],
    phase: String,
    to_move: String,
    game_number: i64,
    match_over: bool,
    match_winner: Option<String>,
    fixture: Option<String>,
    saved_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveFile {
    version: i64,
    saved_at: i64,
    game_snapshot: String,
    match_snapshot: String,
    target: i64,
    mode: String,
    history: Vec<HistoryRecord>,
    settings: Settings,
    extras: SaveExtras,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveExtras {
    turn_no: i64,
    move_count: i64,
    game_number: i64,
    seed_base: String,
    seed_cursor: i64,
    last_roll: Option<[i64; 2]>,
    dice_nonce: i64,
    game_over_reason: Option<String>,
    fixture: Option<String>,
    white_name: String,
    black_name: String,
    white_profile_id: Option<String>,
    black_profile_id: Option<String>,
    black_bot_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind")]
enum HistoryRecord {
    #[serde(rename = "turn")]
    Turn {
        no: i64,
        player: String,
        #[serde(default)]
        dice: Option<[i64; 2]>,
        tokens: Vec<String>,
        opening: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        note: Option<String>,
    },
    #[serde(rename = "event")]
    Event {
        text: String,
        tone: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        player: Option<String>,
    },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResultsStore {
    version: i64,
    results: Vec<GameResultRecord>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GameResultRecord {
    id: String,
    table_id: String,
    game_key: String,
    game_number: i64,
    at: i64,
    mode: String,
    target: i64,
    fixture: Option<String>,
    white: ResultSide,
    black: ResultSide,
    winner: String,
    points: i64,
    cube_value: i64,
    kind: String,
    score_after: [i64; 2],
    match_over: bool,
    match_winner: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResultSide {
    name: String,
    kind: String,
    profile_id: Option<String>,
    bot_id: Option<String>,
}

struct SaveCore {
    version: i64,
    saved_at: i64,
    game_snapshot: String,
    match_snapshot: String,
    target: i64,
    mode: String,
}

struct TableRow {
    id: String,
    created_at: i64,
    updated_at: i64,
    mode: String,
    target: i64,
    white_name: String,
    black_name: String,
    white_profile_id: Option<String>,
    black_profile_id: Option<String>,
    black_bot_id: Option<String>,
    score_white: i64,
    score_black: i64,
    phase: String,
    to_move: String,
    game_number: i64,
    match_over: bool,
    match_winner: Option<String>,
    fixture: Option<String>,
    saved_at: i64,
}

struct ResultRow {
    id: String,
    table_id: String,
    game_key: String,
    game_number: i64,
    at: i64,
    mode: String,
    target: i64,
    fixture: Option<String>,
    winner: String,
    points: i64,
    cube_value: i64,
    kind: String,
    score_white: i64,
    score_black: i64,
    match_over: bool,
    match_winner: Option<String>,
}

fn parse_canonical(key: &str, value: &str) -> Option<Canonical> {
    match key {
        PROFILES_KEY => {
            let store: ProfilesStore = serde_json::from_str(value).ok()?;
            if store.version != 1
                || !all_unique(store.profiles.iter().map(|profile| profile.id.as_str()))
                || !all_unique(store.opponents.iter().map(|opponent| opponent.id.as_str()))
            {
                return None;
            }
            Some(Canonical::Profiles(store))
        }
        SETTINGS_KEY => {
            let settings: Settings = serde_json::from_str(value).ok()?;
            Some(Canonical::Settings(settings))
        }
        TABLES_KEY => {
            let store: TablesStore = serde_json::from_str(value).ok()?;
            if store.version != 1 || !all_unique(store.tables.iter().map(|table| table.id.as_str()))
            {
                return None;
            }
            Some(Canonical::Tables(store))
        }
        RESULTS_KEY => {
            let store: ResultsStore = serde_json::from_str(value).ok()?;
            if store.version != 1
                || !all_unique(store.results.iter().map(|result| result.id.as_str()))
            {
                return None;
            }
            Some(Canonical::Results(store))
        }
        SAVE_KEY => {
            let save: SaveFile = serde_json::from_str(value).ok()?;
            if save.version != 1 {
                return None;
            }
            Some(Canonical::Save(Box::new(save)))
        }
        _ => None,
    }
}

fn all_unique<'a>(ids: impl Iterator<Item = &'a str>) -> bool {
    let mut seen = HashSet::new();
    ids.into_iter().all(|id| !id.is_empty() && seen.insert(id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn memory() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate(&mut conn).unwrap();
        conn
    }

    fn temp_db_path() -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "tabula-storage-{}-{nanos}.sqlite3",
            std::process::id()
        ))
    }

    fn settings_json() -> Value {
        json!({
            "shadows": false,
            "toneMapping": true,
            "camera": "top",
            "highlights": true,
            "sound": false,
            "diceAnimation": true
        })
    }

    fn save_json() -> Value {
        json!({
            "version": 1,
            "savedAt": 1700000000000i64,
            "gameSnapshot": "game-op-log",
            "matchSnapshot": "match-op-log",
            "target": 7,
            "mode": "computer",
            "history": [
                {
                    "kind": "turn",
                    "no": 1,
                    "player": "white",
                    "dice": [3, 5],
                    "tokens": ["13/8", "8/3"],
                    "opening": false,
                    "note": "Opening roll"
                },
                {
                    "kind": "turn",
                    "no": 2,
                    "player": "black",
                    "dice": null,
                    "tokens": [],
                    "opening": false
                },
                {
                    "kind": "event",
                    "text": "White doubles",
                    "tone": "cube",
                    "player": "white"
                },
                {
                    "kind": "event",
                    "text": "Game over",
                    "tone": "game"
                }
            ],
            "settings": settings_json(),
            "extras": {
                "turnNo": 3,
                "moveCount": 4,
                "gameNumber": 2,
                "seedBase": "18446744073709551615",
                "seedCursor": 1,
                "lastRoll": [6, 1],
                "diceNonce": 9,
                "gameOverReason": "bear-off",
                "fixture": null,
                "whiteName": "Elena V.",
                "blackName": "Computer",
                "whiteProfileId": "profile-elena",
                "blackProfileId": null,
                "blackBotId": "opponent-computer"
            }
        })
    }

    fn profiles_json() -> Value {
        json!({
            "version": 1,
            "profiles": [
                { "id": "profile-elena", "name": "Elena V.", "createdAt": 0 },
                { "id": "profile-marcus", "name": "Marcus K.", "createdAt": 10 }
            ],
            "opponents": [
                { "id": "opponent-computer", "name": "Computer", "createdAt": 0 }
            ],
            "activeProfileId": "profile-elena",
            "activeOpponentId": "opponent-computer"
        })
    }

    fn tables_json() -> Value {
        json!({
            "version": 1,
            "activeTableId": "table-1",
            "tables": [
                {
                    "id": "table-1",
                    "createdAt": 100,
                    "updatedAt": 200,
                    "mode": "computer",
                    "target": 7,
                    "whiteName": "Elena V.",
                    "blackName": "Computer",
                    "whiteProfileId": "profile-elena",
                    "blackProfileId": null,
                    "blackBotId": "opponent-computer",
                    "summary": {
                        "score": [2, 1],
                        "phase": "preroll",
                        "toMove": "white",
                        "gameNumber": 2,
                        "matchOver": false,
                        "matchWinner": null,
                        "fixture": null,
                        "savedAt": 1700000000000i64
                    },
                    "save": save_json()
                }
            ]
        })
    }

    fn results_json() -> Value {
        json!({
            "version": 1,
            "results": [
                {
                    "id": "table-1:0",
                    "tableId": "table-1",
                    "gameKey": "1",
                    "gameNumber": 1,
                    "at": 1700000000000i64,
                    "mode": "computer",
                    "target": 7,
                    "fixture": null,
                    "white": {
                        "name": "Elena V.",
                        "kind": "local",
                        "profileId": "profile-elena",
                        "botId": null
                    },
                    "black": {
                        "name": "Computer",
                        "kind": "bot",
                        "profileId": null,
                        "botId": "opponent-computer"
                    },
                    "winner": "white",
                    "points": 2,
                    "cubeValue": 2,
                    "kind": "single",
                    "scoreAfter": [2, 1],
                    "matchOver": false,
                    "matchWinner": null
                }
            ]
        })
    }

    fn set_json(conn: &mut Connection, key: &str, value: &Value) {
        set(conn, key, &value.to_string()).unwrap();
    }

    fn snapshot_json(conn: &Connection, key: &str) -> Option<Value> {
        snapshot(conn)
            .unwrap()
            .get(key)
            .map(|text| serde_json::from_str(text).unwrap())
    }

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .unwrap()
    }

    #[test]
    fn round_trips_every_store_through_normalized_tables() {
        let mut conn = memory();
        for (key, value) in [
            (PROFILES_KEY, profiles_json()),
            (SETTINGS_KEY, settings_json()),
            (TABLES_KEY, tables_json()),
            (RESULTS_KEY, results_json()),
            (SAVE_KEY, save_json()),
        ] {
            set_json(&mut conn, key, &value);
        }

        assert_eq!(snapshot_json(&conn, PROFILES_KEY).unwrap(), profiles_json());
        assert_eq!(snapshot_json(&conn, SETTINGS_KEY).unwrap(), settings_json());
        assert_eq!(snapshot_json(&conn, TABLES_KEY).unwrap(), tables_json());
        assert_eq!(snapshot_json(&conn, RESULTS_KEY).unwrap(), results_json());
        assert_eq!(snapshot_json(&conn, SAVE_KEY).unwrap(), save_json());

        assert_eq!(count(&conn, "profiles"), 2);
        assert_eq!(count(&conn, "opponents"), 1);
        assert_eq!(count(&conn, "profile_state"), 1);
        assert_eq!(count(&conn, "settings"), 1);
        assert_eq!(count(&conn, "saved_tables"), 1);
        assert_eq!(count(&conn, "saves"), 2); // one table save + the legacy single save
        assert_eq!(count(&conn, "save_settings"), 2);
        assert_eq!(count(&conn, "save_extras"), 2);
        assert_eq!(count(&conn, "save_history"), 8); // four records per save
        assert_eq!(count(&conn, "save_history_tokens"), 4); // two tokens per save
        assert_eq!(count(&conn, "results"), 1);
        assert_eq!(count(&conn, "result_sides"), 2);
        assert_eq!(count(&conn, "tables_state"), 1);
        assert_eq!(count(&conn, "results_state"), 1);

        let old_table: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'storage_entries'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(old_table, 0);
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
    }

    #[test]
    fn normalizes_entities_into_columns_not_json_blobs() {
        let mut conn = memory();
        set_json(&mut conn, PROFILES_KEY, &profiles_json());
        set_json(&mut conn, TABLES_KEY, &tables_json());
        set_json(&mut conn, RESULTS_KEY, &results_json());

        let name: String = conn
            .query_row(
                "SELECT name FROM profiles WHERE id = 'profile-elena'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(name, "Elena V.");

        let summary: (i64, i64, String) = conn
            .query_row(
                "SELECT score_white, score_black, phase FROM saved_tables WHERE id = 'table-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(summary, (2, 1, "preroll".to_string()));

        let side: (String, Option<String>) = conn
            .query_row(
                "SELECT name, bot_id FROM result_sides WHERE result_id = 'table-1:0' AND color = 'black'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(
            side,
            (
                "Computer".to_string(),
                Some("opponent-computer".to_string())
            )
        );

        let token: String = conn
            .query_row(
                "SELECT token FROM save_history_tokens WHERE save_id = 'table:table-1' AND seq = 0 AND token_index = 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(token, "8/3");
    }

    #[test]
    fn migrates_the_v1_key_value_schema() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE storage_entries (
                 key TEXT PRIMARY KEY NOT NULL CHECK (key <> ''),
                 value TEXT NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             PRAGMA user_version = 1;",
        )
        .unwrap();
        for (key, value) in [
            (PROFILES_KEY, profiles_json().to_string()),
            (SETTINGS_KEY, settings_json().to_string()),
            (TABLES_KEY, tables_json().to_string()),
            (RESULTS_KEY, results_json().to_string()),
            (SAVE_KEY, save_json().to_string()),
            ("tavla3d.profiles.v1", "legacy-profile-doc".to_string()),
            ("tabula.unknown.v1", "future-doc".to_string()),
        ] {
            conn.execute(
                "INSERT INTO storage_entries (key, value, updated_at) VALUES (?1, ?2, 0)",
                params![key, value],
            )
            .unwrap();
        }

        migrate(&mut conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);

        assert_eq!(snapshot_json(&conn, PROFILES_KEY).unwrap(), profiles_json());
        assert_eq!(snapshot_json(&conn, TABLES_KEY).unwrap(), tables_json());
        assert_eq!(
            snapshot(&conn)
                .unwrap()
                .get("tavla3d.profiles.v1")
                .map(String::as_str),
            Some("legacy-profile-doc")
        );
        assert_eq!(
            snapshot(&conn)
                .unwrap()
                .get("tabula.unknown.v1")
                .map(String::as_str),
            Some("future-doc")
        );
        let old_table: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'storage_entries'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(old_table, 0);
        assert_eq!(count(&conn, "saved_tables"), 1);
        assert_eq!(count(&conn, "saves"), 2);
    }

    #[test]
    fn malformed_canonical_data_falls_back_to_raw_until_repaired() {
        let mut conn = memory();
        set(&mut conn, PROFILES_KEY, "not json").unwrap();
        assert_eq!(
            snapshot(&conn)
                .unwrap()
                .get(PROFILES_KEY)
                .map(String::as_str),
            Some("not json")
        );
        assert_eq!(count(&conn, "fallback_documents"), 1);
        assert_eq!(count(&conn, "profiles"), 0);
        assert_eq!(count(&conn, "profile_state"), 0);

        // A valid rewrite replaces the fallback and normalizes the store.
        set_json(&mut conn, PROFILES_KEY, &profiles_json());
        assert_eq!(snapshot_json(&conn, PROFILES_KEY).unwrap(), profiles_json());
        assert_eq!(count(&conn, "fallback_documents"), 0);
        assert_eq!(count(&conn, "profiles"), 2);
    }

    #[test]
    fn removes_only_the_selected_store_and_its_children() {
        let mut conn = memory();
        set_json(&mut conn, PROFILES_KEY, &profiles_json());
        set_json(&mut conn, TABLES_KEY, &tables_json());
        set_json(&mut conn, RESULTS_KEY, &results_json());
        set_json(&mut conn, SAVE_KEY, &save_json());
        set(&mut conn, "tavla3d.save.v1", "legacy-doc").unwrap();

        remove(&mut conn, TABLES_KEY).unwrap();
        let after_tables = snapshot(&conn).unwrap();
        assert!(!after_tables.contains_key(TABLES_KEY));
        assert!(after_tables.contains_key(SAVE_KEY));
        assert!(after_tables.contains_key(PROFILES_KEY));
        assert_eq!(count(&conn, "saved_tables"), 0);
        assert_eq!(count(&conn, "saves"), 1); // legacy save remains
        assert_eq!(count(&conn, "tables_state"), 0);

        remove(&mut conn, SAVE_KEY).unwrap();
        assert!(!snapshot(&conn).unwrap().contains_key(SAVE_KEY));
        assert_eq!(count(&conn, "saves"), 0);
        assert_eq!(count(&conn, "save_history"), 0);
        assert_eq!(count(&conn, "save_history_tokens"), 0);

        remove(&mut conn, "tavla3d.save.v1").unwrap();
        assert!(!snapshot(&conn).unwrap().contains_key("tavla3d.save.v1"));

        remove(&mut conn, RESULTS_KEY).unwrap();
        assert!(!snapshot(&conn).unwrap().contains_key(RESULTS_KEY));
        assert_eq!(count(&conn, "results"), 0);
        assert_eq!(count(&conn, "result_sides"), 0);
        assert_eq!(count(&conn, "results_state"), 0);
    }

    #[test]
    fn data_survives_close_and_reopen() {
        let path = temp_db_path();
        {
            let mut conn = open(&path).unwrap();
            set_json(&mut conn, PROFILES_KEY, &profiles_json());
            set_json(&mut conn, TABLES_KEY, &tables_json());
            set_json(&mut conn, RESULTS_KEY, &results_json());
        }
        {
            let conn = open(&path).unwrap();
            assert_eq!(snapshot_json(&conn, PROFILES_KEY).unwrap(), profiles_json());
            assert_eq!(snapshot_json(&conn, TABLES_KEY).unwrap(), tables_json());
            assert_eq!(snapshot_json(&conn, RESULTS_KEY).unwrap(), results_json());
            let version: i64 = conn
                .query_row("PRAGMA user_version", [], |row| row.get(0))
                .unwrap();
            assert_eq!(version, SCHEMA_VERSION);
        }
        let mut wal = path.as_os_str().to_os_string();
        wal.push("-wal");
        let mut shm = path.as_os_str().to_os_string();
        shm.push("-shm");
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(PathBuf::from(wal));
        let _ = fs::remove_file(PathBuf::from(shm));
    }
}
