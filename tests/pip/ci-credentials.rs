// Used only in the isolated Windows acceptance build. Capture the step-scoped
// secret before Tauri starts any WebView or worker threads.
static KEY: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
pub fn initialize() {
    let key = std::env::var("GEMINI_API_KEY").ok().filter(|s| !s.trim().is_empty());
    std::env::remove_var("GEMINI_API_KEY");
    let _ = KEY.set(key);
}
pub fn read(provider: &str) -> Result<Option<String>, String> {
    Ok(if provider == "gemini" { KEY.get().cloned().flatten() } else { None })
}
pub fn update(_: &str, _: Option<String>) -> Result<(), String> {
    Err("Credential writes disabled in acceptance fixture".into())
}

// The Connected fixture links Calendar and owner-session code, but it must
// never open or mutate the runner's real credential vault.
const DISABLED: &str = "Account and Calendar credentials disabled in acceptance fixture";

pub fn read_google_calendar(_: &str) -> Result<Option<(String, String)>, String> {
    Ok(None)
}
pub fn write_google_calendar(_: &str, _: &str, _: &str) -> Result<(), String> {
    Err(DISABLED.into())
}
pub fn delete_google_calendar(_: &str) -> Result<(), String> {
    Err(DISABLED.into())
}
pub(crate) fn read_owner_calendar(_: &str) -> Result<Option<(String, String)>, String> {
    Ok(None)
}
pub(crate) fn write_owner_calendar(_: &str, _: &str, _: &str) -> Result<(), String> {
    Err(DISABLED.into())
}
pub(crate) fn delete_owner_calendar(_: &str) -> Result<(), String> {
    Err(DISABLED.into())
}
pub(crate) fn calendar_owner_key(
    _: &studyflow_storage::account::Owner,
    _: &str,
    _: &str,
) -> Result<String, String> {
    Err(DISABLED.into())
}

pub(crate) mod scoped {
    use super::DISABLED;
    use studyflow_storage::account::Owner;

    pub enum Slot {
        Unlock,
        Firebase,
    }
    impl Slot {
        pub fn store(&self, _: &Owner, _: &str, _: &str) -> Result<(), String> {
            Err(DISABLED.into())
        }
        pub fn load(&self, _: &Owner, _: &str) -> Result<Option<String>, String> {
            Ok(None)
        }
        pub fn forget(&self, _: &Owner, _: &str) -> Result<(), String> {
            Err(DISABLED.into())
        }
    }
}
