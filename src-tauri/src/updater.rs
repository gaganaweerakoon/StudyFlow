use crate::WorkspaceDatabase;
use serde::Serialize;
use std::sync::Mutex;
use studyflow_delta::{self as delta, install, Envelope, Plan};

use std::time::{Duration, Instant};
use studyflow_storage::Storage;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

const ALLOWED_REPO_PATH_PREFIX: &str = "/gaganaweerakoon/StudyFlow";

#[derive(Default)]
pub struct UpdaterState {
    pending: Mutex<Option<Candidate>>,
    ready: Mutex<Option<(Candidate, Vec<u8>, bool)>>,
    backup: Mutex<Option<String>>,
    busy: tokio::sync::Mutex<()>,
}

struct Candidate {
    update: Update,
    delta: Option<(Envelope, Plan)>,
    full_size: u64,
}
fn public_key() -> String {
    serde_json::from_str::<serde_json::Value>(
        include_str!("../tauri.offline.conf.json").trim_start_matches('\u{feff}'),
    )
    .ok()
    .and_then(|v| {
        v.pointer("/plugins/updater/pubkey")?
            .as_str()
            .map(String::from)
    })
    .unwrap_or_default()
}

pub fn run_helper() -> bool {
    cfg!(all(windows, target_arch = "x86_64", feature = "offline"))
        && install::helper(&public_key(), env!("CARGO_PKG_VERSION"))
}

#[tauri::command]
pub fn acknowledge_update_start(window: tauri::WebviewWindow) -> bool {
    window.label() == "main" && cfg!(all(windows, feature = "offline")) && install::started()
}

#[derive(Debug, Serialize)]
pub struct UpdateCheckResponse {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub body: Option<String>,
    pub date: Option<String>,
    pub size_bytes: Option<u64>,
    pub full_size_bytes: Option<u64>,
    pub differential: bool,
}

#[derive(Debug, Clone, Serialize)]
struct DownloadProgressPayload {
    downloaded: u64,
    total: Option<u64>,
    speed_bps: u64,
}

pub fn validate_github_url(raw: &str) -> Result<url::Url, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|_| "Invalid URL.".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Only HTTPS links are permitted.".into());
    }
    if parsed.host_str() != Some("github.com") {
        return Err("Only StudyFlow GitHub links are permitted.".into());
    }
    let path = parsed.path();
    let allowed_exact = path.eq_ignore_ascii_case(ALLOWED_REPO_PATH_PREFIX);
    let allowed_subpath = path.len() > ALLOWED_REPO_PATH_PREFIX.len()
        && path[..ALLOWED_REPO_PATH_PREFIX.len()].eq_ignore_ascii_case(ALLOWED_REPO_PATH_PREFIX)
        && path.as_bytes()[ALLOWED_REPO_PATH_PREFIX.len()] == b'/';
    if !allowed_exact && !allowed_subpath {
        return Err("Only gaganaweerakoon/StudyFlow GitHub pages are permitted.".into());
    }
    Ok(parsed)
}

pub fn sanitize_version_tag(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '.' || *ch == '-' || *ch == '_')
        .take(32)
        .collect();
    if cleaned.is_empty() {
        "unknown".into()
    } else {
        cleaned
    }
}

async fn fetch_remote_content_length(download_url: &url::Url) -> Option<u64> {
    if download_url.scheme() != "https" {
        return None;
    }
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(10))
        .build()
        .ok()?;
    let response = client.head(download_url.clone()).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    response
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)?
        .to_str()
        .ok()?
        .parse()
        .ok()
}

#[tauri::command]
pub async fn check_for_app_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<UpdateCheckResponse, String> {
    let _lock = state
        .busy
        .try_lock()
        .map_err(|_| "An update is already in progress")?;
    let current_version = app.package_info().version.to_string();
    let updater = app
        .updater()
        .map_err(|error| format!("Updater is not configured for this build: {error}"))?;

    let maybe_update = updater
        .check()
        .await
        .map_err(|error| format!("Update check failed: {error}"))?;

    let Some(update) = maybe_update else {
        *state.pending.lock().map_err(|e| e.to_string())? = None;
        return Ok(UpdateCheckResponse {
            available: false,
            current_version,
            version: None,
            body: None,
            date: None,
            size_bytes: None,
            full_size_bytes: None,
            differential: false,
        });
    };

    if update.download_url.scheme() != "https" {
        return Err("Blocked insecure non-HTTPS update download URL.".into());
    }

    validate_github_url(update.download_url.as_str())?;
    let size_bytes = match update
        .raw_json
        .pointer("/platforms/windows-x86_64/size")
        .and_then(|v| v.as_u64())
    {
        Some(size) if size > 0 => Some(size),
        _ => fetch_remote_content_length(&update.download_url).await,
    };
    let full_size = size_bytes
        .filter(|s| *s <= delta::MAX_FILE)
        .ok_or("Installer size unavailable. Check for updates again.")?;
    let offline = app.config().identifier == delta::PRODUCT;
    if offline
        && (delta::stable(&update.version)? <= delta::stable(&current_version)?
            || update.download_url.as_str() != delta::installer_url(&update.version))
    {
        return Err("Unexpected Windows release".into());
    }
    // Metadata is optional for old feeds. No network request for a baseline.
    let mut selected = None;
    let mut size = full_size;
    if offline && cfg!(all(windows, target_arch = "x86_64", feature = "offline")) {
        if let Some(value) = update.raw_json.get("studyflow_delta") {
            let data = value.clone();
            let signature = update.signature.clone();
            let version = update.version.clone();
            let current = current_version.clone();
            if let Ok(Some((env, plan, bytes))) = tauri::async_runtime::spawn_blocking(move || {
                let env: Envelope = serde_json::from_value(data).ok()?;
                let plan = env.authenticate(&public_key()).ok()?;
                if plan.version != version
                    || plan.signature != signature
                    || plan.installer.size != full_size
                    || !plan.patches.iter().any(|p| p.from == current)
                {
                    return None;
                }
                let base = delta::read_file(&install::installed().ok()?, delta::MAX_FILE).ok()?;
                let bytes = plan.select(&current, &base).ok()?.patch.size;
                Some((env, plan, bytes))
            })
            .await
            {
                selected = Some((env, plan));
                size = bytes;
            }
        }
    }
    let response = UpdateCheckResponse {
        available: true,
        current_version,
        version: Some(update.version.clone()),
        body: update.body.clone(),
        date: update.date.map(|d| d.to_string()),
        size_bytes: Some(size),
        full_size_bytes: Some(full_size),
        differential: selected.is_some(),
    };
    *state.pending.lock().map_err(|e| e.to_string())? = Some(Candidate {
        update,
        delta: selected,
        full_size,
    });
    *state.ready.lock().map_err(|e| e.to_string())? = None;
    *state.backup.lock().map_err(|e| e.to_string())? = None;
    Ok(response)
}

async fn fetch(app: &AppHandle, url: &str, size: u64) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 5
                && attempt.url().scheme() == "https"
                && matches!(
                    attempt.url().host_str(),
                    Some(
                        "github.com"
                            | "release-assets.githubusercontent.com"
                            | "objects.githubusercontent.com"
                    )
                )
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|_| "Could not open update connection")?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|_| "Update connection failed. Retry when online.")?;
    if response.status() != reqwest::StatusCode::OK
        || response.content_length().is_some_and(|n| n != size)
    {
        return Err("Unexpected update download. Please retry.".into());
    }
    let mut bytes = Vec::with_capacity(size as usize);
    let start = Instant::now();
    let mut last = Duration::ZERO;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Download interrupted. Please retry.")?
    {
        if chunk.len() > size as usize - bytes.len() {
            return Err("Oversized update".into());
        }
        bytes.extend_from_slice(&chunk);
        let elapsed = start.elapsed();
        let downloaded = bytes.len() as u64;
        if elapsed - last > Duration::from_millis(80) || downloaded == size {
            let _ = app.emit(
                "update-download-progress",
                DownloadProgressPayload {
                    downloaded,
                    total: Some(size),
                    speed_bps: (downloaded as f64 / elapsed.as_secs_f64().max(0.05)) as u64,
                },
            );
            last = elapsed;
        }
    }
    if bytes.len() as u64 != size {
        return Err("Download interrupted. Please retry.".into());
    }
    let _ = app.emit("studyflow-update-phase", "verifying");
    Ok(bytes)
}

async fn download(app: &AppHandle, c: &Candidate, full: bool) -> Result<Vec<u8>, String> {
    if full {
        let bytes = fetch(app, c.update.download_url.as_str(), c.full_size).await?;
        c.update
            .verify(&bytes)
            .map_err(|_| "Installer signature verification failed")?;
        if c.delta
            .as_ref()
            .is_some_and(|(_, plan)| !plan.installer.matches(&bytes))
        {
            return Err("Installer checksum mismatch".into());
        }
        return Ok(bytes);
    }
    let (_, plan) = c
        .delta
        .as_ref()
        .ok_or("Check for updates again before downloading")?;
    let plan = plan.clone();
    let version = app.package_info().version.to_string();
    let patch = plan
        .patches
        .iter()
        .find(|p| p.from == version)
        .ok_or("No eligible patch")?;
    let bytes = fetch(app, &patch.url, patch.patch.size).await?;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let base = delta::read_file(&install::installed()?, delta::MAX_FILE)?;
        if !plan.select(&version, &base)?.patch.matches(&bytes) {
            return Err("Patch checksum mismatch".into());
        }
        let _ = app.emit("studyflow-update-phase", "applying");
        plan.reconstruct(&version, &base, &bytes)
    })
    .await
    .map_err(|_| "Update processing failed")?
}

#[tauri::command]
pub async fn download_app_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
    target_version: String,
    full: bool,
) -> Result<(), String> {
    let _lock = state
        .busy
        .try_lock()
        .map_err(|_| "An update is already in progress")?;
    let pending = state.pending.lock().map_err(|e| e.to_string())?.take();
    let candidate = match pending {
        Some(c) => c,
        None if full => {
            let mut ready = state.ready.lock().map_err(|e| e.to_string())?;
            if !ready
                .as_ref()
                .is_some_and(|(c, _, _)| c.update.version == target_version)
            {
                return Err("Check for updates first".into());
            }
            *state.backup.lock().map_err(|e| e.to_string())? = None;
            ready.take().unwrap().0
        }
        None => return Err("Check for updates first".into()),
    };
    let result = if candidate.update.version == target_version {
        download(&app, &candidate, full).await
    } else {
        Err("The update changed. Check again.".into())
    };
    match result {
        Ok(bytes) => {
            *state.ready.lock().map_err(|e| e.to_string())? = Some((candidate, bytes, full));
            Ok(())
        }
        Err(error) => {
            *state.pending.lock().map_err(|e| e.to_string())? = Some(candidate);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn prepare_for_update_install(
    app: AppHandle,
    revision: Option<u64>,
    database: State<'_, WorkspaceDatabase>,
    state: State<'_, UpdaterState>,
    target_version: String,
) -> Result<String, String> {
    let _lock = state
        .busy
        .try_lock()
        .map_err(|_| "An update is already in progress")?;
    if !state
        .ready
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .is_some_and(|(c, _, _)| c.update.version == target_version)
    {
        return Err("No verified update for this version".into());
    }
    let db_path = database.0.clone();
    if app.config().identifier == "io.github.gaganaweerakoon.studyflowoffline" {
        let root = tauri::Manager::path(&app)
            .local_data_dir()
            .map_err(|e| e.to_string())?
            .join("StudyFlow/Backups");
        let expected = revision.ok_or("Save the workspace before updating")?;
        let saved = tauri::async_runtime::spawn_blocking(move || {
            studyflow_storage::offline_backup::save(&db_path, &root, expected, "update")
                .map(|path| path.display().to_string())
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())??;
        *state.backup.lock().map_err(|e| e.to_string())? = Some(target_version);
        return Ok(saved);
    }
    let safe_version = sanitize_version_tag(&target_version);

    tauri::async_runtime::spawn_blocking(move || {
        let storage = Storage::open(&db_path).map_err(|e| e.to_string())?;
        let dest = db_path.with_file_name(format!(
            "StudyFlow-pre-update-{}-{}.studyflow.sqlite",
            safe_version,
            uuid::Uuid::new_v4()
        ));
        storage.backup_verified(&dest).map_err(|e| e.to_string())?;
        Ok(dest.display().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn install_and_relaunch_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<(), String> {
    let _lock = state
        .busy
        .try_lock()
        .map_err(|_| "An update is already in progress")?;
    let (candidate, bytes, full) = state
        .ready
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("No verified update is ready")?;
    let result = (|| {
        if app.config().identifier == delta::PRODUCT
            && state
                .backup
                .lock()
                .map_err(|e| e.to_string())?
                .take()
                .as_ref()
                != Some(&candidate.update.version)
        {
            return Err("Save a verified backup before installing".to_string());
        }
        Ok(())
    })();
    let result = match result {
        Ok(()) if full => match candidate.update.install(&bytes) {
            Ok(()) => app.restart(),
            Err(e) => Err(format!("Installation failed: {e}")),
        },
        Ok(()) => {
            let (env, _) = candidate.delta.as_ref().ok_or("No signed update")?;
            let env = env.clone();
            let version = app.package_info().version.to_string();
            let staged = tauri::async_runtime::spawn_blocking(move || {
                install::stage(&env, &public_key(), &version, &bytes)
            })
            .await
            .map_err(|_| "Could not stage update")?;
            if staged.is_ok() {
                app.exit(0);
            }
            staged
        }
        Err(error) => Err(error),
    };
    if result.is_err() {
        *state.pending.lock().map_err(|e| e.to_string())? = Some(candidate)
    }
    result
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let parsed = validate_github_url(&url)?;
    open::that_detached(parsed.as_str())
        .map_err(|error| format!("Could not open browser link: {error}"))
}

// Keep user-activated web links separate from the updater's strict GitHub allowlist.
fn note_url(raw: &str) -> Result<url::Url, String> {
    let url = url::Url::parse(raw).map_err(|_| "Invalid web link".to_string())?;
    if !matches!(url.scheme(), "https" | "http")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Only HTTP and HTTPS web links are supported".into());
    }
    Ok(url)
}

#[tauri::command]
pub fn open_note_link(url: String) -> Result<(), String> {
    let link = note_url(&url)?;
    open::that_detached(link.as_str()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::{sanitize_version_tag, validate_github_url};

    #[test]
    fn tauri_still_resolves_full_installer_with_optional_metadata() {
        let target = "windows-x86_64";
        let url = studyflow_delta::installer_url("2.5.0");
        let mut feed = serde_json::json!({
            "version": "2.5.0",
            "platforms": { "windows-x86_64": { "signature": "full", "url": url, "size": 128 } }
        });
        for with_envelope in [false, true] {
            if with_envelope {
                feed["studyflow_delta"] =
                    serde_json::json!({"manifest":"opaque","signature":"extra"});
            }
            let legacy: tauri_plugin_updater::RemoteRelease =
                serde_json::from_value(feed.clone()).unwrap();
            assert_eq!(legacy.download_url(target).unwrap().as_str(), url);
            assert_eq!(legacy.signature(target).unwrap(), "full");
        }
    }
    #[test]
    fn lesson_links_are_web_only() {
        assert!(super::note_url("https://www.youtube.com/watch?v=lesson").is_ok());
        for invalid in [
            "file:///C:/test.exe",
            "javascript:alert(1)",
            "https://user@host.com",
            "data:text/plain,hello",
        ] {
            assert!(super::note_url(invalid).is_err());
        }
    }

    #[test]
    fn allows_only_studyflow_github_https_urls() {
        assert!(validate_github_url("https://github.com/gaganaweerakoon/StudyFlow").is_ok());
        assert!(validate_github_url(
            "https://github.com/gaganaweerakoon/StudyFlow/releases/latest"
        )
        .is_ok());
        assert!(validate_github_url("http://github.com/gaganaweerakoon/StudyFlow").is_err());
        assert!(validate_github_url("https://github.com/gaganaweerakoon/StudyFlowEvil").is_err());
        assert!(validate_github_url("https://evil.example.com/gaganaweerakoon/StudyFlow").is_err());
        assert!(validate_github_url("javascript:alert(1)").is_err());
    }

    #[test]
    fn sanitizes_version_tags_for_backup_filenames() {
        assert_eq!(sanitize_version_tag("2.0.1"), "2.0.1");
        assert_eq!(sanitize_version_tag("../2.0.1\\bad"), "..2.0.1bad");
        assert_eq!(sanitize_version_tag("///"), "unknown");
    }
}
