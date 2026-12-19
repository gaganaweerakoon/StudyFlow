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

// Device capability for the optional add-on. Never stored in exported workspaces.
#[tauri::command]
pub fn chatgpt_device(
    window: tauri::WebviewWindow,
    action: String,
    write: Option<bool>,
) -> Result<Option<String>, String> {
    if window.label() != "main" {
        return Err("Open the main StudyFlow window.".into());
    }
    #[cfg(windows)]
    {
        use crate::credentials::{read, update};
        const SLOT: &str = "chatgpt-device";
        match action.as_str() {
            "read" => read(SLOT),
            "forget" => update(SLOT, None).map(|_| None),
            "pair" => {
                let key = format!(
                    "{}{}{}",
                    if write == Some(true) { "w" } else { "r" },
                    uuid::Uuid::new_v4().simple(),
                    uuid::Uuid::new_v4().simple()
                );
                update(SLOT, Some(key.clone()))?;
                Ok(Some(key))
            }
            _ => Err("Unknown connection action.".into()),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (action, write);
        Err("ChatGPT pairing requires StudyFlow for Windows.".into())
    }
}
