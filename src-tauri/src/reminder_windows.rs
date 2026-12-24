use std::{collections::VecDeque, sync::Mutex};
use windows::{
    core::{w, HSTRING, PCWSTR},
    Data::Xml::Dom::XmlDocument,
    Foundation::TypedEventHandler,
    Win32::{Foundation::ERROR_FILE_NOT_FOUND, System::Registry::*},
    UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager},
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
}

// Keep the event sources alive while Windows holds the visible notifications.
static RECENT: Mutex<VecDeque<ToastNotification>> = Mutex::new(VecDeque::new());

pub fn enabled(app_id: &str) -> windows::core::Result<bool> {
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?;
    Ok(notifier.Setting()? == NotificationSetting::Enabled)
}

pub fn notify(
    app_id: &str,
    title: &str,
    detail: &str,
    silent: bool,
    open: impl Fn() + Send + Sync + 'static,
) -> windows::core::Result<()> {
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?;
    if notifier.Setting()? != NotificationSetting::Enabled {
        return Err(windows::core::Error::new(
            windows::Win32::Foundation::E_ACCESSDENIED,
            "Windows notifications are disabled.",
        ));
    }
    let xml = XmlDocument::new()?;
    let audio = if silent {
        r#"<audio silent="true"/>"#
    } else {
        ""
    };
    let content = format!(
        r#"<toast><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual>{audio}</toast>"#,
        escape(title),
        escape(detail)
    );
    xml.LoadXml(&HSTRING::from(content))?;
    let toast = ToastNotification::CreateToastNotification(&xml)?;
    toast.Activated(&TypedEventHandler::new(move |_, _| {
        open();
        Ok(())
    }))?;
    notifier.Show(&toast)?;
    let mut recent = RECENT.lock().unwrap_or_else(|e| e.into_inner());
    if recent.len() >= 32 {
        recent.pop_front();
    }
    recent.push_back(toast);
    Ok(())
}
