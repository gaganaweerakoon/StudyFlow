// Public release metadata only. Never accept a URL or package name from the webview.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const RELEASES: &str = "https://github.com/gaganaweerakoon/StudyFlow/releases";
const API: &str = "https://api.github.com/repos/gaganaweerakoon/StudyFlow/releases?per_page=100";
const APK: &str = "StudyFlow-Android.apk";
const LIMIT: usize = 2 * 1024 * 1024;

#[derive(Serialize)]
pub struct AndroidDownload {
    build: u32,
    qr: String,
}

fn standard_build(release: &Value) -> Option<u32> {
    if release["draft"] != false
        || release["prerelease"] != false
        || release["published_at"].as_str()?.is_empty()
    {
        return None;
    }
    let tag = release["tag_name"].as_str()?;
    let code = tag.strip_prefix("android-v")?;
    if code.starts_with('0') || code.len() > 9 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let build = code.parse().ok()?;
    let assets = release["assets"].as_array()?;
    let mut packages = assets.iter().filter(|a| a["name"] == APK);
    let asset = packages.next()?;
    let digest = asset["digest"].as_str()?.strip_prefix("sha256:")?;
    if packages.next().is_some()
        || asset["state"] != "uploaded"
        || asset["browser_download_url"] != format!("{RELEASES}/download/{tag}/{APK}")
        || !(1..=104_857_600).contains(&asset["size"].as_u64()?)
        || digest.len() != 64
        || !digest.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return None;
    }
    Some(build)
}

fn select(bytes: &[u8]) -> Option<AndroidDownload> {
    let releases: Value = serde_json::from_slice(bytes).ok()?;
    let build = releases
        .as_array()?
        .iter()
        .filter_map(standard_build)
        .max()?;
    let url = format!("{RELEASES}/download/android-v{build}/{APK}");
    let svg = qrcode::QrCode::new(url.as_bytes())
        .ok()?
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(196, 196)
        .build();
    Some(AndroidDownload {
        build,
        qr: format!("data:image/svg+xml;base64,{}", STANDARD.encode(svg)),
    })
}

async fn lookup() -> Option<AndroidDownload> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .user_agent("StudyFlow-Windows")
        .build()
        .ok()?;
    let mut response = client.get(API).send().await.ok()?;
    if response.status() != reqwest::StatusCode::OK {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if chunk.len() > LIMIT - bytes.len() {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    select(&bytes)
}

#[tauri::command]
pub async fn latest_standard_android(
    window: tauri::WebviewWindow,
) -> Result<Option<AndroidDownload>, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    Ok(lookup().await)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release(tag: &str) -> Value {
        json!({"tag_name":tag,"draft":false,"prerelease":false,"published_at":"2026-12-28T00:00:00Z",
            "assets":[{"name":APK,"size":4268830,"state":"uploaded",
                "digest":format!("sha256:{}", "a".repeat(64)),
                "browser_download_url":format!("{RELEASES}/download/{tag}/{APK}")}]})
    }

    #[test]
    fn selects_numeric_standard_build_only() {
        let list = [
            "android-v99",
            "android-recovery-v101",
            "android-v0102",
            "android-v100",
            "android-v200-rc",
            "v2.2.7",
            "android-v1000000000",
            "android-v9",
        ]
        .map(release);
        let chosen = select(&serde_json::to_vec(&list).unwrap()).unwrap();
        assert_eq!(chosen.build, 100);
        assert!(chosen.qr.starts_with("data:image/svg+xml;base64,"));
    }

    #[test]
    fn ignores_unpublished_incomplete_or_redirected_packages() {
        for (path, value) in [
            ("/draft", json!(true)),
            ("/prerelease", json!(true)),
            ("/published_at", Value::Null),
            ("/assets/0/name", json!("StudyFlow-Android-Recovery.apk")),
            ("/assets/0/digest", json!("sha256:xyz")),
            ("/assets/0/state", json!("new")),
            ("/assets/0/size", json!(0)),
            ("/assets/0/size", json!(104_857_601)),
            (
                "/assets/0/browser_download_url",
                json!("https://example.org/StudyFlow-Android.apk"),
            ),
        ] {
            let mut invalid = release("android-v101");
            *invalid.pointer_mut(path).unwrap() = value;
            assert_eq!(standard_build(&invalid), None, "{path}");
        }
        for bytes in [b"[]".as_slice(), b"{}", b"invalid"] {
            assert!(select(bytes).is_none());
        }
    }
}
