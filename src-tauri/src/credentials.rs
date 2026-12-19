#![cfg_attr(feature = "offline", allow(dead_code))]

#[cfg(windows)]
pub use vault::{
    delete_google_calendar, read, read_google_calendar, update, write_google_calendar,
};

#[cfg(not(windows))]
pub fn read_google_calendar(_account_sub: &str) -> Result<Option<(String, String)>, String> {
    Ok(None)
}

#[cfg(not(windows))]
pub fn write_google_calendar(
    _account_sub: &str,
    _refresh_token: &str,
    _scope: &str,
) -> Result<(), String> {
    Err("Persistent Google Calendar credentials are available in the Windows app.".into())
}

#[cfg(not(windows))]
pub fn delete_google_calendar(_account_sub: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
mod vault {
    use sha2::{Digest, Sha256};
    use windows::{
        core::{PCWSTR, PWSTR},
        Win32::{
            Foundation::ERROR_NOT_FOUND,
            Security::Credentials::{
                CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW,
                CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
            },
        },
    };

    const MAX_CALENDAR_CREDENTIAL_BYTES: usize = 2048;

    fn target(provider: &str) -> Result<Vec<u16>, String> {
        if !matches!(provider, "openai" | "gemini" | "claude" | "pip-relay" | "chatgpt-device") {
            return Err("Unknown AI provider.".into());
        }
        #[cfg(feature = "offline")]
        let target_name = format!("StudyFlowOffline/API/{provider}");
        #[cfg(not(feature = "offline"))]
        let target_name = format!("StudyFlow/API/{provider}");
        Ok(target_name.encode_utf16().chain([0]).collect())
    }

    fn calendar_target(account_sub: &str, scoped: bool) -> Result<Vec<u16>, String> {
        if account_sub.is_empty()
            || account_sub.len() > 256
            || !account_sub.bytes().all(|byte| byte.is_ascii_graphic())
        {
            return Err("Invalid Google account identifier.".into());
        }
        let digest = Sha256::digest(account_sub.as_bytes());
        let mut suffix = String::with_capacity(32);
        for byte in digest.iter().take(16) {
            use std::fmt::Write;
            let _ = write!(&mut suffix, "{byte:02x}");
        }
        let prefix = if scoped { "StudyFlow/Owner/v2" } else { "StudyFlow/GoogleCalendar/v1" };
        Ok(format!("{prefix}/{suffix}")
            .encode_utf16()
            .chain([0])
            .collect())
    }

    pub fn read(provider: &str) -> Result<Option<String>, String> {
        let target = target(provider)?;
        let mut credential = std::ptr::null_mut();
        // The target is NUL terminated. On success Windows owns the returned allocation
        // until CredFree is called.
        unsafe {
            match CredReadW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None, &mut credential) {
                Ok(()) => {
                    let entry = &*credential;
                    let result = if entry.CredentialBlobSize == 0 {
                        Ok(None)
                    } else {
                        let bytes = std::slice::from_raw_parts(
                            entry.CredentialBlob,
                            entry.CredentialBlobSize as usize,
                        );
                        String::from_utf8(bytes.to_vec())
                            .map(Some)
                            .map_err(|_| "Replace the unreadable saved key in AI Settings.".into())
                    };
                    CredFree(credential.cast());
                    result
                }
                Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => Ok(None),
                Err(_) => Err("StudyFlow could not read Windows Credential Manager.".into()),
            }
        }
    }

    pub fn update(provider: &str, key: Option<String>) -> Result<(), String> {
        let mut target = target(provider)?;
        let Some(key) = key else {
            // Windows reads the NUL-terminated target during the call.
            return match unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) } {
                Ok(()) => Ok(()),
                Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => Ok(()),
                Err(_) => Err("StudyFlow could not remove the key from Windows Credential Manager.".into()),
            };
        };
        let mut bytes = key.into_bytes();
        if bytes.is_empty() || bytes.len() > 512 || !bytes.iter().all(u8::is_ascii_graphic) {
            return Err("The API key contains unsupported characters.".into());
        }
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // Both buffers remain valid until CredWriteW returns.
        unsafe { CredWriteW(&credential, 0) }
            .map_err(|_| "StudyFlow could not save the key in Windows Credential Manager.".into())
    }

    pub fn read_google_calendar(account_sub: &str) -> Result<Option<(String, String)>, String> {
        read_slot(account_sub, false)
    }

    pub(super) fn read_slot(account_sub: &str, scoped: bool) -> Result<Option<(String, String)>, String> {
        let target = calendar_target(account_sub, scoped)?;
        let mut credential = std::ptr::null_mut();
        unsafe {
            match CredReadW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None, &mut credential) {
                Ok(()) => {
                    let entry = &*credential;
                    let result = if entry.CredentialBlobSize == 0 {
                        Ok(None)
                    } else {
                        let bytes = std::slice::from_raw_parts(
                            entry.CredentialBlob,
                            entry.CredentialBlobSize as usize,
                        );
                        let parsed = serde_json::from_slice::<serde_json::Value>(bytes).map_err(|_| {
                            "Reconnect Google Calendar to refresh your saved credential.".to_string()
                        });
                        match parsed {
                            Ok(value) => {
                                let stored_sub = value["account_sub"].as_str().unwrap_or("");
                                let refresh_token = value["refresh_token"].as_str().unwrap_or("");
                                let scope = value["scope"].as_str().unwrap_or("");
                                if stored_sub != account_sub
                                    || refresh_token.is_empty()
                                    || scope.is_empty()
                                {
                                    Err("Saved Google Calendar credential does not match this account.".into())
                                } else {
                                    Ok(Some((refresh_token.to_string(), scope.to_string())))
                                }
                            }
                            Err(message) => Err(message),
                        }
                    };
                    CredFree(credential.cast());
                    result
                }
                Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => Ok(None),
                Err(_) => Err("StudyFlow could not read Windows Credential Manager.".into()),
            }
        }
    }

    pub fn write_google_calendar(
        account_sub: &str,
        refresh_token: &str,
        scope: &str,
    ) -> Result<(), String> {
        write_slot(account_sub, refresh_token, scope, false)
    }

    pub(super) fn write_slot(
        account_sub: &str,
        refresh_token: &str,
        scope: &str,
        scoped: bool,
    ) -> Result<(), String> {
        let mut target = calendar_target(account_sub, scoped)?;
        if refresh_token.is_empty()
            || refresh_token.len() > 1536
            || !refresh_token.bytes().all(|byte| byte.is_ascii_graphic())
        {
            return Err("Google returned an invalid refresh credential.".into());
        }
        if scope.is_empty() || scope.len() > 256 || scope.bytes().any(|byte| byte.is_ascii_control())
        {
            return Err("Google returned an invalid Calendar permission scope.".into());
        }
        let payload = serde_json::json!({
            "account_sub": account_sub,
            "refresh_token": refresh_token,
            "scope": scope,
        });
        let mut bytes = serde_json::to_vec(&payload)
            .map_err(|_| "StudyFlow could not encode the Google Calendar credential.".to_string())?;
        if bytes.is_empty() || bytes.len() > MAX_CALENDAR_CREDENTIAL_BYTES {
            return Err("Google Calendar credential exceeded Windows Credential Manager limits.".into());
        }
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        unsafe { CredWriteW(&credential, 0) }.map_err(|_| {
            "StudyFlow could not save the Google Calendar credential in Windows Credential Manager."
                .into()
        })
    }

    pub fn delete_google_calendar(account_sub: &str) -> Result<(), String> {
        delete_slot(account_sub, false)
    }

    pub(super) fn delete_slot(account_sub: &str, scoped: bool) -> Result<(), String> {
        let target = calendar_target(account_sub, scoped)?;
        match unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) } {
            Ok(()) => Ok(()),
            Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => Ok(()),
            Err(_) => {
                Err("StudyFlow could not remove the Google Calendar credential from Windows Credential Manager.".into())
            }
        }
    }
}

// Device-local credential slots. Service, enrollment and immutable workspace
// identity are separate dimensions. Never use an email or a caller's path.
#[cfg(windows)]
pub(crate) mod scoped {
    use super::vault;
    use studyflow_storage::account::Owner;
    pub enum Slot { Unlock, Firebase, Drive, Calendar }
    impl Slot {
        fn binding(&self, owner: &Owner, device: &str) -> Result<String,String> {
            use sha2::{Digest,Sha256};
            if device.trim().is_empty() { return Err("Missing enrollment.".into()); }
            let kind = match self {
                Self::Unlock => "unlock", Self::Firebase => "firebase",
                Self::Drive => "drive", Self::Calendar => "calendar",
            };
            let key = owner.key().map_err(|_| "Missing owner.")?;
            Ok(format!("sf2:{kind}:{key}:{:x}", Sha256::digest(device.as_bytes())))
        }
        pub fn store(&self, owner: &Owner, device: &str, secret: &str) -> Result<(),String> {
            vault::write_slot(&self.binding(owner,device)?,secret,"private-v2",true)
        }
        pub fn load(&self, owner: &Owner, device: &str) -> Result<Option<String>,String> {
            match vault::read_slot(&self.binding(owner,device)?,true)? {
                None => Ok(None),
                Some((secret,scope)) if scope=="private-v2" => Ok(Some(secret)),
                _ => Err("Credential scope mismatch.".into())
            }
        }
        pub fn forget(&self, owner: &Owner, device: &str) -> Result<(),String> {
            vault::delete_slot(&self.binding(owner,device)?,true)
        }
    }
}

/// Separate v2 Calendar storage from the legacy subject-only slot and other services.
pub(crate) fn calendar_owner_key(
    owner: &studyflow_storage::account::Owner,
    device: &str,
    subject: &str,
) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    if device.trim().is_empty() || subject.is_empty() {
        return Err("Calendar owner is unavailable.".into());
    }
    let key = owner.key().map_err(|_| "Calendar owner is unavailable.")?;
    let bytes = serde_json::to_vec(&(key, device, subject))
        .map_err(|_| "Calendar owner is unavailable.")?;
    Ok(format!("sf2:calendar:{:x}", Sha256::digest(bytes)))
}

pub(crate) fn read_owner_calendar(key: &str) -> Result<Option<(String, String)>, String> {
    #[cfg(windows)]
    return vault::read_slot(key, true);
    #[cfg(not(windows))]
    {
        let _ = key;
        Ok(None)
    }
}

pub(crate) fn write_owner_calendar(key: &str, token: &str, scope: &str) -> Result<(), String> {
    #[cfg(windows)]
    return vault::write_slot(key, token, scope, true);
    #[cfg(not(windows))]
    {
        let _ = (key, token, scope);
        Err(
            "Persistent Google Calendar credentials are available in the installed Windows app."
                .into(),
        )
    }
}

pub(crate) fn delete_owner_calendar(key: &str) -> Result<(), String> {
    #[cfg(windows)]
    return vault::delete_slot(key, true);
    #[cfg(not(windows))]
    {
        let _ = key;
        Ok(())
    }
}
