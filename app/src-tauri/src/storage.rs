//! SQLite backing for the Tauri shell's local key/value stores.
//!
//! The web app keeps using `localStorage` through the same storage-adapter seam;
//! only the native shell talks to SQLite.
//! Domain modules keep storing JSON documents under stable keys, so the native
//! store is one `storage_entries` table rather than a second schema for game
//! data. A `user_version` pragma makes future schema changes explicit.
#![forbid(unsafe_code)]

use std::collections::BTreeMap;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection};

/// Filename inside Tauri's per-app data directory.
pub const DB_FILENAME: &str = "tabula.sqlite3";

/// Bump alongside a new migration step in [`migrate`].
const SCHEMA_VERSION: i64 = 1;

/// Open (or create) the database, enable WAL, and apply pending migrations.
pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let mut conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;\n\
         PRAGMA synchronous = NORMAL;\n\
         PRAGMA busy_timeout = 5000;",
    )?;
    migrate(&mut conn)?;
    Ok(conn)
}

/// Apply schema migrations in order. Idempotent: a current database is untouched.
pub fn migrate(conn: &mut Connection) -> rusqlite::Result<()> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version < SCHEMA_VERSION {
        let tx = conn.transaction()?;
        tx.execute_batch(
            "CREATE TABLE storage_entries (\n\
                 key TEXT PRIMARY KEY NOT NULL CHECK (key <> ''),\n\
                 value TEXT NOT NULL,\n\
                 updated_at INTEGER NOT NULL\n\
             );",
        )?;
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        tx.commit()?;
    }
    Ok(())
}

/// Every stored entry, ordered by key. Returned as a JSON object to the UI.
pub fn snapshot(conn: &Connection) -> rusqlite::Result<BTreeMap<String, String>> {
    let mut stmt = conn.prepare("SELECT key, value FROM storage_entries ORDER BY key")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut out = BTreeMap::new();
    for row in rows {
        let (key, value) = row?;
        out.insert(key, value);
    }
    Ok(out)
}

/// Insert or replace one key.
pub fn set(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0);
    conn.execute(
        "INSERT INTO storage_entries (key, value, updated_at) VALUES (?1, ?2, ?3)\n\
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now],
    )?;
    Ok(())
}

/// Delete one key; deleting a missing key is a no-op.
pub fn remove(conn: &Connection, key: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM storage_entries WHERE key = ?1", params![key])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn memory() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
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

    #[test]
    fn stores_reads_updates_and_removes_entries() {
        let conn = memory();
        assert!(snapshot(&conn).unwrap().is_empty());

        set(&conn, "tabula.settings.v1", r#"{"sound":true}"#).unwrap();
        set(&conn, "tabula.profiles.v1", "{}").unwrap();
        assert_eq!(
            snapshot(&conn)
                .unwrap()
                .get("tabula.settings.v1")
                .map(String::as_str),
            Some(r#"{"sound":true}"#)
        );

        set(&conn, "tabula.settings.v1", r#"{"sound":false}"#).unwrap();
        assert_eq!(
            snapshot(&conn)
                .unwrap()
                .get("tabula.settings.v1")
                .map(String::as_str),
            Some(r#"{"sound":false}"#)
        );

        remove(&conn, "tabula.profiles.v1").unwrap();
        remove(&conn, "tabula.profiles.v1").unwrap();
        let entries = snapshot(&conn).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(!entries.contains_key("tabula.profiles.v1"));
    }

    #[test]
    fn migration_is_idempotent() {
        let mut conn = memory();
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            1
        );
        migrate(&mut conn).unwrap();
        migrate(&mut conn).unwrap();
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            conn.query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'storage_entries'",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
    }

    #[test]
    fn rejects_empty_keys() {
        let conn = memory();
        assert!(set(&conn, "", "value").is_err());
    }

    #[test]
    fn data_survives_close_and_reopen() {
        let path = temp_db_path();
        {
            let conn = open(&path).unwrap();
            set(&conn, "tabula.tables.v1", r#"{"tables":[]}"#).unwrap();
        }
        {
            let conn = open(&path).unwrap();
            assert_eq!(
                snapshot(&conn)
                    .unwrap()
                    .get("tabula.tables.v1")
                    .map(String::as_str),
                Some(r#"{"tables":[]}"#)
            );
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
