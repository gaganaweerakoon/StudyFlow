use std::{collections::VecDeque, sync::Mutex};
use windows::{
    core::{w, IInspectable, Interface, HSTRING, PCWSTR},
    Data::Xml::Dom::XmlDocument,
    Foundation::TypedEventHandler,
    Win32::{
        Foundation::ERROR_FILE_NOT_FOUND,
        System::{
            Registry::*,
            WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        },
    },
    UI::Notifications::{
        NotificationSetting, ToastActivatedEventArgs, ToastNotification, ToastNotificationManager,
        ToastNotifier,
    },
};

const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
const NAME: PCWSTR = w!("StudyFlow Offline");

// Single, fixed, per-user value. Neither paths nor arguments come from the WebView.
pub fn startup(change: Option<bool>) -> Result<bool, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let command = format!("\"{}\"", exe.to_str().ok_or("Invalid executable path")?);
    let wide: Vec<u16> = command.encode_utf16().chain(Some(0)).collect();
    let bytes = (wide.len() * 2) as u32;
    let error = |e: windows::core::Error| e.to_string();
    unsafe {
        if change == Some(true) {
            if wide.len() > 260 {
                return Err("The Windows startup path is too long.".into());
            }
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                RUN,
                NAME,
                REG_SZ.0,
                Some(wide.as_ptr().cast()),
                bytes,
            )
            .ok()
            .map_err(error)?;
        } else if change == Some(false) {
            let status = RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, NAME);
            if status != ERROR_FILE_NOT_FOUND {
                status.ok().map_err(error)?;
            }
        }
        let mut data = [0u16; 512];
        let mut size = std::mem::size_of_val(&data) as u32;
        let status = RegGetValueW(
            HKEY_CURRENT_USER,
            RUN,
            NAME,
            RRF_RT_REG_SZ,
            None,
            Some(data.as_mut_ptr().cast()),
            Some(&mut size),
        );
        if status == ERROR_FILE_NOT_FOUND {
            return Ok(false);
        }
        status.ok().map_err(error)?;
        Ok(size == bytes && data.get(..wide.len()) == Some(wide.as_slice()))
    }
}

fn escape(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

// Tauri can dispatch commands on a thread without a Windows Runtime apartment.
// Initialize each blocking worker once and balance it on that same thread at exit.
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() };
    }
}

thread_local! {
    static APARTMENT: windows::core::Result<Apartment> =
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map(|_| Apartment);
}

pub async fn run<T: Send + 'static>(
    action: impl FnOnce() -> windows::core::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        APARTMENT.with(|apartment| {
            if let Err(e) = apartment {
                return Err(format!("WinRT initialization 0x{:08X}", e.code().0));
            }
            action().map_err(|e| format!("Windows notification 0x{:08X}", e.code().0))
        })
    })
    .await
    .map_err(|_| "Windows notification worker unavailable".to_string())?
}

// Keep the event sources alive while Windows holds the visible notifications.
static RECENT: Mutex<VecDeque<ToastNotification>> = Mutex::new(VecDeque::new());

fn can_submit(notifier: &ToastNotifier) -> windows::core::Result<bool> {
    match notifier.Setting() {
        Ok(setting) => Ok(setting == NotificationSetting::Enabled),
        // A newly registered sender may have no per-app preference yet.
        // Let Windows evaluate the first Show. Never change an OS preference
        // or ignore an explicit block, access error or failed submission.
        Err(e) if e.code().0 as u32 == 0x80070490 => Ok(true), // HRESULT_FROM_WIN32(ERROR_NOT_FOUND)
        Err(e) => Err(e),
    }
}

pub fn enabled(app_id: &str) -> windows::core::Result<bool> {
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?;
    can_submit(&notifier)
}

// Use the installed AUMID for both the taskbar and the notification sender.
// Derive the logo URI locally, never from a WebView-provided file path.
pub fn identify(app_id: &str) {
    let wide: Vec<u16> = app_id.encode_utf16().chain(Some(0)).collect();
    unsafe {
        windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(wide.as_ptr());
    }
}

pub fn logo(dir: &std::path::Path) -> Option<String> {
    let path = dir.join("studyflow-toast.png");
    let icon = include_bytes!("../icons/icon.png");
    if std::fs::read(&path).ok().as_deref() != Some(icon.as_slice()) {
        std::fs::write(&path, icon).ok()?;
    }
    url::Url::from_file_path(path).ok().map(String::from)
}

fn markup(id: &str, title: &str, detail: &str, silent: bool, logo: Option<&str>) -> String {
    let image = logo
        .map(|uri| {
            format!(
                r#"<image placement="appLogoOverride" src="{}" alt="StudyFlow"/>"#,
                escape(uri)
            )
        })
        .unwrap_or_default();
    let audio = if silent {
        r#"<audio silent="true"/>"#
    } else {
        ""
    };
    let (context, action) = match id.split(':').nth(1) {
        Some("test") => ("StudyFlow · Delivery check", "Notification settings"),
        Some("before" | "bed") => ("StudyFlow · Planner", "View session"),
        Some("rest" | "overtime") => ("StudyFlow · Focus timer", "Open timer"),
        Some("today") => ("StudyFlow · Daily briefing", "View today"),
        Some("backup") => ("StudyFlow · Backup", "Check backup"),
        _ => ("StudyFlow · Reminder", "Open StudyFlow"),
    };
    let read = if id == "pc:test" {
        ""
    } else {
        r#"<action content="Mark as read" arguments="read" activationType="foreground"/>"#
    };
    format!(
        r#"<toast launch="open"><visual><binding template="ToastGeneric">{image}<text>{}</text><text>{}</text><text placement="attribution">{context}</text></binding></visual><actions><action content="{action}" arguments="open" activationType="foreground"/>{read}</actions>{audio}</toast>"#,
        escape(title),
        escape(detail)
    )
}

pub fn notify(
    app_id: &str,
    title: &str,
    detail: &str,
    silent: bool,
    id: &str,
    logo: Option<&str>,
    activate: impl Fn(bool) + Send + Sync + 'static,
    failed: impl Fn() + Send + Sync + 'static,
) -> windows::core::Result<()> {
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?;
    if !can_submit(&notifier)? {
        return Err(windows::core::Error::new(
            windows::Win32::Foundation::E_ACCESSDENIED,
            "Windows notifications are disabled.",
        ));
    }
    let xml = XmlDocument::new()?;
    let content = markup(id, title, detail, silent, logo);
    xml.LoadXml(&HSTRING::from(content))?;
    let toast = ToastNotification::CreateToastNotification(&xml)?;
    if id == "pc:test" {
        toast.SetTag(&HSTRING::from("delivery-test"))?;
    }
    toast.Failed(&TypedEventHandler::new(move |_, _| {
        failed();
        Ok(())
    }))?;
    toast.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(
        move |_, args| {
            let read = args
                .as_ref()
                .and_then(|a| a.cast::<ToastActivatedEventArgs>().ok())
                .and_then(|a| a.Arguments().ok())
                .is_some_and(|a| a == "read");
            activate(read);
            Ok(())
        },
    ))?;
    notifier.Show(&toast)?;
    let mut recent = RECENT.lock().unwrap_or_else(|e| e.into_inner());
    if recent.len() >= 32 {
        recent.pop_front();
    }
    recent.push_back(toast);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn toast_escapes_values_respects_sound_and_uses_fixed_actions() {
        let xml = markup(
            "pc:before:private",
            "A < B",
            "&\u{0}C",
            true,
            Some("file:///icon.png"),
        );
        assert!(xml.contains("A &lt; B") && xml.contains("&amp;C"));
        assert!(xml.contains("appLogoOverride") && xml.contains("View session"));
        assert!(xml.contains("Mark as read") && xml.contains("silent="));
        assert!(!xml.contains("private"));
        let test = markup("pc:test", "Test", "Hello", false, None);
        assert!(!test.contains("Mark as read") && !test.contains("silent="));
        assert!(test.contains("Notification settings"));
    }
}
