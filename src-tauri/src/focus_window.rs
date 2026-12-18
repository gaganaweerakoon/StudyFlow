use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder,
};

pub const FOCUS_WINDOW_LABEL: &str = "focus-timer";
const COMPACT_WIDTH: f64 = 296.0;
const COMPACT_HEIGHT: f64 = 68.0;
const EXPANDED_WIDTH: f64 = 332.0;
const EXPANDED_HEIGHT: f64 = 214.0;
#[path = "focus_geometry.rs"]
mod geometry;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusOverlayPrefs {
    pub x: Option<f64>,
    pub y: Option<f64>,
    #[serde(default)]
    pub expanded: bool,
    #[serde(default)]
    physical: bool,
}

impl Default for FocusOverlayPrefs {
    fn default() -> Self {
        Self {
            x: None,
            y: None,
            expanded: false,
            physical: false,
        }
    }
}

#[derive(Default)]
pub struct FocusOverlayState {
    opening: tokio::sync::Mutex<()>,
    pub last_payload: Mutex<Option<Value>>,
    pub prefs: Mutex<Option<FocusOverlayPrefs>>,
}

fn prefs_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join("focus-overlay-prefs.json"))
}

fn load_prefs_from_disk(app: &AppHandle) -> FocusOverlayPrefs {
    let Ok(path) = prefs_path(app) else {
        return FocusOverlayPrefs::default();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return FocusOverlayPrefs::default();
    };
    serde_json::from_str::<FocusOverlayPrefs>(&raw).unwrap_or_default()
}

fn save_prefs_to_disk(app: &AppHandle, prefs: &FocusOverlayPrefs) -> Result<(), String> {
    let path = prefs_path(app)?;
    let bytes = serde_json::to_vec_pretty(prefs).map_err(|error| error.to_string())?;
    std::fs::write(path, bytes).map_err(|error| error.to_string())
}

fn dimensions_for(expanded: bool) -> (f64, f64) {
    if expanded {
        (EXPANDED_WIDTH, EXPANDED_HEIGHT)
    } else {
        (COMPACT_WIDTH, COMPACT_HEIGHT)
    }
}

fn place(
    app: &AppHandle,
    win: &tauri::WebviewWindow,
    prefs: &mut FocusOverlayPrefs,
) -> Result<(), String> {
    let mut monitors = app.available_monitors().map_err(|e| e.to_string())?;
    if let Ok(Some(primary)) = app.primary_monitor() {
        monitors.sort_by_key(|m| m.position() != primary.position());
    }
    let areas: Vec<_> = monitors
        .iter()
        .map(|monitor| {
            let work = monitor.work_area();
            geometry::WorkArea {
                left: work.position.x as f64,
                top: work.position.y as f64,
                width: work.size.width as f64,
                height: work.size.height as f64,
                scale: monitor.scale_factor(),
            }
        })
        .collect();
    let desired = prefs.x.zip(prefs.y).map(|(x, y)| {
        // v2.0.1 stored logical coordinates relative to the desktop origin.
        let scale = if prefs.physical {
            1.
        } else {
            areas
                .iter()
                .find(|a| {
                    let px = x * a.scale;
                    let py = y * a.scale;
                    px >= a.left && px < a.left + a.width && py >= a.top && py < a.top + a.height
                })
                .map_or(1., |a| a.scale)
        };
        (x * scale, y * scale)
    });
    let (x, y, w, h) = geometry::placement(&areas, desired, dimensions_for(prefs.expanded));
    let pos = PhysicalPosition::new(x, y);
    if win.outer_position().ok() != Some(pos) {
        win.set_position(pos).map_err(|e| e.to_string())?;
    }
    let size = PhysicalSize::new(w, h);
    if win.inner_size().ok() != Some(size) {
        win.set_size(size).map_err(|e| e.to_string())?;
    }
    prefs.x = Some(x as f64);
    prefs.y = Some(y as f64);
    prefs.physical = true;
    Ok(())
}

fn current_prefs(app: &AppHandle, state: &State<'_, FocusOverlayState>) -> FocusOverlayPrefs {
    let mut guard = state.prefs.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(prefs) = guard.as_ref() {
        return prefs.clone();
    }
    let loaded = load_prefs_from_disk(app);
    *guard = Some(loaded.clone());
    loaded
}

#[tauri::command]
pub fn get_focus_overlay_prefs(
    app: AppHandle,
    state: State<'_, FocusOverlayState>,
) -> Result<FocusOverlayPrefs, String> {
    Ok(current_prefs(&app, &state))
}

#[tauri::command]
pub fn get_focus_overlay_state(
    state: State<'_, FocusOverlayState>,
) -> Result<Option<Value>, String> {
    let guard = state
        .last_payload
        .lock()
        .map_err(|error| error.to_string())?;
    Ok(guard.clone())
}

#[tauri::command]
pub async fn open_focus_overlay(
    app: AppHandle,
    state: State<'_, FocusOverlayState>,
    expanded: Option<bool>,
) -> Result<FocusOverlayPrefs, String> {
    let _opening = state.opening.lock().await;
    let mut prefs = current_prefs(&app, &state);
    if let Some(flag) = expanded {
        prefs.expanded = flag;
    }
    let (width, height) = dimensions_for(prefs.expanded);
    let window = if let Some(existing) = app.get_webview_window(FOCUS_WINDOW_LABEL) {
        existing
    } else {
        WebviewWindowBuilder::new(
            &app,
            FOCUS_WINDOW_LABEL,
            WebviewUrl::App("index.html?window=focus-timer".into()),
        )
        .title("StudyFlow Focus Timer")
        .inner_size(width, height)
        .transparent(true)
        .shadow(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|error| error.to_string())?
    };
    place(&app, &window, &mut prefs)?;
    *state.prefs.lock().map_err(|e| e.to_string())? = Some(prefs.clone());
    let _ = save_prefs_to_disk(&app, &prefs);
    window.set_always_on_top(true).map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    report_bounds(&app);
    Ok(prefs)
}

#[tauri::command]
pub fn close_focus_overlay(
    app: AppHandle,
    state: State<'_, FocusOverlayState>,
) -> Result<(), String> {
    // A hidden WebView is reused. Clear both copies, even on a failed open.
    *state.last_payload.lock().map_err(|e| e.to_string())? = None;
    let _ = app.emit_to(FOCUS_WINDOW_LABEL, "focus-timer-state", Value::Null);
    if let Some(window) = app.get_webview_window(FOCUS_WINDOW_LABEL) {
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn sync_focus_overlay_state(
    app: AppHandle,
    state: State<'_, FocusOverlayState>,
    payload: Value,
) -> Result<(), String> {
    {
        let mut guard = state
            .last_payload
            .lock()
            .map_err(|error| error.to_string())?;
        *guard = Some(payload.clone());
    }
    if app.get_webview_window(FOCUS_WINDOW_LABEL).is_some() {
        let _ = app.emit_to(FOCUS_WINDOW_LABEL, "focus-timer-state", payload);
    }
    Ok(())
}

#[tauri::command]
pub fn set_focus_overlay_expanded(
    app: AppHandle,
    state: State<'_, FocusOverlayState>,
    expanded: bool,
) -> Result<FocusOverlayPrefs, String> {
    let mut prefs = current_prefs(&app, &state);
    prefs.expanded = expanded;

    if let Some(window) = app.get_webview_window(FOCUS_WINDOW_LABEL) {
        if let Ok(pos) = window.outer_position() {
            prefs.x = Some(pos.x as f64);
            prefs.y = Some(pos.y as f64);
            prefs.physical = true;
        }
        place(&app, &window, &mut prefs)?;
    }
    save_prefs_to_disk(&app, &prefs)?;
    if let Ok(mut guard) = state.prefs.lock() {
        *guard = Some(prefs.clone());
    }
    Ok(prefs)
}

#[tauri::command]
pub fn save_focus_overlay_position(
    app: AppHandle,
    state: State<'_, FocusOverlayState>,
) -> Result<FocusOverlayPrefs, String> {
    let mut prefs = current_prefs(&app, &state);
    if let Some(window) = app.get_webview_window(FOCUS_WINDOW_LABEL) {
        let pos = window.outer_position().map_err(|e| e.to_string())?;
        prefs.x = Some(pos.x as f64);
        prefs.y = Some(pos.y as f64);
        prefs.physical = true;
        place(&app, &window, &mut prefs)?;
    }
    save_prefs_to_disk(&app, &prefs)?;
    if let Ok(mut guard) = state.prefs.lock() {
        *guard = Some(prefs.clone());
    }
    Ok(prefs)
}

#[tauri::command]
pub fn focus_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub fn dispatch_focus_overlay_command(
    app: AppHandle,
    command: String,
    token: String,
) -> Result<(), String> {
    const ALLOWED: &[&str] = &[
        "toggle",
        "finish",
        "hide",
        "return_to_app",
        "take_break",
        "end_break",
    ];
    if !ALLOWED.contains(&command.as_str()) {
        return Err("Unsupported focus overlay command.".into());
    }
    if current_token(&app).as_deref() != Some(token.as_str()) {
        return Err("This timer is no longer active.".into());
    }
    emit_command(&app, &command, &token)
}

fn current_token(app: &AppHandle) -> Option<String> {
    let state = app.state::<FocusOverlayState>();
    let payload = state.last_payload.lock().ok()?;
    payload.as_ref()?.get("token")?.as_str().map(str::to_owned)
}

pub fn request_hide(app: &AppHandle) {
    if let Some(token) = current_token(app) {
        let _ = emit_command(app, "hide", &token);
    }
}

fn emit_command(app: &AppHandle, command: &str, token: &str) -> Result<(), String> {
    // Only the currently mounted shell may bring the main window forward.
    let event = serde_json::json!({ "command": command, "token": token });
    app.emit_to("main", "focus-timer-command", event)
        .map_err(|error| error.to_string())
}

// Actual client rectangles in physical pixels. The main WebView converts the
// difference to CSS pixels using its own (possibly different) display scale.
pub fn report_bounds(app: &AppHandle) {
    let Some(token) = current_token(app) else {
        return;
    };
    let (Some(main), Some(timer)) = (
        app.get_webview_window("main"),
        app.get_webview_window(FOCUS_WINDOW_LABEL),
    ) else {
        return;
    };
    let (Ok(origin), Ok(pos), Ok(size)) = (
        main.inner_position(),
        timer.inner_position(),
        timer.inner_size(),
    ) else {
        return;
    };
    let left = i64::from(pos.x) - i64::from(origin.x);
    let top = i64::from(pos.y) - i64::from(origin.y);
    let _ = app.emit_to("main", "focus-timer-bounds", serde_json::json!({
        "token":token, "left":left, "top":top, "right":left+i64::from(size.width), "bottom":top+i64::from(size.height)
    }));
}
