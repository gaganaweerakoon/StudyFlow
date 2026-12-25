use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

static SHORTCUT: AtomicBool = AtomicBool::new(false);
static CAPTURING: AtomicBool = AtomicBool::new(false);
static OPENING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[cfg(windows)]
pub fn register(app: AppHandle) {
    std::thread::spawn(move || {
        crate::pip_snip::hotkey(
            |ok| SHORTCUT.store(ok, Ordering::Release),
            || {
                if !CAPTURING.load(Ordering::Acquire) {
                    let _ = app.emit_to("main", "pip-capture", ());
                }
            },
        )
    });
}

fn require(window: &WebviewWindow, label: &str) -> Result<(), String> {
    if window.label() == label {
        Ok(())
    } else {
        Err("Unexpected Pip window.".into())
    }
}

#[tauri::command]
pub fn pip_shortcut_available() -> bool {
    SHORTCUT.load(Ordering::Acquire)
}

#[tauri::command]
pub async fn open_pip_window(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    require(&window, "main")?;
    let _guard = OPENING.lock().await;
    let pip = if let Some(existing) = app.get_webview_window("pip") {
        existing
    } else {
        WebviewWindowBuilder::new(&app, "pip", WebviewUrl::App("index.html?window=pip".into()))
            .title("Pip · StudyFlow")
            .inner_size(460., 660.)
            .min_inner_size(340., 390.)
            .resizable(true)
            .disable_drag_drop_handler()
            .build()
            .map_err(|e| e.to_string())?
    };
    pip.unminimize().map_err(|e| e.to_string())?;
    pip.show().map_err(|e| e.to_string())?;
    pip.set_focus().map_err(|e| e.to_string())?;
    let _ = pip.emit_to("pip", "pip-focus", ());
    Ok(())
}

// The secondary view has no workspace host or persistence layer. The main
// window owns the current turn and validates every action against its state.
#[tauri::command]
pub fn pip_action(window: WebviewWindow, action: Value) -> Result<(), String> {
    require(&window, "pip")?;
    window
        .emit_to("main", "pip-action", action)
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn pip_view(window: WebviewWindow, view: Value) -> Result<(), String> {
    require(&window, "main")?;
    window
        .emit_to("pip", "pip-view", view)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn capture_for_pip(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<tauri::ipc::Response, String> {
    require(&window, "main")?;
    if CAPTURING.swap(true, Ordering::AcqRel) {
        return Err("Capture already in progress.".into());
    }
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            CAPTURING.store(false, Ordering::Release);
        }
    }
    let _reset = Reset;
    let pip = app
        .get_webview_window("pip")
        .filter(|p| p.is_visible().unwrap_or(false) && !p.is_minimized().unwrap_or(true));
    if let Some(p) = &pip {
        p.hide().map_err(|e| e.to_string())?;
    }
    #[cfg(windows)]
    let result = tauri::async_runtime::spawn_blocking(|| {
        // Isolate the Win32 message queue and its WM_QUIT from runtime workers.
        std::thread::spawn(crate::pip_snip::snip)
            .join()
            .unwrap_or_else(|_| Err("Capture interrupted.".into()))
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|s| s);
    #[cfg(not(windows))]
    let result: Result<Vec<u8>, String> = Err("Screen capture requires Windows.".into());
    if let Some(p) = pip {
        let _ = p.show();
        let _ = p.set_focus();
    }
    result.map(tauri::ipc::Response::new)
}
