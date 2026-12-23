use crate::WorkspaceDatabase;
use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use studyflow_storage::Storage;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

const ALLOWED_REPO_PATH_PREFIX: &str = "/gaganaweerakoon/StudyFlow";

#[derive(Default)]
pub struct UpdaterState {
    pending: Mutex<Option<Update>>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
}

#[derive(Debug, Serialize)]
pub struct UpdateCheckResponse {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub body: Option<String>,
    pub date: Option<String>,
    pub size_bytes: Option<u64>,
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
    response.headers().get(reqwest::header::CONTENT_LENGTH)?.to_str().ok()?.parse().ok()
}

#[tauri::command]
pub async fn check_for_app_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<UpdateCheckResponse, String> {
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
        });
    };

    if update.download_url.scheme() != "https" {
        return Err("Blocked insecure non-HTTPS update download URL.".into());
    }

    validate_github_url(update.download_url.as_str())?;
    let size_bytes = match update.raw_json.pointer("/platforms/windows-x86_64/size").and_then(|v| v.as_u64()) {
        Some(size) if size > 0 => Some(size),
        _ => fetch_remote_content_length(&update.download_url).await,
    };
    let response = UpdateCheckResponse {
        available: true,
        current_version,
        version: Some(update.version.clone()),
        body: update.body.clone(),
        date: update.date.map(|d| d.to_string()),
        size_bytes,
    };

    *state.pending.lock().map_err(|e| e.to_string())? = Some(update);
    *state.ready.lock().map_err(|e| e.to_string())? = None;

    Ok(response)
}

#[tauri::command]
pub async fn download_app_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<(), String> {
    let update = state
        .pending
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or_else(|| "No pending update found. Check for updates first.".to_string())?;

    if update.download_url.scheme() != "https" {
        return Err("Blocked insecure non-HTTPS update download URL.".into());
    }

    let started = Instant::now();
    let mut downloaded: u64 = 0;
    let app_for_progress = app.clone();

    // Tauri's updater verifies the Ed25519 signature strictly before returning Ok(bytes).
    let download_result = update
        .download(
            move |chunk_length, content_length| {
                downloaded = downloaded.saturating_add(chunk_length as u64);
                let elapsed = started.elapsed().as_secs_f64().max(0.05);
                let speed_bps = (downloaded as f64 / elapsed) as u64;
                let _ = app_for_progress.emit(
                    "update-download-progress",
                    DownloadProgressPayload {
                        downloaded,
                        total: content_length,
                        speed_bps,
                    },
                );
            },
            || {},
        )
        .await;

    match download_result {
        Ok(bytes) => {
            *state.ready.lock().map_err(|e| e.to_string())? = Some((update, bytes));
            Ok(())
        }
        Err(error) => {
            // Put update back so user can retry without re-checking
            *state.pending.lock().map_err(|e| e.to_string())? = Some(update);
            Err(format!("Signed update download or verification failed: {error}"))
        }
    }
}

#[tauri::command]
pub async fn prepare_for_update_install(
    app: AppHandle,
    revision: Option<u64>,
    database: State<'_, WorkspaceDatabase>,
    target_version: String,
) -> Result<String, String> {
    let db_path = database.0.clone();
    if app.config().identifier == "io.github.gaganaweerakoon.studyflowoffline" {
        let root = tauri::Manager::path(&app).local_data_dir().map_err(|e| e.to_string())?.join("StudyFlow/Backups");
        let expected = revision.ok_or("Save the workspace before updating")?;
        return tauri::async_runtime::spawn_blocking(move || {
            studyflow_storage::offline_backup::save(&db_path, &root, expected, "update")
                .map(|path| path.display().to_string()).map_err(|e| e.to_string())
        }).await.map_err(|e| e.to_string())?;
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
pub fn install_and_relaunch_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<(), String> {
    let (update, bytes) = state
        .ready
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or_else(|| "No verified update package is ready to install.".to_string())?;

    if let Err(error) = update.install(bytes) {
        return Err(format!("Update installation failed: {error}"));
    }

    app.restart();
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
    if !matches!(url.scheme(), "https" | "http") || url.host_str().is_none()
        || !url.username().is_empty() || url.password().is_some()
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
    fn lesson_links_are_web_only() {
        assert!(super::note_url("https://www.youtube.com/watch?v=lesson").is_ok());
        for invalid in ["file:///C:/test.exe", "javascript:alert(1)", "https://user@host.com", "data:text/plain,hello"] {
            assert!(super::note_url(invalid).is_err());
        }
    }

    #[test]
    fn allows_only_studyflow_github_https_urls() {
        assert!(validate_github_url("https://github.com/gaganaweerakoon/StudyFlow").is_ok());
        assert!(
            validate_github_url("https://github.com/gaganaweerakoon/StudyFlow/releases/latest")
                .is_ok()
        );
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

#[tauri::command]
pub async fn latest_android_download() -> Result<Option<crate::android_catalog::AndroidDownload>, String> {
    crate::android_catalog::latest().await
}
