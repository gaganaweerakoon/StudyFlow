#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(not(feature = "offline"))]
mod google;
#[cfg(not(feature = "offline"))]
mod google_loopback;
#[cfg(not(feature = "offline"))]
mod companion;
mod lan;
#[cfg(feature = "offline")]
mod offline_commands;
mod credentials;
mod ocr;
mod focus_window;
#[cfg(feature = "offline")]
mod pip_window;
#[cfg(all(windows, feature = "offline"))]
mod pip_snip;
#[cfg(feature = "offline")]
mod reminders;
mod updater;
mod android_catalog;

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
    app: tauri::AppHandle,
    database: State<'_, WorkspaceDatabase>,
    document: Document,
    revision: u64,
    data: Value,
    lan: Option<Value>,
) -> Result<u64, String> {
    let path = database.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut storage = Storage::open(&path).map_err(|error| error.to_string())?;
        let mut save = || storage.save_with_lan(document, revision, &data, lan.as_ref())
            .map_err(|error| error.to_string());
        if let Some(update) = lan.as_ref().filter(|u| u["restore"] != true) {
            let state = app.state::<crate::lan::LocalCompanion>();
            let slot = state.0.lock().map_err(|e| e.to_string())?;
            let companion = slot.as_ref().ok_or("Pairing expired")?;
            return companion.with_workspace(update, save);
        }
        save()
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
struct ActiveChat(
    std::sync::Mutex<Option<(String, Option<tokio::sync::oneshot::Sender<()>>)>>,
    #[cfg(feature = "offline")] std::sync::Mutex<Option<ReviewedChat>>,
);

// The trusted webview checks the live permission epoch and actual body again
// between staging and dispatch. Never persist the request or include a key.
#[cfg(feature = "offline")]
struct ReviewedChat {
    id: String,
    request: Value,
    staged: std::time::Instant,
}

#[cfg(feature = "offline")]
#[tauri::command]
fn stage_assistant_chat(
    state: State<'_, ActiveChat>,
    id: String,
    request: Value,
) -> Result<(), String> {
    if id.is_empty() || !request.is_object() {
        return Err("Invalid review.".into());
    }
    let mut pending = state.1.lock().map_err(|error| error.to_string())?;
    *pending = Some(ReviewedChat { id, request, staged: std::time::Instant::now() });
    Ok(())
}

#[cfg(feature = "offline")]
fn consume_review(pending: &mut Option<ReviewedChat>, id: &str, request: &Value) -> Result<(), String> {
    if pending.as_ref().is_some_and(|review| review.id == id) {
        if let Some(review) = pending.take() {
            if &review.request == request && review.staged.elapsed() < std::time::Duration::from_secs(10) {
                return Ok(());
            }
        }
    }
    Err("Missing, changed or expired request review.".into())
}

#[tauri::command]
async fn assistant_chat(
    state: State<'_, ActiveChat>,
    id: String,
    request: Value,
    key: Option<String>,
    events: tauri::ipc::Channel<Value>,
) -> Result<(), String> {
    // Register cancellation before releasing the review lock. Cancellation
    // takes these locks in the same order and cannot miss a staged request.
    let (request, key, cancelled) = {
        #[cfg(feature = "offline")]
        let mut pending = state.1.lock().map_err(|error| error.to_string())?;
        #[cfg(feature = "offline")]
        consume_review(&mut pending, &id, &request)?;
        let request: studyflow_assistant::ChatRequest =
            serde_json::from_value(request).map_err(|_| "Invalid chat request.")?;
        let mut active = state.0.lock().map_err(|error| error.to_string())?;
        if active.is_some() {
            return Err("A reply is already in progress.".into());
        }
        #[cfg(windows)]
        let key = credentials::read(request.provider_id())?.or(key);
        let key = key.ok_or("Add the API key for this provider in AI Settings.")?;
        let (cancel, cancelled) = tokio::sync::oneshot::channel();
        *active = Some((id, Some(cancel)));
        (request, key, cancelled)
    };
    let result = tokio::select! {
        biased;
        _ = cancelled => Err("Reply stopped.".into()),
        result = studyflow_assistant::stream(request, key, |event| events.send(event).map_err(|error| error.to_string())) => result,
    };
    *state.0.lock().map_err(|error| error.to_string())? = None;
    result
}

#[tauri::command]
fn cancel_assistant_chat(state: State<'_, ActiveChat>, id: String) -> Result<(), String> {
    #[cfg(feature = "offline")]
    {
        let mut pending = state.1.lock().map_err(|error| error.to_string())?;
        if pending.as_ref().is_some_and(|review| review.id == id) {
            *pending = None;
        }
    }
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
    if updater::run_helper() { return; }
    let context = tauri::generate_context!();
    #[cfg(feature = "offline")]
    let (context, main_config) = {
        // Install the related-window handler before the first main navigation,
        // including cargo runs without the offline config overlay.
        let mut context = context;
        let main = context
            .config_mut()
            .app
            .windows
            .iter_mut()
            .find(|window| window.label == "main")
            .expect("Missing main window configuration");
        main.create = false;
        let config = main.clone();
        (context, config)
    };
    let builder = tauri::Builder::default()
        // Register before setup creates the tray, shortcut, database or WebViews.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            let _ = focus_window::focus_main_window(app.clone());
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(ActiveChat::default())
        .manage(lan::LocalCompanion::default())
        .manage(focus_window::FocusOverlayState::default())
        .manage(updater::UpdaterState::default());

    #[cfg(not(feature = "offline"))]
    let builder = builder
        .manage(google::boundary::Boundary::default())
        .manage(google::GoogleCalendarTokenCache::default());

    let builder = builder
        .setup(move |app| {
            let directory = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            #[cfg(all(windows, feature = "offline"))]
            {
                reminders::identify(&app.config().identifier);
                pip_window::register(app.handle().clone());
            }
            app.manage(WorkspaceDatabase(directory.join("studyflow.sqlite")));
            #[cfg(feature = "offline")]
            pip_window::create_main(app, &main_config)?;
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
                #[cfg(feature = "offline")]
                {
                    pip_window::cancel_selection();
                    if let Some(pip) = window.app_handle().get_webview_window("pip") {
                        pip_window::remember(&pip);
                        let _ = pip.destroy();
                    }
                }
                if let Some(overlay) = window.app_handle().get_webview_window("focus-timer") {
                    let _ = overlay.destroy();
                }
            }
        });

    #[cfg(feature = "offline")]
    let builder = pip_window::GuardedIpc(builder);

    #[cfg(feature = "offline")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        lan::local_companion,
        pip_window::pip_capture_supported,
        pip_window::cancel_pip_capture,
        pip_window::pip_shortcut_available,
        pip_window::open_pip_window,
        pip_window::pip_window_state,
        pip_window::capture_for_pip,
        offline_commands::offline_copy,
        offline_commands::backup_info,
        reminders::reminder_startup,
        reminders::reminder_enabled,
        reminders::show_study_reminder,
        load_snapshot,
        save_snapshot,
        inspect_legacy_backup,
        recognize_pdf_page,
        stage_assistant_chat,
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
        updater::acknowledge_update_start,
        updater::check_for_app_update,
        android_catalog::latest_standard_android,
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
        updater::acknowledge_update_start,
        updater::check_for_app_update,
        android_catalog::latest_standard_android,
        updater::download_app_update,
        updater::prepare_for_update_install,
        updater::install_and_relaunch_update,
        updater::open_external_url,
        updater::open_note_link,
        companion::companion_request,
        companion::pip_relay,
        lan::local_companion,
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

    builder.run(context).expect("failed to start StudyFlow");
}

#[cfg(all(test, feature = "offline"))]
#[test]
fn native_review_is_exact_short_lived_and_single_use() {
    let body = serde_json::json!({"prompt": "test"});
    let stage = || Some(ReviewedChat {
        id: "turn".into(),
        request: body.clone(),
        staged: std::time::Instant::now(),
    });
    let mut pending = stage();
    assert!(consume_review(&mut pending, "other", &body).is_err());
    assert!(consume_review(&mut pending, "turn", &body).is_ok());
    assert!(consume_review(&mut pending, "turn", &body).is_err());
    pending = stage();
    assert!(consume_review(&mut pending, "turn", &Value::Null).is_err());
    assert!(pending.is_none());
    pending = stage();
    pending.as_mut().unwrap().staged -= std::time::Duration::from_secs(11);
    assert!(consume_review(&mut pending, "turn", &body).is_err());
}
