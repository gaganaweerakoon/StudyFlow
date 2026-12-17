// Apply only in the disposable offline build. The native client (not the WebView)
// is the single network boundary for Pip. Never display raw provider payloads.
import {readFileSync, writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const path = 'src-tauri/assistant/src/lib.rs'
let src = readFileSync(path,'utf8').replaceAll('\r\n','\n')
function replaceOnce(before, after) {
  assert.equal(src.split(before).length, 2, 'Unexpected Pip source: ' + before.slice(0,64))
  src = src.replace(before, () => after)
}
replaceOnce('pub async fn stream(', String.raw`// Only read typed error metadata. The raw error may echo private input.
fn gemini_details(payload: &Value) -> impl Iterator<Item = &Value> {
    payload["error"]["details"].as_array().into_iter().flatten()
}

fn gemini_access_hint(status: u16, payload: &Value) -> Option<&'static str> {
    if !matches!(status, 400 | 401 | 403) {
        return None;
    }
    for detail in gemini_details(payload) {
        if detail["@type"] != "type.googleapis.com/google.rpc.ErrorInfo" {
            continue;
        }
        match detail["reason"].as_str() {
            Some("API_KEY_INVALID" | "API_KEY_EXPIRED") => return Some(
                "Gemini rejected your API key. Update it in Settings → AI & Usage, then retry."
            ),
            Some("SERVICE_DISABLED" | "API_KEY_SERVICE_BLOCKED") => return Some(
                "Gemini access is disabled for this key or project. Check your Gemini API permissions before retrying."
            ),
            _ => {}
        }
    }
    match status {
        401 => Some("Gemini could not authenticate this key. Check Settings → AI & Usage."),
        403 => Some("Gemini denied access. Check the API key restrictions, project permissions and model access."),
        _ => None,
    }
}

// Preserve HTTP Retry-After when supplied. Some Gemini errors instead return a
// protobuf Duration. Round upward to avoid retrying before the declared time.
fn gemini_delay(payload: &Value) -> Option<String> {
    gemini_details(payload).find_map(|detail| {
        if detail["@type"] != "type.googleapis.com/google.rpc.RetryInfo" {
            return None;
        }
        let raw = detail["retryDelay"].as_str()?.strip_suffix('s')?;
        let (seconds, fraction) = raw.split_once('.').unwrap_or((raw, ""));
        if seconds.is_empty() || !seconds.bytes().all(|b| b.is_ascii_digit())
            || fraction.len() > 9 || !fraction.bytes().all(|b| b.is_ascii_digit())
            || raw.ends_with('.') {
            return None;
        }
        let seconds = seconds.parse::<u32>().ok()?;
        let rounded = seconds.checked_add(u32::from(fraction.bytes().any(|b| b != b'0')))?;
        (1..=86400).contains(&rounded).then(|| rounded.to_string())
    })
}

pub async fn stream(`)
replaceOnce('        let code = payload["error"]["code"].as_str().unwrap_or("");',
`        if let Some(hint) = gemini_access_hint(status.as_u16(), &payload) {
            return Err(hint.into());
        }
        let retry_after = retry_after.or_else(|| gemini_delay(&payload));
        let code = payload["error"]["code"].as_str().unwrap_or("");`)
replaceOnce("OpenAI API credits are unavailable. Check your API account's billing and project budget.",
    "Gemini quota is exhausted. Check your project limits and billing before retrying.")
replaceOnce('format!("The provider returned HTTP {status}.")', 'format!("Gemini returned HTTP {}.", status.as_u16())')
replaceOnce('    fn provider_usage_matches_total_tokens_and_skips_hidden_reasoning() {', String.raw`    fn gemini_error_details_are_redacted_and_scoped() {
        let payload = json!({"error":{"message":"PRIVATE", "details":[
            {"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID"}
        ]}});
        let hint = gemini_access_hint(400, &payload).unwrap();
        assert!(hint.contains("API key"));
        assert!(!hint.contains("PRIVATE"));
        assert!(gemini_access_hint(429, &payload).is_none());
        assert!(gemini_access_hint(400, &Value::Null).is_none());
        assert!(gemini_access_hint(403, &Value::Null).unwrap().contains("permissions"));
    }

    #[test]
    fn gemini_duration_is_typed_rounded_and_bounded() {
        for (duration, expected) in [
            ("2.01s", Some("3")), ("30s", Some("30")), ("4.0s", Some("4")),
            ("0.1s", Some("1")), ("NaNs", None), ("-1s", None), ("86400.1s", None),
            ("4.s", None), ("1e2s", None), ("4294967295.1s", None)
        ] {
            let payload = json!({"error":{"details":[{"retryDelay":"999s"},
                {"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":duration}]}});
            assert_eq!(gemini_delay(&payload).as_deref(), expected);
        }
    }

    #[test]
    fn provider_usage_matches_total_tokens_and_skips_hidden_reasoning() {`)
assert(src.includes('.https_only(true)') && src.includes('.redirect(Policy::none())'))
writeFileSync(path, src)
