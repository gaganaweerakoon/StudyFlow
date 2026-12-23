use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const ROOT: &str = "https://github.com/gaganaweerakoon/StudyFlow/releases";
const API: &str = "https://api.github.com/repos/gaganaweerakoon/StudyFlow/releases?per_page=40";
const LIMIT: usize = 2 * 1024 * 1024;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    name: Option<String>,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}
#[derive(Deserialize)]
struct Asset {
    name: String,
    digest: Option<String>,
    size: u64,
}
#[derive(Serialize)]
pub struct AndroidDownload {
    tag: String,
    label: String,
    qr: String,
}

fn build_code(s: &str) -> Option<u32> {
    if s.is_empty() || s.len() > 9 || s.starts_with('0') || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

fn choose(releases: &[Release]) -> Option<(&Release, &str, u32, bool)> {
    releases.iter().filter_map(|r| {
        if r.draft || !r.prerelease { return None; }
        let (raw, asset, recovery) = if let Some(code) = r.tag_name.strip_prefix("android-recovery-v") {
            (code, "StudyFlow-Android-Recovery.apk", true)
        } else {
            (r.tag_name.strip_prefix("android-v")?, "StudyFlow-Android.apk", false)
        };
        let code = build_code(raw)?;
        let valid = r.assets.iter().any(|a| {
            a.name == asset && (1..=104_857_600).contains(&a.size) &&
            a.digest.as_deref().and_then(|d| d.strip_prefix("sha256:"))
                .is_some_and(|d| d.len() == 64 && d.bytes().all(|b| b.is_ascii_hexdigit()))
        });
        valid.then_some((r, asset, code, recovery))
    }).max_by_key(|(_, _, code, recovery)| (*recovery, *code))
}

fn label(r: &Release, code: u32, recovery: bool) -> String {
    let version = r.name.as_deref().and_then(|title| title.split_whitespace().find(|word| {
        let nums: Vec<_> = word.split('.').collect();
        nums.len() == 3 && nums.iter().all(|n| !n.is_empty() && n.len() <= 4 && n.bytes().all(|b| b.is_ascii_digit()))
    }));
    let prefix = if recovery { "Recovery" } else { "Version" };
    match version {
        Some(v) => format!("{prefix} {v}"),
        None => format!("{prefix} build {code}"),
    }
}

pub async fn latest() -> Result<Option<AndroidDownload>, String> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .build().map_err(|_| "Android release lookup unavailable.".to_string())?;
    let mut response = client.get(API)
        .header("User-Agent", "StudyFlow-Windows")
        .header("Accept", "application/vnd.github+json")
        .send().await.and_then(reqwest::Response::error_for_status)
        .map_err(|_| "Android release lookup unavailable.".to_string())?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Android release lookup failed.".to_string())? {
        if bytes.len() + chunk.len() > LIMIT { return Err("Android release response too large.".into()); }
        bytes.extend_from_slice(&chunk);
    }
    let releases: Vec<Release> = serde_json::from_slice(&bytes)
        .map_err(|_| "Invalid Android release metadata.".to_string())?;
    let Some((release, asset, code, recovery)) = choose(&releases) else { return Ok(None); };
    let url = format!("{ROOT}/download/{}/{asset}", release.tag_name);
    let svg = qrcode::QrCode::new(url.as_bytes()).map_err(|_| "Could not render the QR code.".to_string())?
        .render::<qrcode::render::svg::Color>().min_dimensions(196, 196).build();
    Ok(Some(AndroidDownload {
        tag: release.tag_name.clone(),
        label: label(release, code, recovery),
        qr: format!("data:image/svg+xml;base64,{}", STANDARD.encode(svg)),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn release(tag: &str, name: &str, draft: bool, has_digest: bool) -> Release {
        Release {
            tag_name: tag.into(), name: Some(format!("StudyFlow Android 2.2.2 {tag}")), draft, prerelease: true,
            assets: vec![Asset { name: name.into(), digest: has_digest.then(|| format!("sha256:{}", "a".repeat(64))), size: 5000 }],
        }
    }
    #[test]
    fn separates_channels_and_ignores_unverified_assets() {
        let own = "StudyFlow-Android-Recovery.apk";
        let old = "StudyFlow-Android.apk";
        let values = [release("v2.2.3", old, false, true), release("android-v20", old, false, true),
            release("android-recovery-v9", own, true, true), release("android-recovery-v8", own, false, false),
            release("android-recovery-v10", old, false, true), release("android-recovery-v07", own, false, true),
            release("android-recovery-v7", own, false, true)];
        let (r, asset, code, recovery) = choose(&values).unwrap();
        assert!(recovery);
        assert_eq!((r.tag_name.as_str(), asset, code), ("android-recovery-v7", own, 7));
        assert_eq!(label(r, code, recovery), "Recovery 2.2.2");
    }
    #[test]
    fn falls_back_to_latest_valid_legacy_prerelease() {
        let mut invalid = release("android-recovery-v100", "StudyFlow-Android-Recovery.apk", false, true);
        invalid.prerelease = false;
        let values = [invalid, release("android-v6", "StudyFlow-Android.apk", false, true)];
        assert_eq!(choose(&values).unwrap().2, 6);
    }
}
