use serde_json::Value;
use studyflow_storage::offline_backup as backups;
use tauri::{Manager, State};

use crate::WorkspaceDatabase;

#[tauri::command]
pub async fn offline_copy(
    app: tauri::AppHandle,
    database: State<'_, WorkspaceDatabase>,
    action: String,
    revision: u64,
) -> Result<String, String> {
    let root = app
        .path()
        .local_data_dir()
        .map_err(|e| e.to_string())?
        .join("StudyFlow/Backups");
    let live = database.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        backups::save(&live, &root, revision, &action)
            .map(|path| path.display().to_string())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn backup_info(
    app: tauri::AppHandle,
    index: Option<u8>,
    open_folder: bool,
) -> Result<Value, String> {
    let root = app
        .path()
        .local_data_dir()
        .map_err(|e| e.to_string())?
        .join("StudyFlow/Backups");
    tauri::async_runtime::spawn_blocking(move || {
        if open_folder {
            std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
            open::that_detached(&root).map_err(|e| e.to_string())?;
        }
        match index {
            Some(i) => backups::preview(&root, i),
            None => backups::status(&root),
        }
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
