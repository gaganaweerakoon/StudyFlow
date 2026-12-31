use serde_json::Value;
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
static OPENING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

// Tauri capabilities limit plugin calls. App commands are exposed by default,
// so check the invoking webview *before* presenting anything to the handler.
pub struct GuardedIpc(pub tauri::Builder<tauri::Wry>);

fn allowed(label: &str, command: &str) -> bool {
    match label {
        "main" => command != "pip_action",
        "pip" => command == "pip_action",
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
                // WebView2 creation can deadlock in a synchronous menu handler.
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if activate(&app).await.is_err() {
                        let _ = crate::focus_window::focus_main_window(app);
                    }
                });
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

#[tauri::command]
pub async fn open_pip_window(app: AppHandle) -> Result<(), String> {
    activate(&app).await
}

async fn activate(app: &AppHandle) -> Result<(), String> {
    let _guard = OPENING.lock().await;
    if app.get_webview_window("main").is_none() {
        return Err("StudyFlow is closing.".into());
    }
    let pip = if let Some(existing) = app.get_webview_window("pip") {
        existing
    } else {
        let generation = INSTANCE.fetch_add(1, Ordering::AcqRel) + 1;
        let query = format!("window=pip&instance={generation}");
        let url = WebviewUrl::App(format!("index.html?{query}").into());
        let origin = app
            .get_webview_window("main")
            .ok_or("StudyFlow is closing.")?
            .url()
            .map_err(|_| "Could not verify StudyFlow.")?;
        let directory = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("pip-webview");
        let pip = WebviewWindowBuilder::new(app, "pip", url)
            .title("Pip · StudyFlow")
            .inner_size(460., 660.)
            .min_inner_size(340., 390.)
            .resizable(true)
            .disable_drag_drop_handler()
            .data_directory(directory)
            .incognito(true)
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .on_navigation(move |url| {
                url.scheme() == origin.scheme()
                    && url.host_str() == origin.host_str()
                    && url.port() == origin.port()
                    && url.path() == "/index.html"
                    && url.query() == Some(query.as_str())
            })
            .build()
            .map_err(|e| e.to_string())?;
        let handle = app.clone();
        pip.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if INSTANCE.load(Ordering::Acquire) == generation {
                    cancel_selection();
                }
                let _ = handle.emit_to("main", "pip-closed", generation);
            }
        });
        if app.get_webview_window("main").is_none() {
            let _ = pip.destroy();
            return Err("StudyFlow is closing.".into());
        }
        pip
    };
    pip.unminimize().map_err(|e| e.to_string())?;
    pip.show().map_err(|e| e.to_string())?;
    pip.set_focus().map_err(|e| e.to_string())?;
    let _ = pip.emit_to("pip", "pip-focus", ());
    Ok(())
}

// Native generation survives webview reloads. Bind to the sender URL so a
// queued ready event cannot take over the next window with the same label.
#[tauri::command]
pub fn pip_action(window: WebviewWindow, mut action: Value) -> Result<(), String> {
    let generation = INSTANCE.load(Ordering::Acquire);
    let url = window.url().map_err(|_| "Disconnected from StudyFlow.")?;
    if url.query() != Some(format!("window=pip&instance={generation}").as_str())
        || !matches!(
            action.get("type").and_then(Value::as_str),
            Some("ready" | "draft" | "send" | "stop" | "expand" | "new" | "remove" | "capture")
        )
    {
        return Err("Expired Pip window.".into());
    }
    action["instance"] = generation.into();
    window
        .emit_to("main", "pip-action", action)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pip_view(window: WebviewWindow, view: Value) -> Result<(), String> {
    if view.get("instance").and_then(Value::as_u64) != Some(INSTANCE.load(Ordering::Acquire)) {
        return Err("Expired Pip projection.".into());
    }
    window
        .emit_to("pip", "pip-view", view)
        .map_err(|e| e.to_string())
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
    fn secondary_window_only_forwards_intent() {
        assert!(allowed("pip", "pip_action"));
        assert!(!allowed("main", "pip_action"));
        for command in [
            "assistant_chat",
            "stage_assistant_chat",
            "update_assistant_key",
            "assistant_saved_providers",
            "save_snapshot",
            "load_snapshot",
            "capture_for_pip",
            "cancel_pip_capture",
            "pip_view",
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
