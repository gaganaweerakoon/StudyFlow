use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

static SHORTCUT: AtomicBool = AtomicBool::new(false);
const IDLE: u8 = 0;
const SELECTING: u8 = 1;
const CANCELLED: u8 = 2;
static CAPTURE: AtomicU8 = AtomicU8::new(IDLE);

struct Selection;
impl Selection {
    fn start() -> Result<Self, String> {
        CAPTURE
            .compare_exchange(IDLE, SELECTING, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| "Capture already in progress.".into())
    }

    fn cancelled() -> bool {
        CAPTURE.load(Ordering::Acquire) == CANCELLED
    }
}
impl Drop for Selection {
    fn drop(&mut self) {
        CAPTURE.store(IDLE, Ordering::Release);
    }
}

pub fn cancel_selection() {
    // Do not let a duplicate selection start while the old native thread exits.
    let _ = CAPTURE.compare_exchange(SELECTING, CANCELLED, Ordering::AcqRel, Ordering::Acquire);
}

static INSTANCE: AtomicU64 = AtomicU64::new(0);

// Tauri capabilities limit plugin calls. App commands are exposed by default,
// so check the invoking webview *before* presenting anything to the handler.
pub struct GuardedIpc(pub tauri::Builder<tauri::Wry>);

fn allowed(label: &str, command: &str) -> bool {
    match label {
        "main" => true,
        "focus-timer" => matches!(
            command,
            "get_focus_overlay_state"
                | "get_focus_overlay_prefs"
                | "set_focus_overlay_expanded"
                | "save_focus_overlay_position"
                | "dispatch_focus_overlay_command"
                | "focus_main_window"
                | "close_focus_overlay"
        ),
        _ => false,
    }
}

impl GuardedIpc {
    pub fn invoke_handler(
        self,
        handler: impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
    ) -> tauri::Builder<tauri::Wry> {
        self.0.invoke_handler(move |invoke| {
            if !allowed(
                invoke.message.webview_ref().label(),
                invoke.message.command(),
            ) {
                invoke
                    .resolver
                    .reject("Command unavailable in this window.");
                return true;
            }
            handler(invoke)
        })
    }
}

#[cfg(windows)]
fn request_capture(app: &AppHandle) {
    if CAPTURE.load(Ordering::Acquire) == IDLE {
        let _ = app.emit_to("main", "pip-capture", ());
    }
}

#[cfg(windows)]
fn add_tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::{
        menu::{Menu, MenuItem},
        tray::TrayIconBuilder,
    };
    let Some(icon) = app.default_window_icon() else {
        return Ok(());
    };
    let open = MenuItem::with_id(app, "pip-open", "Open Pip", true, None::<&str>)?;
    let capture = MenuItem::with_id(app, "pip-capture", "Capture a region…", true, None::<&str>)?;
    let main = MenuItem::with_id(app, "pip-main", "Show StudyFlow", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &capture, &main])?;
    TrayIconBuilder::with_id("pip")
        .icon(icon.clone())
        .tooltip("StudyFlow · Pip")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "pip-open" => {
                let _ = app.emit_to("main", "pip-open", ());
            }
            "pip-capture" => request_capture(app),
            "pip-main" => {
                let _ = crate::focus_window::focus_main_window(app.clone());
            }
            _ => {}
        })
        .build(app)?;
    Ok(())
}

#[cfg(windows)]
pub fn register(app: AppHandle) {
    // Tray or shortcut failure must never block an offline startup.
    let _ = add_tray(&app);
    std::thread::spawn(move || {
        crate::pip_snip::hotkey(
            |ok| {
                SHORTCUT.store(ok, Ordering::Release);
                let _ = app.emit_to("main", "pip-shortcut", ok);
            },
            || request_capture(&app),
        );
    });
}

#[tauri::command]
pub fn pip_capture_supported() -> bool {
    cfg!(windows)
}

#[tauri::command]
pub fn pip_shortcut_available() -> bool {
    SHORTCUT.load(Ordering::Acquire)
}

// A blank related WebView hosts a React portal. Only main runs application
// code. No controller snapshots, draft IPC or secondary command surface.
static PENDING: AtomicU64 = AtomicU64::new(0);

pub(crate) fn remember(window: &WebviewWindow) {
    if window.is_minimized().unwrap_or(true) || window.is_maximized().unwrap_or(true) {
        return;
    }
    if let (Ok(dir), Ok(pos), Ok(size), Ok(scale)) = (
        window.path().app_local_data_dir(),
        window.outer_position(),
        window.inner_size(),
        window.scale_factor(),
    ) {
        let size = size.to_logical::<u32>(scale);
        let bounds = (pos.x, pos.y, size.width, size.height);
        if let Ok(data) = serde_json::to_vec(&bounds) {
            let _ = std::fs::write(dir.join("pip-bounds.json"), data);
        }
    }
}

fn restore(window: &WebviewWindow) -> Option<()> {
    let path = window
        .path()
        .app_local_data_dir()
        .ok()?
        .join("pip-bounds.json");
    let (x, y, width, height): (i32, i32, u32, u32) =
        serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    let monitors = window.available_monitors().ok()?;
    let monitor = monitors.iter().find(|m| {
        let area = m.work_area();
        x >= area.position.x
            && y >= area.position.y
            && x.saturating_sub(area.position.x) as u32 + 100 < area.size.width
            && y.saturating_sub(area.position.y) as u32 + 60 < area.size.height
    })?;
    let area = monitor.work_area();
    let max = area.size.to_logical::<u32>(monitor.scale_factor());
    let logical = tauri::LogicalSize::new(
        width.clamp(340, max.width.saturating_sub(20).max(340)),
        height.clamp(390, max.height.saturating_sub(48).max(390)),
    );
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .ok()?;
    window.set_size(logical).ok()?;
    let outer = window.outer_size().ok()?;
    let rightmost = area.position.x + area.size.width.saturating_sub(outer.width) as i32;
    let bottommost = area.position.y + area.size.height.saturating_sub(outer.height) as i32;
    window
        .set_position(tauri::PhysicalPosition::new(
            x.min(rightmost),
            y.min(bottommost),
        ))
        .ok()
}

pub fn create_main(
    app: &tauri::App,
    config: &tauri::utils::config::WindowConfig,
) -> tauri::Result<()> {
    use tauri::webview::NewWindowResponse;
    let handle = app.handle().clone();
    WebviewWindowBuilder::from_config(app, config)?
        .on_new_window(move |url, features| {
            if url.as_str() != "about:blank" || CAPTURE.load(Ordering::Acquire) != IDLE {
                return NewWindowResponse::Deny;
            }
            let generation = PENDING.swap(0, Ordering::AcqRel);
            if generation == 0 || handle.get_webview_window("pip").is_some() {
                return NewWindowResponse::Deny;
            }
            let Ok(window) = WebviewWindowBuilder::new(&handle, "pip", WebviewUrl::External(url))
                .window_features(features)
                .title("Pip · StudyFlow")
                .inner_size(480., 700.)
                .min_inner_size(340., 390.)
                .resizable(true)
                .visible(false)
                .focused(false)
                .disable_drag_drop_handler()
                .on_navigation(|url| url.as_str() == "about:blank")
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .build()
            else {
                return NewWindowResponse::Deny;
            };
            restore(&window);
            let app = handle.clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::CloseRequested { .. } => {
                    if let Some(pip) = app.get_webview_window("pip") {
                        remember(&pip);
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    if INSTANCE.load(Ordering::Acquire) == generation {
                        cancel_selection();
                    }
                    let _ = app.emit_to("main", "pip-closed", generation);
                }
                _ => {}
            });
            NewWindowResponse::Create { window }
        })
        .build()?;
    Ok(())
}

#[tauri::command]
pub fn open_pip_window(app: AppHandle) -> Result<u64, String> {
    if CAPTURE.load(Ordering::Acquire) != IDLE {
        return Err("Finish the selection first.".into());
    }
    if let Some(stale) = app.get_webview_window("pip") {
        // The owner lost its WindowProxy (e.g. WebView reload).
        remember(&stale);
        stale.destroy().map_err(|e| e.to_string())?;
    }
    let generation = INSTANCE.fetch_add(1, Ordering::AcqRel) + 1;
    PENDING.store(generation, Ordering::Release);
    Ok(generation)
}

#[tauri::command]
pub fn pip_window_state(app: AppHandle, generation: u64, close: bool) -> Result<(), String> {
    if generation != INSTANCE.load(Ordering::Acquire) {
        return Err("Expired Pip window.".into());
    }
    if close {
        PENDING.store(0, Ordering::Release);
    }
    let pip = app
        .get_webview_window("pip")
        .ok_or("Pip isn't available.")?;
    if close {
        remember(&pip);
        return pip.destroy().map_err(|e| e.to_string());
    }
    // A tray activation must not expose a previously minimized Pip over a crop.
    if CAPTURE.load(Ordering::Acquire) != IDLE {
        return Err("Finish the selection first.".into());
    }
    pip.unminimize().map_err(|e| e.to_string())?;
    pip.show().map_err(|e| e.to_string())?;
    pip.set_focus().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn cancel_pip_capture() {
    cancel_selection();
}

#[tauri::command]
pub async fn capture_for_pip(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let _selection = Selection::start()?;
    #[cfg(windows)]
    let exclude = ["pip", "focus-timer"]
        .into_iter()
        .filter_map(|label| app.get_webview_window(label))
        .map(|window| {
            window
                .hwnd()
                .map(|handle| handle.0 as isize)
                .map_err(|e| e.to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    #[cfg(not(windows))]
    let _ = app;
    #[cfg(windows)]
    let result = tauri::async_runtime::spawn_blocking(move || {
        // Isolate the Win32 message queue and its WM_QUIT from runtime workers.
        std::thread::spawn(move || crate::pip_snip::snip(&exclude, Selection::cancelled))
            .join()
            .unwrap_or_else(|_| Err("Capture interrupted.".into()))
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|s| s);
    #[cfg(not(windows))]
    let result: Result<Vec<u8>, String> = Err("Screen capture requires Windows.".into());
    if Selection::cancelled() {
        return Ok(tauri::ipc::Response::new(Vec::new()));
    }
    result.map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::{allowed, cancel_selection, Selection};

    #[test]
    fn suppress_duplicate_capture_until_cancel_finishes() {
        let first = Selection::start().unwrap();
        assert!(Selection::start().is_err());
        cancel_selection();
        assert!(Selection::cancelled());
        assert!(Selection::start().is_err());
        drop(first);
        let _next = Selection::start().unwrap();
        assert!(!Selection::cancelled());
    }

    #[test]
    fn secondary_window_has_no_app_commands() {
        assert!(!allowed("pip", "pip_action"));
        for command in [
            "assistant_chat",
            "stage_assistant_chat",
            "update_assistant_key",
            "assistant_saved_providers",
            "save_snapshot",
            "load_snapshot",
            "capture_for_pip",
            "cancel_pip_capture",
            "pip_window_state",
            "open_pip_window",
            "future_command",
        ] {
            assert!(!allowed("pip", command));
            assert!(!allowed("focus-timer", command));
            assert!(!allowed("unknown", command));
            assert!(allowed("main", command));
        }
    }
}
