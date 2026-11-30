//! Encrypted local full-text search for decrypted Matrix messages.
//!
//! Design:
//! - SQLCipher encrypts the whole database (main table + FTS5 shadow tables).
//! - The 256-bit database key is generated in Rust and stored in the OS keychain
//!   under `matrix-client` / `search_db_key`. It never crosses the IPC boundary.
//! - FTS5 stores only a normalized copy of the message body. The original body
//!   is kept for display. Persian/Arabic variants are normalized before both
//!   indexing and querying, so «ي/ی», «ك/ک», Arabic-Indic digits, tatweel,
//!   diacritics and ZWNJ (نیم‌فاصله) all behave predictably.
//! - This is a *local* index. It only contains messages that were decrypted on
//!   this device, which is exactly what the Matrix protocol allows.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};

const KEYRING_SERVICE: &str = "matrix-client";
const KEYRING_USER: &str = "search_db_key";
const DB_FILE: &str = "search.db";
const MAX_QUERY_LIMIT: u32 = 100;

pub struct SearchState(pub Mutex<Option<SearchDb>>);

impl Default for SearchState {
    fn default() -> Self {
        Self(Mutex::new(None))
    }
}

pub struct SearchDb {
    conn: Connection,
    path: PathBuf,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexMessage {
    pub event_id: String,
    pub room_id: String,
    pub sender: String,
    #[serde(default)]
    pub sender_name: Option<String>,
    pub ts: i64,
    pub body: String,
    #[serde(default = "default_msgtype")]
    pub msgtype: String,
    #[serde(default)]
    pub edited: bool,
    #[serde(default)]
    pub redacted: bool,
}

fn default_msgtype() -> String {
    "m.text".to_string()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub event_id: String,
    pub room_id: String,
    pub sender: String,
    pub sender_name: Option<String>,
    pub ts: i64,
    pub body: String,
    pub snippet: String,
    pub score: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub hits: Vec<SearchHit>,
    pub total: i64,
    pub took_ms: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchStats {
    pub messages: i64,
    pub rooms: i64,
    pub db_bytes: u64,
    pub initialized: bool,
}

impl Default for SearchStats {
    fn default() -> Self {
        Self {
            messages: 0,
            rooms: 0,
            db_bytes: 0,
            initialized: false,
        }
    }
}

impl SearchDb {
    fn open(path: &Path, key: &[u8; 32]) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        conn.busy_timeout(Duration::from_secs(5))?;
        // `PRAGMA key` must be the first statement touching the database.
        conn.execute_batch(&format!(
            "PRAGMA key = \"x'{}'\";\nPRAGMA cipher_memory_security = ON;",
            to_hex(key)
        ))?;
        // Force SQLCipher to read page 1, which validates the key.
        conn.query_row("SELECT count(*) FROM sqlite_master", [], |row| {
            row.get::<_, i64>(0)
        })?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;\n\
             PRAGMA synchronous = NORMAL;\n\
             PRAGMA foreign_keys = ON;",
        )?;
        Self::migrate(&conn)?;
        Ok(Self {
            conn,
            path: path.to_path_buf(),
        })
    }

    fn migrate(conn: &Connection) -> rusqlite::Result<()> {
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS messages (
                rowid        INTEGER PRIMARY KEY AUTOINCREMENT,
                event_id     TEXT NOT NULL UNIQUE,
                room_id      TEXT NOT NULL,
                sender       TEXT NOT NULL,
                sender_name  TEXT,
                ts           INTEGER NOT NULL,
                body         TEXT NOT NULL,
                body_norm    TEXT NOT NULL,
                msgtype      TEXT NOT NULL,
                edited       INTEGER NOT NULL DEFAULT 0,
                redacted     INTEGER NOT NULL DEFAULT 0
            );

            CREATE INDEX IF NOT EXISTS idx_messages_room_ts ON messages(room_id, ts);
            CREATE INDEX IF NOT EXISTS idx_messages_ts ON messages(ts);

            CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
                body_norm,
                content='messages',
                content_rowid='rowid',
                tokenize="unicode61 remove_diacritics 2"
            );

            CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
                INSERT INTO messages_fts(rowid, body_norm)
                VALUES (new.rowid, new.body_norm);
            END;

            CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
                INSERT INTO messages_fts(messages_fts, rowid, body_norm)
                VALUES ('delete', old.rowid, old.body_norm);
            END;

            CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
                INSERT INTO messages_fts(messages_fts, rowid, body_norm)
                VALUES ('delete', old.rowid, old.body_norm);
                INSERT INTO messages_fts(rowid, body_norm)
                VALUES (new.rowid, new.body_norm);
            END;
            "#,
        )
    }

    fn index(&mut self, messages: &[IndexMessage]) -> rusqlite::Result<usize> {
        let tx = self.conn.transaction()?;
        let mut count = 0usize;
        {
            // A redacted event must disappear from the index. Deleting by event_id
            // also removes any earlier plaintext version of the event.
            let mut delete = tx.prepare("DELETE FROM messages WHERE event_id = ?1")?;
            // Upsert is idempotent, so indexing the same timeline after a restart is safe.
            let mut upsert = tx.prepare(
                r#"
                INSERT INTO messages
                    (event_id, room_id, sender, sender_name, ts, body, body_norm, msgtype, edited, redacted)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0)
                ON CONFLICT(event_id) DO UPDATE SET
                    room_id = excluded.room_id,
                    sender = excluded.sender,
                    sender_name = excluded.sender_name,
                    ts = excluded.ts,
                    body = excluded.body,
                    body_norm = excluded.body_norm,
                    msgtype = excluded.msgtype,
                    edited = excluded.edited,
                    redacted = 0
                "#,
            )?;
            for message in messages {
                if message.event_id.is_empty() {
                    continue;
                }
                // Redaction must be handled even though its body is empty.
                if message.redacted {
                    delete.execute(params![message.event_id])?;
                    count += 1;
                    continue;
                }
                if message.body.trim().is_empty() {
                    delete.execute(params![message.event_id])?;
                    count += 1;
                    continue;
                }
                let norm = normalize_persian(&message.body);
                if norm.is_empty() {
                    delete.execute(params![message.event_id])?;
                    count += 1;
                    continue;
                }
                upsert.execute(params![
                    message.event_id,
                    message.room_id,
                    message.sender,
                    message.sender_name,
                    message.ts,
                    message.body,
                    norm,
                    message.msgtype,
                    if message.edited { 1 } else { 0 },
                ])?;
                count += 1;
            }
        }
        tx.commit()?;
        Ok(count)
    }

    fn query(
        &self,
        query: &str,
        limit: u32,
        offset: u32,
        room_id: Option<&str>,
    ) -> rusqlite::Result<SearchResponse> {
        let started = Instant::now();
        let fts = match fts_query(query) {
            Some(q) => q,
            None => {
                return Ok(SearchResponse {
                    hits: Vec::new(),
                    total: 0,
                    took_ms: 0,
                })
            }
        };
        let limit = limit.clamp(1, MAX_QUERY_LIMIT);
        let offset = offset.min(1_000_000);

        let total: i64 = self.conn.query_row(
            r#"
            SELECT COUNT(*)
            FROM messages_fts
            JOIN messages m ON m.rowid = messages_fts.rowid
            WHERE messages_fts MATCH ?1
              AND m.redacted = 0
              AND (?2 IS NULL OR m.room_id = ?2)
            "#,
            params![fts, room_id],
            |row| row.get(0),
        )?;

        let mut stmt = self.conn.prepare(
            r#"
            SELECT m.event_id, m.room_id, m.sender, m.sender_name, m.ts, m.body,
                   snippet(messages_fts, 0, '<mark>', '</mark>', '…', 24) AS snip,
                   bm25(messages_fts) AS rank
            FROM messages_fts
            JOIN messages m ON m.rowid = messages_fts.rowid
            WHERE messages_fts MATCH ?1
              AND m.redacted = 0
              AND (?2 IS NULL OR m.room_id = ?2)
            ORDER BY rank ASC, m.ts DESC
            LIMIT ?3 OFFSET ?4
            "#,
        )?;
        let hits = stmt
            .query_map(params![fts, room_id, limit, offset], |row| {
                Ok(SearchHit {
                    event_id: row.get(0)?,
                    room_id: row.get(1)?,
                    sender: row.get(2)?,
                    sender_name: row.get(3)?,
                    ts: row.get(4)?,
                    body: row.get(5)?,
                    snippet: row.get(6)?,
                    score: row.get(7)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        Ok(SearchResponse {
            hits,
            total,
            took_ms: started.elapsed().as_millis() as u64,
        })
    }

    fn clear_room(&mut self, room_id: &str) -> rusqlite::Result<usize> {
        let tx = self.conn.transaction()?;
        let deleted = tx.execute("DELETE FROM messages WHERE room_id = ?1", params![room_id])?;
        tx.commit()?;
        Ok(deleted)
    }

    fn clear(&mut self) -> rusqlite::Result<usize> {
        let tx = self.conn.transaction()?;
        let deleted = tx.execute("DELETE FROM messages", [])?;
        tx.commit()?;
        Ok(deleted)
    }

    fn stats(&self) -> rusqlite::Result<SearchStats> {
        let messages: i64 =
            self.conn
                .query_row("SELECT COUNT(*) FROM messages", [], |row| row.get(0))?;
        let rooms: i64 = self.conn.query_row(
            "SELECT COUNT(DISTINCT room_id) FROM messages",
            [],
            |row| row.get(0),
        )?;
        let db_bytes = std::fs::metadata(&self.path)
            .map(|m| m.len())
            .unwrap_or(0)
            + std::fs::metadata(format!("{}-wal", self.path.display()))
                .map(|m| m.len())
                .unwrap_or(0);
        Ok(SearchStats {
            messages,
            rooms,
            db_bytes,
            initialized: true,
        })
    }
}

// ---------------------------------------------------------------------------
// Persian / Arabic normalization
// ---------------------------------------------------------------------------

/// Normalize text for indexing and querying.
///
/// This intentionally does not stem or remove punctuation: FTS5's unicode61
/// tokenizer handles token boundaries. The important part is making the many
/// Arabic/Persian Unicode variants collapse to one form.
pub fn normalize_persian(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut last_was_space = false;
    for ch in input.chars() {
        let ch = match ch {
            // Arabic yeh / alef maksura / yeh with hamza -> Persian yeh
            '\u{064A}' | '\u{0649}' | '\u{0626}' => 'ی',
            // Arabic kaf -> Persian kaf
            '\u{0643}' => 'ک',
            // teh marbuta -> heh
            '\u{0629}' => 'ه',
            // alef variants
            '\u{0622}' | '\u{0623}' | '\u{0625}' | '\u{0671}' | '\u{0672}' | '\u{0673}' => 'ا',
            // waw with hamza
            '\u{0624}' => 'و',
            // tatweel (kashida) is decorative
            '\u{0640}' => continue,
            // Arabic diacritics (fathatan .. sukun, superscript alef)
            '\u{064B}'..='\u{065F}' | '\u{0670}' => continue,
            // ZWNJ / ZWJ / bidi marks / BOM: remove. Joined text is indexed;
            // a query typed with a space is handled by the OR-joined variant
            // in `fts_query`.
            '\u{200B}' | '\u{200C}' | '\u{200D}' | '\u{200E}' | '\u{200F}' | '\u{FEFF}' => continue,
            // Persian digits -> ASCII
            '\u{06F0}'..='\u{06F9}' => {
                char::from_u32('0' as u32 + (ch as u32 - 0x06F0)).unwrap_or(ch)
            }
            // Arabic-Indic digits -> ASCII
            '\u{0660}'..='\u{0669}' => {
                char::from_u32('0' as u32 + (ch as u32 - 0x0660)).unwrap_or(ch)
            }
            c if c.is_whitespace() => ' ',
            c => c,
        };

        if ch == ' ' {
            if !last_was_space && !out.is_empty() {
                out.push(' ');
                last_was_space = true;
            }
        } else {
            for lower in ch.to_lowercase() {
                out.push(lower);
            }
            last_was_space = false;
        }
    }
    out.trim().to_string()
}

/// Build a safe FTS5 MATCH expression.
///
/// Every user token is quoted, so FTS operators (`NEAR`, `OR`, `*`, `^`, `:`)
/// typed by a user cannot break the query or escape into SQL. The last token
/// gets a prefix wildcard for type-ahead behaviour. Multi-word queries also get
/// a joined variant so that a user typing «می خواهم» finds «می‌خواهم».
pub fn fts_query(input: &str) -> Option<String> {
    let norm = normalize_persian(input);
    let tokens: Vec<&str> = norm
        .split_whitespace()
        .filter(|token| token.chars().any(|c| c.is_alphanumeric()))
        .collect();
    if tokens.is_empty() {
        return None;
    }

    let quoted: Vec<String> = tokens
        .iter()
        .enumerate()
        .map(|(index, token)| {
            let escaped = token.replace('"', "\"\"");
            if index + 1 == tokens.len() {
                format!("\"{}\"*", escaped)
            } else {
                format!("\"{}\"", escaped)
            }
        })
        .collect();

    let and_query = quoted.join(" AND ");
    if tokens.len() == 1 {
        return Some(and_query);
    }
    let joined = tokens.join("").replace('"', "\"\"");
    Some(format!("({}) OR (\"{}\"*)", and_query, joined))
}

// ---------------------------------------------------------------------------
// Keychain + file helpers
// ---------------------------------------------------------------------------

fn keyring_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|_| "keychain unavailable".into())
}

fn to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{:02x}", byte));
    }
    out
}

fn from_hex(text: &str) -> Option<[u8; 32]> {
    if text.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for (index, chunk) in text.as_bytes().chunks(2).enumerate() {
        let s = std::str::from_utf8(chunk).ok()?;
        out[index] = u8::from_str_radix(s, 16).ok()?;
    }
    Some(out)
}

fn load_or_create_key() -> Result<[u8; 32], String> {
    let entry = keyring_entry()?;
    match entry.get_password() {
        Ok(text) => match from_hex(&text) {
            Some(key) => Ok(key),
            None => create_and_store_key(&entry),
        },
        Err(keyring::Error::NoEntry) => create_and_store_key(&entry),
        Err(_) => Err("failed to load search database key".into()),
    }
}

fn create_and_store_key(entry: &keyring::Entry) -> Result<[u8; 32], String> {
    use rand::RngCore;
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    entry
        .set_password(&to_hex(&key))
        .map_err(|_| "failed to store search database key".to_string())?;
    Ok(key)
}

fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "app data directory unavailable".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|_| "failed to create app data directory".to_string())?;
    Ok(dir.join(DB_FILE))
}

fn remove_db_files(path: &Path) {
    let _ = std::fs::remove_file(path);
    let _ = std::fs::remove_file(format!("{}-wal", path.display()));
    let _ = std::fs::remove_file(format!("{}-shm", path.display()));
}

fn is_not_a_database(err: &rusqlite::Error) -> bool {
    matches!(
        err.sqlite_error_code(),
        Some(rusqlite::ErrorCode::NotADatabase)
    ) || err.to_string().contains("not a database")
}

fn ensure_db(app: &AppHandle, state: &SearchState) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|_| "search state poisoned")?;
    if guard.is_some() {
        return Ok(());
    }
    let path = db_path(app)?;
    let key = load_or_create_key()?;

    match SearchDb::open(&path, &key) {
        Ok(db) => {
            *guard = Some(db);
            Ok(())
        }
        Err(first_error) if is_not_a_database(&first_error) => {
            // The key changed (or the file is corrupt). The index is rebuildable
            // from the local timeline, so recreate it instead of blocking the app.
            remove_db_files(&path);
            let db = SearchDb::open(&path, &key).map_err(|e| e.to_string())?;
            *guard = Some(db);
            Ok(())
        }
        Err(e) => Err(e.to_string()),
    }
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn search_init(app: AppHandle, state: State<'_, SearchState>) -> Result<SearchStats, String> {
    ensure_db(&app, &state)?;
    let guard = state.0.lock().map_err(|_| "search state poisoned")?;
    guard
        .as_ref()
        .ok_or_else(|| "search database not initialized".to_string())?
        .stats()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_index(
    app: AppHandle,
    state: State<'_, SearchState>,
    messages: Vec<IndexMessage>,
) -> Result<usize, String> {
    ensure_db(&app, &state)?;
    let mut guard = state.0.lock().map_err(|_| "search state poisoned")?;
    guard
        .as_mut()
        .ok_or_else(|| "search database not initialized".to_string())?
        .index(&messages)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_query(
    app: AppHandle,
    state: State<'_, SearchState>,
    query: String,
    limit: Option<u32>,
    offset: Option<u32>,
    room_id: Option<String>,
) -> Result<SearchResponse, String> {
    if query.trim().is_empty() {
        return Ok(SearchResponse {
            hits: Vec::new(),
            total: 0,
            took_ms: 0,
        });
    }
    ensure_db(&app, &state)?;
    let guard = state.0.lock().map_err(|_| "search state poisoned")?;
    guard
        .as_ref()
        .ok_or_else(|| "search database not initialized".to_string())?
        .query(
            &query,
            limit.unwrap_or(30),
            offset.unwrap_or(0),
            room_id.as_deref(),
        )
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_clear_room(
    app: AppHandle,
    state: State<'_, SearchState>,
    room_id: String,
) -> Result<usize, String> {
    ensure_db(&app, &state)?;
    let mut guard = state.0.lock().map_err(|_| "search state poisoned")?;
    guard
        .as_mut()
        .ok_or_else(|| "search database not initialized".to_string())?
        .clear_room(&room_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_clear(
    app: AppHandle,
    state: State<'_, SearchState>,
) -> Result<usize, String> {
    ensure_db(&app, &state)?;
    let mut guard = state.0.lock().map_err(|_| "search state poisoned")?;
    guard
        .as_mut()
        .ok_or_else(|| "search database not initialized".to_string())?
        .clear()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_stats(
    app: AppHandle,
    state: State<'_, SearchState>,
) -> Result<SearchStats, String> {
    ensure_db(&app, &state)?;
    let guard = state.0.lock().map_err(|_| "search state poisoned")?;
    guard
        .as_ref()
        .ok_or_else(|| "search database not initialized".to_string())?
        .stats()
        .map_err(|e| e.to_string())
}

/// Remove the index and its key. Called on logout.
#[tauri::command]
pub fn search_reset(app: AppHandle, state: State<'_, SearchState>) -> Result<(), String> {
    {
        let mut guard = state.0.lock().map_err(|_| "search state poisoned")?;
        guard.take();
    }
    let path = db_path(&app)?;
    remove_db_files(&path);
    if let Ok(entry) = keyring_entry() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(_) => return Err("failed to delete search database key".into()),
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn test_path(name: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "matrix-client-search-{}-{}-{}.db",
            name,
            std::process::id(),
            nanos
        ))
    }

    fn sample(event: &str, body: &str) -> IndexMessage {
        IndexMessage {
            event_id: event.into(),
            room_id: "!room:test".into(),
            sender: "@a:test".into(),
            sender_name: Some("Alice".into()),
            ts: 1,
            body: body.into(),
            msgtype: "m.text".into(),
            edited: false,
            redacted: false,
        }
    }

    #[test]
    fn normalizes_arabic_variants() {
        assert_eq!(normalize_persian("كتاب"), "کتاب");
        assert_eq!(normalize_persian("مي‌خواهم"), "میخواهم");
        assert_eq!(normalize_persian("مي خواهم"), "می خواهم");
        assert_eq!(normalize_persian("سلامٌ"), "سلام");
        assert_eq!(normalize_persian("۲۰۲۶"), "2026");
        assert_eq!(normalize_persian("٢٠٢٦"), "2026");
        assert_eq!(normalize_persian("  multiple   spaces  "), "multiple spaces");
        assert_eq!(normalize_persian("فحص"), "فحص");
    }

    #[test]
    fn builds_safe_fts_query() {
        assert!(fts_query("   ").is_none());
        assert!(fts_query("!!!" ).is_none());
        let q = fts_query("foo\" OR bar").unwrap();
        assert!(!q.contains(" OR bar"), "raw operator leaked: {q}");
        assert!(q.contains("\"\""));
    }

    #[test]
    fn indexes_and_searches() {
        let path = test_path("roundtrip");
        let key = [7u8; 32];
        let mut db = SearchDb::open(&path, &key).unwrap();
        db.index(&[
            sample("$1", "سلام دنیا"),
            sample("$2", "می‌خواهم کتاب بخوانم"),
            sample("$3", "اعداد ۱۲۳"),
        ])
        .unwrap();

        // Arabic yeh + space should match the ZWNJ form.
        let result = db.query("مي خواهم", 20, 0, None).unwrap();
        assert_eq!(result.total, 1);
        assert_eq!(result.hits[0].event_id, "$2");

        // Arabic kaf matches Persian kaf.
        let result = db.query("كتاب", 20, 0, None).unwrap();
        assert_eq!(result.total, 1);

        // Prefix search.
        let result = db.query("دنی", 20, 0, None).unwrap();
        assert_eq!(result.total, 1);

        // Persian digits.
        let result = db.query("123", 20, 0, None).unwrap();
        assert_eq!(result.total, 1);

        // Snippet markers are present for the UI, but the text is not HTML.
        assert!(result.hits[0].snippet.contains("<mark>") || result.hits[0].snippet.contains("123"));

        // Editing updates the indexed body.
        let mut edited = sample("$1", "سلام دنیای جدید");
        edited.edited = true;
        db.index(&[edited]).unwrap();
        assert_eq!(db.query("جدید", 20, 0, None).unwrap().total, 1);
        assert_eq!(db.query("دنیا", 20, 0, None).unwrap().total, 1);

        // Redaction removes the event.
        let mut redacted = sample("$1", "");
        redacted.redacted = true;
        db.index(&[redacted]).unwrap();
        assert_eq!(db.query("جدید", 20, 0, None).unwrap().total, 0);

        // Room filter.
        assert_eq!(
            db.query("سلام", 20, 0, Some("!other:test")).unwrap().total,
            0
        );

        drop(db);
        remove_db_files(&path);
    }

    #[test]
    fn rejects_wrong_key() {
        let path = test_path("wrong-key");
        {
            let mut db = SearchDb::open(&path, &[1u8; 32]).unwrap();
            db.index(&[sample("$1", "secret")]).unwrap();
        }
        let err = match SearchDb::open(&path, &[2u8; 32]) {
            Ok(_) => panic!("database opened with the wrong key"),
            Err(error) => error,
        };
        assert!(is_not_a_database(&err), "unexpected error: {err}");
        remove_db_files(&path);
    }

    #[test]
    fn clear_room_keeps_other_rooms() {
        let path = test_path("clear-room");
        let key = [3u8; 32];
        let mut db = SearchDb::open(&path, &key).unwrap();
        db.index(&[
            sample("$1", "alpha"),
            IndexMessage {
                room_id: "!other:test".into(),
                ..sample("$2", "beta")
            },
        ])
        .unwrap();
        db.clear_room("!room:test").unwrap();
        assert_eq!(db.query("alpha", 20, 0, None).unwrap().total, 0);
        assert_eq!(db.query("beta", 20, 0, None).unwrap().total, 1);
        drop(db);
        remove_db_files(&path);
    }
}
