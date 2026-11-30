// OS keychain access. The frontend may only use keys from this allowlist.
// Values are never logged.

use keyring::Entry;

const SERVICE: &str = "matrix-client";
// Keep this list in sync with SECRET_KEYS in src/services/secrets.ts.
// The search database key is intentionally NOT here: only Rust reads it.
const ALLOWED_KEYS: &[&str] = &[
    "access_token",
    "user_id",
    "device_id",
    "homeserver",
    "pickle_key",
];

fn check_key(key: &str) -> Result<(), String> {
    if ALLOWED_KEYS.contains(&key) {
        Ok(())
    } else {
        Err("unknown secret key".into())
    }
}

fn entry(key: &str) -> Result<Entry, String> {
    check_key(key)?;
    Entry::new(SERVICE, key).map_err(|_| "keychain unavailable".to_string())
}

#[tauri::command]
pub fn save_secret(key: String, value: String) -> Result<(), String> {
    entry(&key)?
        .set_password(&value)
        .map_err(|_| "failed to save secret".to_string())
}

#[tauri::command]
pub fn load_secret(key: String) -> Result<Option<String>, String> {
    match entry(&key)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("failed to load secret".into()),
    }
}

#[tauri::command]
pub fn delete_secret(key: String) -> Result<(), String> {
    match entry(&key)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("failed to delete secret".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::check_key;

    #[test]
    fn rejects_unknown_keys() {
        assert!(check_key("../etc").is_err());
        assert!(check_key("access_token").is_ok());
        // The search DB key must not be readable through the frontend bridge.
        assert!(check_key("search_db_key").is_err());
    }
}
