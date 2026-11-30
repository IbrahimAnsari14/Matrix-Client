mod search;
mod secrets;

use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::Manager;

/// Save a passphrase-encrypted key export to the user's Downloads folder.
/// Only the encrypted envelope written by the frontend is accepted; the
/// frontend never sends plaintext room keys here.
#[tauri::command]
fn save_export_file(app: tauri::AppHandle, filename: String, content: String) -> Result<String, String> {
    let name = filename
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("matrix-room-keys.json")
        .trim();
    if name.is_empty() || name == "." || name == ".." {
        return Err("invalid filename".into());
    }
    let name = if name.ends_with(".json") || name.ends_with(".txt") {
        name.to_string()
    } else {
        format!("{name}.json")
    };
    if content.len() > 64 * 1024 * 1024 {
        return Err("export is too large".into());
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|error| format!("download directory unavailable: {error}"))?;
    std::fs::create_dir_all(&dir).map_err(|error| format!("cannot create download directory: {error}"))?;
    let path = dir.join(name);
    std::fs::write(&path, content.as_bytes()).map_err(|error| format!("cannot write export: {error}"))?;
    Ok(path.display().to_string())
}

pub fn run() {
    tauri::Builder::default()
        // Voice messages need the microphone; message toasts need the
        // notification permission. All other permissions keep the platform
        // default (usually deny/ask).
        .on_permission_request(|_webview, kind| match kind {
            PermissionKind::Microphone | PermissionKind::Notifications => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        })
        .plugin(tauri_plugin_notification::init())
        .manage(search::SearchState::default())
        .invoke_handler(tauri::generate_handler![
            secrets::save_secret,
            secrets::load_secret,
            secrets::delete_secret,
            save_export_file,
            search::search_init,
            search::search_index,
            search::search_query,
            search::search_clear_room,
            search::search_clear,
            search::search_stats,
            search::search_reset
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
