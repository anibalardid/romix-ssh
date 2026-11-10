// The app's own small values (account metadata, cached roles, tokens) live in
// the local file store beside the other config files, never the OS keychain:
// launching RoMix or writing a vault object must not prompt for keychain
// access. These commands keep their names so existing callers keep working.
use tauri::AppHandle;

use crate::commands::local_store::{local_kv_delete, local_kv_get, local_kv_set};

#[tauri::command]
pub fn keychain_get(app: AppHandle, key: String) -> Result<Option<String>, String> {
    local_kv_get(app, key)
}

#[tauri::command]
pub fn keychain_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    local_kv_set(app, key, value)
}

#[tauri::command]
pub fn keychain_delete(app: AppHandle, key: String) -> Result<(), String> {
    local_kv_delete(app, key)
}
