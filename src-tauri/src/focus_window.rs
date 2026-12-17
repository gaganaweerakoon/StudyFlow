use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Size, State, WebviewUrl,
    WebviewWindowBuilder,
};

pub const FOCUS_WINDOW_LABEL: &str = "focus-timer";
const COMPACT_WIDTH: f64 = 268.0;
const COMPACT_HEIGHT: f64 = 68.0;
const EXPANDED_WIDTH: f64 = 328.0;
const EXPANDED_HEIGHT: f64 = 224.0;
const EDGE_MARGIN: f64 = 16.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusOverlayPrefs {
    pub x: Option<f64>,
    pub y: Option<f64>,
    #[serde(default)]
    pub expanded: bool,
}

impl Default for FocusOverlayPrefs {
    fn default() -> Self {
        Self {
            x: None,
            y: None,
            expanded: false,
        }
    }
}

#[derive(Default)]
pub struct FocusOverlayState {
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

/// Clamps a logical `(x, y)` top-left window position onto the closest available monitor,
/// accounting for multi-monitor origins, disconnected displays, and per-monitor DPI scaling.
fn clamp_logical_position(
    app: &AppHandle,
    desired_x: Option<f64>,
    desired_y: Option<f64>,
    width: f64,
    height: f64,
) -> (f64, f64) {
    let monitors = app.available_monitors().unwrap_or_default();
    if monitors.is_empty() {
        return (desired_x.unwrap_or(24.0).max(0.0), desired_y.unwrap_or(24.0).max(0.0));
    }

    let bounds: Vec<(f64, f64, f64, f64)> = monitors
        .iter()
        .map(|monitor| {
            let scale = monitor.scale_factor().max(0.5);
            let origin = monitor.position();
            let size = monitor.size();
            let left = (origin.x as f64) / scale;
            let top = (origin.y as f64) / scale;
            let right = left + (size.width as f64) / scale;
            let bottom = top + (size.height as f64) / scale;
            (left, top, right, bottom)
        })
        .collect();

    // Default to bottom-right of primary monitor (or first monitor)
    let primary_bounds = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| {
            let scale = monitor.scale_factor().max(0.5);
            let origin = monitor.position();
            let size = monitor.size();
            let left = (origin.x as f64) / scale;
            let top = (origin.y as f64) / scale;
            (
                left,
                top,
                left + (size.width as f64) / scale,
                top + (size.height as f64) / scale,
            )
        })
        .unwrap_or(bounds[0]);

    let (x, y) = match (desired_x, desired_y) {
        (Some(x), Some(y)) if x.is_finite() && y.is_finite() => (x, y),
        _ => (
            primary_bounds.2 - width - EDGE_MARGIN,
            primary_bounds.3 - height - EDGE_MARGIN - 40.0,
        ),
    };

    // Find monitor containing window center, else nearest monitor (handles disconnected displays)
    let cx = x + width * 0.5;
    let cy = y + height * 0.5;
    let target = bounds
        .iter()
        .copied()
        .find(|&(l, t, r, b)| cx >= l && cx <= r && cy >= t && cy <= b)
        .unwrap_or_else(|| {
            bounds
                .iter()
                .copied()
                .min_by(|a, b| {
                    let da = (cx.clamp(a.0, a.2) - cx).powi(2) + (cy.clamp(a.1, a.3) - cy).powi(2);
                    let db = (cx.clamp(b.0, b.2) - cx).powi(2) + (cy.clamp(b.1, b.3) - cy).powi(2);
                    da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
                })
                .unwrap_or(primary_bounds)
        });

    let max_x = (target.2 - width - 8.0).max(target.0 + 8.0);
    let max_y = (target.3 - height - 8.0).max(target.1 + 8.0);
    (
        x.clamp(target.0 + 8.0, max_x),
        y.clamp(target.1 + 8.0, max_y),
    )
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
    let mut prefs = current_prefs(&app, &state);
    if let Some(flag) = expanded {
        prefs.expanded = flag;
        let _ = save_prefs_to_disk(&app, &prefs);
        if let Ok(mut guard) = state.prefs.lock() {
            *guard = Some(prefs.clone());
        }
    }

    let (width, height) = dimensions_for(prefs.expanded);
    let (x, y) = clamp_logical_position(&app, prefs.x, prefs.y, width, height);

    if let Some(window) = app.get_webview_window(FOCUS_WINDOW_LABEL) {
        let _ = window.set_always_on_top(true);
        let _ = window.set_size(Size::Logical(LogicalSize::new(width, height)));
        let _ = window.set_position(Position::Logical(LogicalPosition::new(x, y)));
        let _ = window.show();
        // Deliberately do NOT call set_focus() so the overlay never steals focus
        if let Ok(guard) = state.last_payload.lock() {
            if let Some(payload) = guard.as_ref() {
                let _ = app.emit_to(FOCUS_WINDOW_LABEL, "focus-timer-state", payload.clone());
            }
        }
        return Ok(prefs);
    }

    let window = WebviewWindowBuilder::new(
        &app,
        FOCUS_WINDOW_LABEL,
        WebviewUrl::App("index.html?window=focus-timer".into()),
    )
    .title("StudyFlow Focus Timer")
    .inner_size(width, height)
    .position(x, y)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .visible(true)
    .build()
    .map_err(|error| error.to_string())?;

    let _ = window.set_always_on_top(true);
    Ok(prefs)
}

#[tauri::command]
pub fn close_focus_overlay(app: AppHandle) -> Result<(), String> {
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

    let (width, height) = dimensions_for(expanded);
    if let Some(window) = app.get_webview_window(FOCUS_WINDOW_LABEL) {
        if let Ok(scale) = window.scale_factor() {
            if let Ok(pos) = window.outer_position() {
                let scale = scale.max(0.5);
                prefs.x = Some((pos.x as f64) / scale);
                prefs.y = Some((pos.y as f64) / scale);
            }
        }
        let (x, y) = clamp_logical_position(&app, prefs.x, prefs.y, width, height);
        prefs.x = Some(x);
        prefs.y = Some(y);
        let _ = window.set_size(Size::Logical(LogicalSize::new(width, height)));
        let _ = window.set_position(Position::Logical(LogicalPosition::new(x, y)));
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
    x: f64,
    y: f64,
) -> Result<FocusOverlayPrefs, String> {
    let mut prefs = current_prefs(&app, &state);
    let (width, height) = dimensions_for(prefs.expanded);
    let (cx, cy) = clamp_logical_position(&app, Some(x), Some(y), width, height);
    prefs.x = Some(cx);
    prefs.y = Some(cy);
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
pub fn dispatch_focus_overlay_command(app: AppHandle, command: String) -> Result<(), String> {
    const ALLOWED: &[&str] = &["toggle", "finish", "hide", "return_to_app", "take_break", "end_break"];
    if !ALLOWED.contains(&command.as_str()) {
        return Err("Unsupported focus overlay command.".into());
    }
    if command == "return_to_app" {
        let _ = focus_main_window(app.clone());
    }
    if command == "hide" {
        let _ = close_focus_overlay(app.clone());
    }
    app.emit_to("main", "focus-timer-command", command)
        .map_err(|error| error.to_string())
}
