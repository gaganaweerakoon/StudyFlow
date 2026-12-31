use tauri::WebviewWindow;
#[cfg(windows)]
#[path = "reminder_windows.rs"]
mod platform;
#[cfg(windows)]
pub use platform::identify;

#[tauri::command]
pub fn reminder_startup(window: WebviewWindow, change: Option<bool>) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    #[cfg(windows)]
    {
        platform::startup(change)
    }
    #[cfg(not(windows))]
    {
        let _ = change;
        Err("Startup requires Windows.".into())
    }
}

#[tauri::command]
pub async fn reminder_enabled(window: WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    #[cfg(windows)]
    {
        use tauri::Manager;
        let identifier = window.app_handle().config().identifier.clone();
        platform::run(move || platform::enabled(&identifier)).await
    }
    #[cfg(not(windows))]
    {
        Ok(false)
    }
}

#[tauri::command]
pub async fn show_study_reminder(
    window: WebviewWindow,
    id: String,
    title: String,
    detail: String,
    silent: bool,
) -> Result<(), String> {
    if window.label() != "main"
        || !id.starts_with("pc:")
        || id.len() > 1024
        || title.len() > 256
        || detail.len() > 4096
    {
        return Err("Invalid reminder".into());
    }
    #[cfg(windows)]
    {
        use tauri::{Emitter, Manager};
        let app = window.app_handle().clone();
        let identifier = app.config().identifier.clone();
        let directory = app.path().app_local_data_dir().ok();
        let feedback = app.clone();
        let test = id == "pc:test";
        platform::run(move || {
            let icon = directory.as_deref().and_then(platform::logo);
            let key = id.clone();
            platform::notify(
                &identifier,
                &title,
                &detail,
                silent,
                &key,
                icon.as_deref(),
                move |read| {
                    if read && !test {
                        let _ = app.emit_to("main", "study-reminder-read", &id);
                    } else {
                        let _ = crate::focus_window::focus_main_window(app.clone());
                        let _ = app.emit_to("main", "study-reminder-open", &id);
                    }
                },
                move || {
                    if test {
                        let _ = feedback.emit_to("main", "study-reminder-test-failed", ());
                    }
                },
            )
        })
        .await
    }
    #[cfg(not(windows))]
    {
        let _ = silent;
        Err("Native alerts require Windows.".into())
    }
}
