#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(not(feature = "offline"))]
mod google;
#[cfg(not(feature = "offline"))]
mod google_loopback;
#[cfg(not(feature = "offline"))]
mod companion;
#[cfg(feature = "offline")]
mod offline_commands;
#[cfg(feature = "mcp")]
mod mcp_relay;
mod credentials;
mod ocr;
mod focus_window;
mod updater;

use serde_json::Value;
use std::path::PathBuf;
use studyflow_storage::{Document, Snapshot, Storage};
use tauri::{Manager, State};

pub(crate) struct WorkspaceDatabase(pub(crate) PathBuf);

#[tauri::command]
async fn load_snapshot(
    database: State<'_, WorkspaceDatabase>,
    document: Document,
) -> Result<Option<Snapshot>, String> {
    let path = database.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Storage::open(&path)
            .and_then(|storage| storage.load(document))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_snapshot(
    database: State<'_, WorkspaceDatabase>,
    document: Document,
    revision: u64,
    data: Value,
) -> Result<u64, String> {
    let path = database.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Storage::open(&path)
            .and_then(|mut storage| storage.save(document, revision, &data))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn inspect_legacy_backup(
    request: tauri::ipc::Request<'_>,
) -> Result<serde_json::Map<String, Value>, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => studyflow_storage::read_legacy_backup(bytes),
        _ => Err("Choose a SQLite backup file.".into()),
    }
}

#[tauri::command]
async fn recognize_pdf_page(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Send a PDF page rendered as PNG.".into());
    };
    ocr::validate_png(bytes)?;
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || ocr::recognize(&bytes))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
fn assistant_saved_providers() -> Result<Option<Vec<&'static str>>, String> {
    #[cfg(windows)]
    {
        let mut providers = Vec::new();
        for provider in ["gemini"] {
            if credentials::read(provider)?.is_some() {
                providers.push(provider);
            }
        }
        Ok(Some(providers))
    }
    #[cfg(not(windows))]
    Ok(None)
}

#[tauri::command]
fn update_assistant_key(provider: String, key: Option<String>) -> Result<(), String> {
    if provider != "gemini" {
        return Err("Only Gemini credentials are supported.".into());
    }
    #[cfg(windows)]
    return credentials::update(&provider, key);
    #[cfg(not(windows))]
    {
        let _ = (provider, key);
        Err("Persistent API keys are available in the Windows app.".into())
    }
}

#[derive(Default)]
struct ActiveChat(std::sync::Mutex<Option<(String, Option<tokio::sync::oneshot::Sender<()>>)>>);

#[tauri::command]
async fn assistant_chat(
    state: State<'_, ActiveChat>,
    id: String,
    request: studyflow_assistant::ChatRequest,
    key: Option<String>,
    events: tauri::ipc::Channel<Value>,
) -> Result<(), String> {
    #[cfg(windows)]
    let key = credentials::read(request.provider_id())?.or(key);
    let key = key.ok_or("Add the API key for this provider in AI Settings.")?;
    let (cancel, cancelled) = tokio::sync::oneshot::channel();
    {
        let mut active = state.0.lock().map_err(|error| error.to_string())?;
        if active.is_some() {
            return Err("A reply is already in progress.".into());
        }
        *active = Some((id, Some(cancel)));
    }
    let result = tokio::select! {
        result = studyflow_assistant::stream(request, key, |event| events.send(event).map_err(|error| error.to_string())) => result,
        _ = cancelled => Err("Reply stopped.".into()),
    };
    *state.0.lock().map_err(|error| error.to_string())? = None;
    result
}

#[tauri::command]
fn cancel_assistant_chat(state: State<'_, ActiveChat>, id: String) -> Result<(), String> {
    let mut active = state.0.lock().map_err(|error| error.to_string())?;
    if active
        .as_ref()
        .is_some_and(|(request_id, _)| request_id == &id)
    {
        if let Some(cancel) = active.as_mut().and_then(|(_, cancel)| cancel.take()) {
            let _ = cancel.send(());
        }
    }
    Ok(())
}

#[cfg(not(feature = "offline"))]
#[tauri::command]
async fn sync_replica_read(
    boundary: State<'_, google::boundary::Boundary>,
    handle: String,
) -> Result<Value, String> {
    boundary.replica_read(&handle)
}

#[cfg(not(feature = "offline"))]
#[tauri::command]
async fn sync_replica_commit(
    boundary: State<'_, google::boundary::Boundary>,
    handle: String,
    expected: u64,
    operation: String,
    value: Value,
) -> Result<Value, String> {
    boundary.replica_commit(&handle, expected, operation, value)
}

fn main() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(ActiveChat::default())
        .manage(focus_window::FocusOverlayState::default())
        .manage(updater::UpdaterState::default());

    #[cfg(not(feature = "offline"))]
    let builder = builder
        .manage(google::boundary::Boundary::default())
        .manage(companion::LocalCompanion::default())
        .manage(google::GoogleCalendarTokenCache::default());

    #[cfg(feature = "mcp")]
    let builder = builder.manage(mcp_relay::Relay::default());

    let builder = builder
        .setup(|app| {
            let directory = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            app.manage(WorkspaceDatabase(directory.join("studyflow.sqlite")));
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(window.label(), "main" | focus_window::FOCUS_WINDOW_LABEL)
                && matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. })
            {
                focus_window::report_bounds(window.app_handle());
            }
            if window.label() == focus_window::FOCUS_WINDOW_LABEL {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    focus_window::request_hide(window.app_handle());
                }
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(overlay) = window.app_handle().get_webview_window("focus-timer") {
                    let _ = overlay.destroy();
                }
            }
        });

    #[cfg(feature = "offline")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        #[cfg(feature = "mcp")]
        mcp_relay::start_mcp_relay,
        #[cfg(feature = "mcp")]
        mcp_relay::stop_mcp_relay,
        offline_commands::offline_copy,
        offline_commands::backup_info,
        load_snapshot,
        save_snapshot,
        inspect_legacy_backup,
        recognize_pdf_page,
        assistant_chat,
        assistant_saved_providers,
        update_assistant_key,
        cancel_assistant_chat,
        focus_window::open_focus_overlay,
        focus_window::close_focus_overlay,
        focus_window::sync_focus_overlay_state,
        focus_window::get_focus_overlay_state,
        focus_window::get_focus_overlay_prefs,
        focus_window::set_focus_overlay_expanded,
        focus_window::save_focus_overlay_position,
        focus_window::focus_main_window,
        focus_window::dispatch_focus_overlay_command,
        updater::check_for_app_update,
        updater::download_app_update,
        updater::prepare_for_update_install,
        updater::install_and_relaunch_update,
        updater::open_external_url,
        updater::open_note_link
    ]);

    #[cfg(not(feature = "offline"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        sync_replica_read,
        sync_replica_commit,
        load_snapshot,
        save_snapshot,
        inspect_legacy_backup,
        recognize_pdf_page,
        assistant_chat,
        assistant_saved_providers,
        update_assistant_key,
        cancel_assistant_chat,
        focus_window::open_focus_overlay,
        focus_window::close_focus_overlay,
        focus_window::sync_focus_overlay_state,
        focus_window::get_focus_overlay_state,
        focus_window::get_focus_overlay_prefs,
        focus_window::set_focus_overlay_expanded,
        focus_window::save_focus_overlay_position,
        focus_window::focus_main_window,
        focus_window::dispatch_focus_overlay_command,
        updater::check_for_app_update,
        updater::download_app_update,
        updater::prepare_for_update_install,
        updater::install_and_relaunch_update,
        updater::open_external_url,
        updater::open_note_link,
        companion::companion_request,
        companion::pip_relay,
        companion::local_companion,
        google::google_sign_in,
        google::google_calendar_connect,
        google::google_calendar_cancel_sign_in,
        google::google_calendar_status,
        google::google_calendar_disconnect,
        google::google_calendar_ensure_calendar,
        google::google_calendar_create_event,
        google::google_calendar_get_event,
        google::google_calendar_update_event
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("failed to start StudyFlow");
}
