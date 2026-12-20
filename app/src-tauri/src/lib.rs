//! # bg-tauri — Tauri 2 shell
//!
//! The desktop shell owns no game logic. It exposes the native PRNG over IPC
//! so the frontend can verify that the wasm module and the native build agree
//! (single-execution-path smoke test), and it persists the frontend's local
//! stores in SQLite on Linux. The web build continues to use `localStorage`.
#![forbid(unsafe_code)]

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use rusqlite::Connection;
use tauri::{AppHandle, Manager, State};

mod storage;

/// Upper bound on values returned per IPC call (mirrors the bg-wasm cap).
const MAX_VALUES: u32 = 1_000_000;

/// Native PRNG over IPC: first `count` f64 values in `[0, 1)` for `seed`.
///
/// The `#[tauri::command]` wrapper stays private; tests and future callers
/// use [`prng_values_impl`] so the macro-generated command symbol never
/// collides with the public API surface.
pub fn prng_values_impl(seed: u64, count: u32) -> Vec<f64> {
    bg_core::rng::first_f64_values(seed, count.min(MAX_VALUES))
}

#[tauri::command]
fn prng_values(seed: u64, count: u32) -> Vec<f64> {
    prng_values_impl(seed, count)
}

/// Managed SQLite connection, or the reason opening it failed so the UI can
/// show a local-data boot error instead of a silently empty app.
enum StorageState {
    Ready(Mutex<Connection>),
    Failed(String),
}

impl StorageState {
    fn with_conn<T>(
        &self,
        run: impl FnOnce(&mut Connection) -> Result<T, storage::StorageError>,
    ) -> Result<T, String> {
        match self {
            StorageState::Ready(conn) => {
                let mut conn = conn
                    .lock()
                    .map_err(|_| "local database lock is poisoned".to_string())?;
                run(&mut conn).map_err(|error| error.to_string())
            }
            StorageState::Failed(message) => Err(message.clone()),
        }
    }
}

/// Resolve the per-app data directory and open `tabula.sqlite3` inside it.
fn open_app_storage(app: &AppHandle) -> Result<Connection, String> {
    let dir: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("could not resolve the app data directory: {error}"))?;
    fs::create_dir_all(&dir)
        .map_err(|error| format!("could not create {}: {error}", dir.display()))?;
    let path = dir.join(storage::DB_FILENAME);
    let conn = storage::open(&path)
        .map_err(|error| format!("could not open {}: {error}", path.display()))?;
    Ok(conn)
}

#[tauri::command]
fn storage_snapshot(state: State<'_, StorageState>) -> Result<BTreeMap<String, String>, String> {
    state.with_conn(|conn| storage::snapshot(conn))
}

#[tauri::command]
fn storage_set(state: State<'_, StorageState>, key: String, value: String) -> Result<(), String> {
    state.with_conn(|conn| storage::set(conn, &key, &value))
}

#[tauri::command]
fn storage_remove(state: State<'_, StorageState>, key: String) -> Result<(), String> {
    state.with_conn(|conn| storage::remove(conn, &key))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let state = match open_app_storage(app.handle()) {
                Ok(conn) => StorageState::Ready(Mutex::new(conn)),
                Err(message) => StorageState::Failed(message),
            };
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            prng_values,
            storage_snapshot,
            storage_set,
            storage_remove
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
