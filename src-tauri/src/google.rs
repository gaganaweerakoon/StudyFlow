use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::State;
use url::Url;
use uuid::Uuid;

const CALENDAR_APP_CREATED_SCOPE: &str = "https://www.googleapis.com/auth/calendar.app.created";
const DEDICATED_CALENDAR_NAME: &str = "StudyFlow";

const FORBIDDEN_SCOPES: &[&str] = &[
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/calendar.events.readonly",
    "https://www.googleapis.com/auth/calendar.events.owned",
    "https://www.googleapis.com/auth/calendar.calendars",
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/drive.appdata",
    "https://www.googleapis.com/auth/drive.readonly",
];

struct CachedAccessToken {
    access_token: String,
    expires_at: Instant,
}

#[derive(Default)]
pub struct GoogleCalendarTokenCache(
    Mutex<HashMap<String, CachedAccessToken>>,
    Mutex<HashMap<String, CalendarLifecycle>>,
);

#[derive(Default)]
struct CalendarLifecycle {
    generation: u64,
    blocked: bool,
    gate: Arc<tokio::sync::Mutex<()>>,
}

fn fenced() -> String {
    calendar_err("revoked", "Google Calendar was disconnected. Connect again to continue.", false)
}

fn create_uncertain() -> String {
    calendar_err("calendar_create_uncertain", "Google may have created the calendar. Check Google Calendar before attempting another setup.", false)
}

// A definite rejection (including failures before dispatch) is safe for
// the caller to clear from its durable first-create fence.
fn create_not_sent(error: String) -> String {
    let parsed: Value = serde_json::from_str(&error).unwrap_or(Value::Null);
    calendar_err(
        "calendar_create_not_sent",
        parsed["message"].as_str().unwrap_or("Google Calendar was not created."),
        parsed["retryable"].as_bool().unwrap_or(false),
    )
}

impl GoogleCalendarTokenCache {
    fn lifecycle(&self) -> Result<std::sync::MutexGuard<'_, HashMap<String, CalendarLifecycle>>, String> {
        self.1.lock().map_err(|_| fenced())
    }

    fn ticket(&self, sub: &str) -> Result<(u64, Arc<tokio::sync::Mutex<()>>), String> {
        let mut rows = self.lifecycle()?;
        let row = rows.entry(sub.to_owned()).or_default();
        if row.blocked { return Err(fenced()); }
        Ok((row.generation, row.gate.clone()))
    }

    fn check(&self, sub: &str, generation: u64) -> Result<(), String> {
        let (current, _) = self.ticket(sub)?;
        if current == generation { Ok(()) } else { Err(fenced()) }
    }
}

enum CallbackOutcome {
    Code(String),
    Denied,
    Cancelled,
}

fn calendar_err(code: &str, message: &str, retryable: bool) -> String {
    json!({
        "code": code,
        "message": message,
        "retryable": retryable,
    })
    .to_string()
}

fn desktop_oauth_client() -> Result<(String, String), String> {
    let client_id = option_env!("STUDYFLOW_GOOGLE_CLIENT_ID")
        .unwrap_or("")
        .to_string();
    let client_secret = option_env!("STUDYFLOW_GOOGLE_CLIENT_SECRET")
        .unwrap_or("")
        .to_string();
    if !client_id.ends_with(".apps.googleusercontent.com")
        || client_id.len() > 200
        || !client_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b".-_".contains(&byte))
        || client_secret.is_empty()
        || client_secret.len() > 512
    {
        return Err(
            "Google sign-in requires the app publisher to configure the StudyFlow desktop OAuth client."
                .into(),
        );
    }
    Ok((client_id, client_secret))
}

fn https_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "Could not initialize Google sign-in.".into())
}

fn validate_account_sub(account_sub: &str) -> Result<&str, String> {
    let trimmed = account_sub.trim();
    if trimmed.is_empty()
        || trimmed.len() > 256
        || !trimmed.bytes().all(|byte| byte.is_ascii_graphic())
    {
        return Err(calendar_err(
            "wrong_account",
            "Invalid Google account identifier.",
            false,
        ));
    }
    Ok(trimmed)
}

fn validate_calendar_scopes(scope_str: &str) -> Result<Vec<String>, String> {
    let scopes: Vec<String> = scope_str
        .split_whitespace()
        .filter(|scope| !scope.is_empty())
        .map(ToString::to_string)
        .collect();
    if !scopes.iter().any(|scope| scope == CALENDAR_APP_CREATED_SCOPE) {
        return Err(calendar_err(
            "scope_violation",
            "Google Calendar permission for app-created calendars was not granted.",
            false,
        ));
    }
    for scope in &scopes {
        if FORBIDDEN_SCOPES.iter().any(|forbidden| forbidden == scope) {
            return Err(calendar_err(
                "scope_violation",
                "Refusing over-broad Google permissions; StudyFlow only uses calendar.app.created.",
                false,
            ));
        }
    }
    Ok(scopes)
}

fn validate_secondary_calendar_id(calendar_id: &str) -> Result<&str, String> {
    let trimmed = calendar_id.trim();
    if trimmed.is_empty() || trimmed.len() < 4 || trimmed.len() > 256 {
        return Err(calendar_err(
            "primary_calendar_forbidden",
            "Dedicated Google Calendar ID is missing or invalid.",
            false,
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower == "primary"
        || (lower.contains('@') && !lower.ends_with("@group.calendar.google.com"))
    {
        return Err(calendar_err(
            "primary_calendar_forbidden",
            "StudyFlow refuses to read or modify a personal or primary Google Calendar.",
            false,
        ));
    }
    if !trimmed
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || b"_.@+-".contains(&byte))
    {
        return Err(calendar_err(
            "primary_calendar_forbidden",
            "Dedicated Google Calendar ID contains unsupported characters.",
            false,
        ));
    }
    Ok(trimmed)
}

fn validate_event_id(event_id: &str) -> Result<&str, String> {
    if event_id.len() < 5
        || event_id.len() > 1024
        || !event_id
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'v'))
    {
        return Err(calendar_err(
            "transport_error",
            "Invalid deterministic Google Calendar event ID.",
            false,
        ));
    }
    Ok(event_id)
}

fn validate_etag(etag: &str) -> Result<&str, String> {
    let trimmed = etag.trim();
    if trimmed.is_empty()
        || trimmed.len() > 512
        || trimmed.bytes().any(|byte| byte < 0x20 || byte == 0x7f)
    {
        return Err(calendar_err(
            "conflict",
            "Missing or invalid remote event version.",
            false,
        ));
    }
    Ok(trimmed)
}

fn sanitize_event_body(event: &Value, expected_event_id: &str) -> Result<Value, String> {
    let event_id = event["eventId"]
        .as_str()
        .or_else(|| event["id"].as_str())
        .ok_or_else(|| calendar_err("transport_error", "Missing event ID.", false))?;
    validate_event_id(event_id)?;
    if event_id != expected_event_id {
        return Err(calendar_err(
            "transport_error",
            "Event ID mismatch in outgoing Calendar payload.",
            false,
        ));
    }
    let summary = event["summary"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Missing event summary.", false))?;
    let description = event["description"].as_str().unwrap_or("");
    let start_dt = event["start"]["dateTime"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Missing event start time.", false))?;
    let start_tz = event["start"]["timeZone"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Missing event start timeZone.", false))?;
    let end_dt = event["end"]["dateTime"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Missing event end time.", false))?;
    let end_tz = event["end"]["timeZone"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Missing event end timeZone.", false))?;
    let private_props = &event["extendedProperties"]["private"];
    let source_id = private_props["studyflowSourceId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Missing StudyFlow source ID.", false))?;
    let kind = private_props["studyflowKind"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Missing StudyFlow item kind.", false))?;
    let hash = private_props["studyflowHash"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Missing StudyFlow payload hash.", false))?;

    let mut body = json!({
        "id": event_id,
        "summary": summary,
        "description": description,
        "start": { "dateTime": start_dt, "timeZone": start_tz },
        "end": { "dateTime": end_dt, "timeZone": end_tz },
        "extendedProperties": {
            "private": {
                "studyflowManaged": "true",
                "studyflowSourceId": source_id,
                "studyflowKind": kind,
                "studyflowHash": hash,
            }
        }
    });
    if let Some(location) = event["location"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
        body["location"] = json!(location);
    }
    Ok(body)
}

async fn run_pkce_loopback_oauth(
    client_id: &str,
    scope: &str,
    extra_params: &[(&str, &str)],
    callback_body: &'static str,
) -> Result<(CallbackOutcome, String, String), String> {
    let verifier = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let state = Uuid::new_v4().to_string();
    let listener =
        TcpListener::bind(("127.0.0.1", 0)).map_err(|_| "Could not start Google sign-in.")?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "Could not start Google sign-in.")?;
    let port = listener
        .local_addr()
        .map_err(|_| "Could not start Google sign-in.")?
        .port();
    let redirect = format!("http://127.0.0.1:{port}/callback");
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut authorization = Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
    {
        let mut query = authorization.query_pairs_mut();
        query.extend_pairs([
            ("client_id", client_id),
            ("redirect_uri", redirect.as_str()),
            ("response_type", "code"),
            ("scope", scope),
            ("state", state.as_str()),
            ("code_challenge_method", "S256"),
            ("code_challenge", challenge.as_str()),
        ]);
        for (key, value) in extra_params {
            query.append_pair(key, value);
        }
    }
    open::that_detached(authorization.as_str()).map_err(|_| "Could not open your browser.")?;
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        read_callback(listener, &state, callback_body)
    })
    .await
    .map_err(|_| "Google sign-in was interrupted.")??;
    Ok((outcome, verifier, redirect))
}

async fn revoke_token_best_effort(client: &reqwest::Client, token: &str) {
    if token.is_empty() {
        return;
    }
    let _ = client
        .post("https://oauth2.googleapis.com/revoke")
        .form(&[("token", token)])
        .send()
        .await;
}

fn cache_get(cache: &GoogleCalendarTokenCache, account_sub: &str) -> Option<String> {
    let guard = cache.0.lock().ok()?;
    let entry = guard.get(account_sub)?;
    if Instant::now() < entry.expires_at {
        Some(entry.access_token.clone())
    } else {
        None
    }
}

fn cache_set(
    cache: &GoogleCalendarTokenCache,
    account_sub: &str,
    access_token: String,
    expires_in_secs: u64,
) {
    if let Ok(mut guard) = cache.0.lock() {
        let ttl = expires_in_secs.saturating_sub(60).clamp(30, 3540);
        guard.insert(
            account_sub.to_string(),
            CachedAccessToken {
                access_token,
                expires_at: Instant::now() + Duration::from_secs(ttl),
            },
        );
    }
}

fn cache_clear(cache: &GoogleCalendarTokenCache, account_sub: &str) {
    if let Ok(mut guard) = cache.0.lock() {
        guard.remove(account_sub);
    }
}

fn map_reqwest_network_err(err: &reqwest::Error) -> String {
    if err.is_connect() || err.is_timeout() {
        calendar_err(
            "offline",
            "Could not reach Google Calendar. Check your internet connection and retry.",
            true,
        )
    } else {
        calendar_err(
            "transport_error",
            "Could not communicate with Google Calendar. Try again shortly.",
            true,
        )
    }
}

async fn acquire_calendar_access_token(
    client: &reqwest::Client,
    cache: &GoogleCalendarTokenCache,
    account_sub: &str,
    force_refresh: bool,
    generation: u64,
) -> Result<String, String> {
    cache.check(account_sub, generation)?;
    if !force_refresh {
        if let Some(token) = cache_get(cache, account_sub) {
            return Ok(token);
        }
    }
    let stored = crate::credentials::read_google_calendar(account_sub).map_err(|message| {
        calendar_err("revoked", &message, false)
    })?;
    let Some((refresh_token, stored_scope)) = stored else {
        cache_clear(cache, account_sub);
        return Err(calendar_err(
            "revoked",
            "Google Calendar permission is missing or was revoked. Reconnect Google Calendar to continue.",
            false,
        ));
    };
    validate_calendar_scopes(&stored_scope)?;
    let (client_id, client_secret) = desktop_oauth_client()
        .map_err(|message| calendar_err("transport_error", &message, false))?;

    let response = client
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("client_id", client_id.as_str()),
            ("client_secret", client_secret.as_str()),
            ("refresh_token", refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .map_err(|err| map_reqwest_network_err(&err))?;

    let status = response.status().as_u16();
    if status == 400 || status == 401 {
        let _ = crate::credentials::delete_google_calendar(account_sub);
        cache_clear(cache, account_sub);
        return Err(calendar_err(
            "revoked",
            "Google Calendar access was revoked or expired. Reconnect Google Calendar to resume syncing.",
            false,
        ));
    }
    if status == 429 {
        return Err(calendar_err(
            "rate_limited",
            "Google Calendar rate limit reached. Wait a moment and retry.",
            true,
        ));
    }
    if status >= 500 {
        return Err(calendar_err(
            "transport_error",
            "Google token service is temporarily unavailable.",
            true,
        ));
    }
    if !response.status().is_success() {
        return Err(calendar_err(
            "transport_error",
            "Google rejected the Calendar token refresh request.",
            false,
        ));
    }

    let token: Value = response
        .json()
        .await
        .map_err(|_| calendar_err("transport_error", "Invalid token refresh response.", true))?;
    if let Some(scope_str) = token["scope"].as_str() {
        if let Err(err) = validate_calendar_scopes(scope_str) {
            let _ = crate::credentials::delete_google_calendar(account_sub);
            cache_clear(cache, account_sub);
            return Err(err);
        }
    }
    let access_token = token["access_token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            calendar_err(
                "revoked",
                "Google returned no access token for Calendar.",
                false,
            )
        })?
        .to_string();
    let expires_in = token["expires_in"].as_u64().unwrap_or(3600);
    let rotated_token = token["refresh_token"].as_str().filter(|s| !s.is_empty());
    let committed = {
        let rows = cache.lifecycle()?;
        if rows.get(account_sub).is_some_and(|r| !r.blocked && r.generation == generation) {
            if let Some(rotated) = rotated_token.filter(|value| *value != refresh_token.as_str()) {
                crate::credentials::write_google_calendar(account_sub, rotated, CALENDAR_APP_CREATED_SCOPE)
                    .map_err(|_| calendar_err("transport_error", "Could not save refreshed Calendar access.", false))?;
            }
            cache_set(cache, account_sub, access_token.clone(), expires_in);
            true
        } else { false }
    };
    if !committed {
        if let Some(rotated) = rotated_token {
            revoke_token_best_effort(client, rotated).await;
        }
        return Err(fenced());
    }
    Ok(access_token)
}

fn calendar_url(segments: &[&str]) -> Result<Url, String> {
    let mut url = Url::parse("https://www.googleapis.com/calendar/v3/calendars")
        .map_err(|_| calendar_err("transport_error", "Invalid Calendar API URL.", false))?;
    {
        let mut path = url
            .path_segments_mut()
            .map_err(|_| calendar_err("transport_error", "Invalid Calendar API URL.", false))?;
        for segment in segments {
            path.push(segment);
        }
    }
    Ok(url)
}

async fn map_forbidden_or_rate_limit(
    response: reqwest::Response,
    cache: &GoogleCalendarTokenCache,
    account_sub: &str,
) -> String {
    let body_text = response.text().await.unwrap_or_default();
    if body_text.contains("rateLimitExceeded")
        || body_text.contains("userRateLimitExceeded")
        || body_text.contains("quotaExceeded")
    {
        return calendar_err(
            "rate_limited",
            "Google Calendar rate limit reached. Wait a moment and retry.",
            true,
        );
    }
    let _ = crate::credentials::delete_google_calendar(account_sub);
    cache_clear(cache, account_sub);
    calendar_err(
        "revoked",
        "Google Calendar permission is missing or was revoked. Reconnect Google Calendar.",
        false,
    )
}

async fn send_authed_calendar_request<F>(
    client: &reqwest::Client,
    cache: &GoogleCalendarTokenCache,
    account_sub: &str,
    first_create: bool,
    build: F,
) -> Result<reqwest::Response, String>
where
    F: Fn(&reqwest::Client, &str) -> reqwest::RequestBuilder,
{
    let rejected = |err| if first_create { create_not_sent(err) } else { err };
    let (generation, gate) = cache.ticket(account_sub).map_err(&rejected)?;
    let _permit = gate.lock().await;
    let network_error = |err: reqwest::Error| {
        if !first_create {
            map_reqwest_network_err(&err)
        } else if err.is_builder() || err.is_connect() {
            create_not_sent(map_reqwest_network_err(&err))
        } else {
            create_uncertain()
        }
    };
    let token = acquire_calendar_access_token(client, cache, account_sub, false, generation).await.map_err(&rejected)?;
    cache.check(account_sub, generation).map_err(&rejected)?;
    let response = build(client, &token)
        .send()
        .await
        .map_err(&network_error)?;
    if response.status().as_u16() == 401 {
        cache_clear(cache, account_sub);
        let refreshed = acquire_calendar_access_token(client, cache, account_sub, true, generation).await.map_err(&rejected)?;
        cache.check(account_sub, generation).map_err(&rejected)?;
        let retry = build(client, &refreshed)
            .send()
            .await
            .map_err(&network_error)?;
        let retry_status = retry.status().as_u16();
        if retry_status == 401 {
            let _ = crate::credentials::delete_google_calendar(account_sub);
            cache_clear(cache, account_sub);
            return Err(rejected(calendar_err(
                "revoked",
                "Google Calendar permission was revoked or rejected. Reconnect Google Calendar.",
                false,
            )));
        }
        if retry_status == 403 {
            return Err(rejected(map_forbidden_or_rate_limit(retry, cache, account_sub).await));
        }
        return Ok(retry);
    }
    if response.status().as_u16() == 403 {
        return Err(rejected(map_forbidden_or_rate_limit(response, cache, account_sub).await));
    }
    Ok(response)
}

#[tauri::command]
pub async fn google_sign_in() -> Result<Value, String> {
    let (client_id, client_secret) = desktop_oauth_client()?;
    let (outcome, verifier, redirect) = run_pkce_loopback_oauth(
        &client_id,
        "openid email profile",
        &[("prompt", "select_account")],
        "Return to StudyFlow to finish signing in.",
    )
    .await?;
    let code = match outcome {
        CallbackOutcome::Code(code) => code,
        CallbackOutcome::Denied | CallbackOutcome::Cancelled => {
            return Err("Google sign-in was cancelled.".into());
        }
    };
    let client = https_client()?;
    let token: Value = client
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("code", code.as_str()),
            ("client_id", client_id.as_str()),
            ("client_secret", client_secret.as_str()),
            ("redirect_uri", redirect.as_str()),
            ("grant_type", "authorization_code"),
            ("code_verifier", verifier.as_str()),
        ])
        .send()
        .await
        .map_err(|_| "Could not reach Google.")?
        .error_for_status()
        .map_err(|_| "Google rejected the OAuth configuration or authorization code.")?
        .json()
        .await
        .map_err(|_| "Google returned an invalid token response.")?;
    let access_token = token["access_token"]
        .as_str()
        .ok_or("Google returned no access token.")?;
    let profile: Value = client
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|_| "Could not fetch your Google profile.")?
        .error_for_status()
        .map_err(|_| "Google rejected the profile request.")?
        .json()
        .await
        .map_err(|_| "Google returned an invalid profile.")?;
    let email = profile["email"]
        .as_str()
        .filter(|mail| !mail.is_empty())
        .ok_or("Google returned no email address.")?;
    if profile["email_verified"] != true || profile["sub"].as_str().is_none() {
        return Err("Google did not verify this account.".into());
    }
    Ok(json!({"id":profile["sub"],"name":profile["name"].as_str().unwrap_or(email),"email":email}))
}

#[tauri::command]
pub async fn google_calendar_connect(
    cache: State<'_, GoogleCalendarTokenCache>,
    expected_account_sub: Option<String>,
    login_hint: Option<String>,
) -> Result<Value, String> {
    if !cfg!(windows) {
        return Err(calendar_err(
            "transport_error",
            "Native Google Calendar credential storage is available in the installed Windows app.",
            false,
        ));
    }
    if let Some(expected) = expected_account_sub.as_deref() {
        validate_account_sub(expected)?;
    }
    // The selected identity may be unknown until consent returns. Snapshot epochs,
    // not credentials, before opening the browser.
    let initial: HashMap<String, (u64, bool)> = cache.lifecycle()?.iter()
        .map(|(sub, row)| (sub.clone(), (row.generation, row.blocked))).collect();
    if expected_account_sub.as_ref().and_then(|s| initial.get(s)).is_some_and(|r| r.1) {
        return Err(fenced());
    }
    let clean_hint = login_hint
        .as_deref()
        .map(str::trim)
        .filter(|hint| {
            !hint.is_empty()
                && hint.len() <= 254
                && !hint.bytes().any(|byte| byte.is_ascii_control())
        });
    let (client_id, client_secret) = desktop_oauth_client()
        .map_err(|message| calendar_err("transport_error", &message, false))?;

    let scope = format!("openid {CALENDAR_APP_CREATED_SCOPE}");
    let mut extra_params: Vec<(&str, &str)> = vec![
        ("access_type", "offline"),
        ("include_granted_scopes", "false"),
        (
            "prompt",
            if clean_hint.is_some() {
                "consent"
            } else {
                "select_account consent"
            },
        ),
    ];
    if let Some(hint) = clean_hint {
        extra_params.push(("login_hint", hint));
    }

    let (outcome, verifier, redirect) = run_pkce_loopback_oauth(
        &client_id,
        &scope,
        &extra_params,
        "Return to StudyFlow to finish connecting Google Calendar.",
    )
    .await
    .map_err(|message| calendar_err("transport_error", &message, true))?;

    let code = match outcome {
        CallbackOutcome::Code(code) => code,
        CallbackOutcome::Denied => {
            return Err(calendar_err(
                "denied",
                "Google Calendar permission was denied.",
                false,
            ));
        }
        CallbackOutcome::Cancelled => {
            return Err(calendar_err(
                "denied",
                "Google Calendar connection was cancelled.",
                false,
            ));
        }
    };

    let client = https_client()
        .map_err(|message| calendar_err("transport_error", &message, false))?;
    let response = client
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("code", code.as_str()),
            ("client_id", client_id.as_str()),
            ("client_secret", client_secret.as_str()),
            ("redirect_uri", redirect.as_str()),
            ("grant_type", "authorization_code"),
            ("code_verifier", verifier.as_str()),
        ])
        .send()
        .await
        .map_err(|err| map_reqwest_network_err(&err))?;

    if !response.status().is_success() {
        return Err(calendar_err(
            "transport_error",
            "Google rejected the Calendar authorization code.",
            false,
        ));
    }
    let token: Value = response
        .json()
        .await
        .map_err(|_| calendar_err("transport_error", "Google returned an invalid token response.", false))?;

    let access_token = token["access_token"].as_str().unwrap_or("");
    let refresh_token = token["refresh_token"].as_str().unwrap_or("");
    let granted_scope_str = token["scope"].as_str().unwrap_or("");

    if let Err(scope_err) = validate_calendar_scopes(granted_scope_str) {
        revoke_token_best_effort(&client, refresh_token).await;
        revoke_token_best_effort(&client, access_token).await;
        return Err(scope_err);
    }
    if access_token.is_empty() || refresh_token.is_empty() {
        revoke_token_best_effort(&client, refresh_token).await;
        revoke_token_best_effort(&client, access_token).await;
        return Err(calendar_err(
            "revoked",
            "Google did not return an offline Calendar credential. Try connecting again and approve access.",
            false,
        ));
    }

    let profile_res = client
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|err| map_reqwest_network_err(&err))?;
    if !profile_res.status().is_success() {
        revoke_token_best_effort(&client, refresh_token).await;
        return Err(calendar_err(
            "transport_error",
            "Could not verify the connected Google account.",
            true,
        ));
    }
    let profile: Value = profile_res
        .json()
        .await
        .map_err(|_| calendar_err("transport_error", "Google returned an invalid account response.", false))?;
    let sub = match profile["sub"].as_str().ok_or(()).and_then(|s| validate_account_sub(s).map_err(|_| ())) {
        Ok(sub) => sub,
        Err(()) => {
            revoke_token_best_effort(&client, refresh_token).await;
            return Err(calendar_err(
                "wrong_account",
                "Google did not return a valid account identifier.",
                false,
            ));
        }
    };
    if let Some(expected) = expected_account_sub.as_deref() {
        if expected != sub {
            revoke_token_best_effort(&client, refresh_token).await;
            revoke_token_best_effort(&client, access_token).await;
            return Err(calendar_err(
                "wrong_account",
                "You approved Calendar access for a different Google account. Choose the matching account or disconnect first.",
                false,
            ));
        }
    }

    let (generation, gate) = cache.ticket(sub)?;
    if initial.get(sub).copied().unwrap_or((0, false)) != (generation, false) {
        return Err(fenced());
    }
    let _permit = gate.lock().await;
    let rows = cache.lifecycle()?;
    if !rows.get(sub).is_some_and(|r| !r.blocked && r.generation == generation) {
        return Err(fenced());
    }
    crate::credentials::write_google_calendar(sub, refresh_token, CALENDAR_APP_CREATED_SCOPE)
        .map_err(|message| calendar_err("transport_error", &message, false))?;
    let expires_in = token["expires_in"].as_u64().unwrap_or(3600);
    cache_set(&cache, sub, access_token.to_string(), expires_in);

    // Connecting NEVER writes any Calendar data.
    Ok(json!({
        "accountSub": sub,
        "grantedScopes": [CALENDAR_APP_CREATED_SCOPE],
    }))
}

#[tauri::command]
pub fn google_calendar_status(cache: State<'_, GoogleCalendarTokenCache>, account_sub: String) -> Result<Value, String> {
    let sub = validate_account_sub(&account_sub)?;
    if !cfg!(windows) {
        return Ok(json!({
            "available": false,
            "connected": false,
            "accountSub": sub,
            "grantedScopes": [],
        }));
    }
    let rows = cache.lifecycle()?;
    if rows.get(sub).is_some_and(|r| r.blocked) {
        return Ok(json!({"available": true, "connected": false, "accountSub": sub, "grantedScopes": []}));
    }
    match crate::credentials::read_google_calendar(sub) {
        Ok(Some((_, scope))) if validate_calendar_scopes(&scope).is_ok() => Ok(json!({
            "available": true,
            "connected": true,
            "accountSub": sub,
            "grantedScopes": [CALENDAR_APP_CREATED_SCOPE],
        })),
        Ok(_) => Ok(json!({
            "available": true,
            "connected": false,
            "accountSub": sub,
            "grantedScopes": [],
        })),
        Err(message) => Err(calendar_err("revoked", &message, false)),
    }
}

#[tauri::command]
pub async fn google_calendar_disconnect(
    cache: State<'_, GoogleCalendarTokenCache>,
    account_sub: String,
) -> Result<Value, String> {
    let sub = validate_account_sub(&account_sub)?;
    // Publish the fence *before* awaiting work already in flight.
    let (generation, gate) = {
        let mut rows = cache.lifecycle()?;
        let row = rows.entry(sub.to_owned()).or_default();
        row.generation = row.generation.checked_add(1).ok_or_else(fenced)?;
        row.blocked = true;
        (row.generation, row.gate.clone())
    };
    let _permit = gate.lock().await;
    let stored = crate::credentials::read_google_calendar(sub).ok().flatten();
    cache_clear(&cache, sub);
    crate::credentials::delete_google_calendar(sub)
        .map_err(|message| calendar_err("transport_error", &message, false))?;
    if let Some((refresh_token, _)) = stored {
        if let Ok(client) = https_client() {
            revoke_token_best_effort(&client, &refresh_token).await;
        }
    }
    if let Some(row) = cache.lifecycle()?.get_mut(sub) {
        if row.generation == generation { row.blocked = false; }
    }
    Ok(json!({ "disconnected": true }))
}

#[tauri::command]
pub async fn google_calendar_ensure_calendar(
    cache: State<'_, GoogleCalendarTokenCache>,
    account_sub: String,
    existing_calendar_id: Option<String>,
    time_zone: String,
) -> Result<Value, String> {
    let recovering_or_verifying = existing_calendar_id.as_deref().is_some_and(|id| !id.trim().is_empty());
    let pre_dispatch = |err| if recovering_or_verifying { err } else { create_not_sent(err) };
    let sub = validate_account_sub(&account_sub).map_err(&pre_dispatch)?;
    let tz = time_zone.trim();
    if tz.is_empty() || tz.len() > 100 || tz.bytes().any(|b| b.is_ascii_control()) {
        return Err(pre_dispatch(calendar_err("transport_error", "Invalid time zone.", false)));
    }
    // Calendar creation has no idempotency key. No implicit transport retries.
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| pre_dispatch(calendar_err("transport_error", "Could not initialize Google Calendar.", false)))?;

    if let Some(existing_id) = existing_calendar_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let safe_id = validate_secondary_calendar_id(existing_id)?;
        let url = calendar_url(&[safe_id])?;
        let response = send_authed_calendar_request(&client, &cache, sub, false, |c, token| {
            c.get(url.as_str()).bearer_auth(token)
        })
        .await?;
        let status = response.status().as_u16();
        if status == 404 || status == 410 {
            return Err(calendar_err(
                "calendar_deleted",
                "The dedicated StudyFlow calendar was deleted in Google Calendar. Local Planner items were kept unchanged.",
                false,
            ));
        }
        if status == 429 {
            return Err(calendar_err("rate_limited", "Google Calendar rate limit reached.", true));
        }
        if !response.status().is_success() {
            return Err(calendar_err(
                "transport_error",
                "Could not verify the dedicated StudyFlow calendar.",
                status >= 500,
            ));
        }
        let body: Value = response
            .json()
            .await
            .map_err(|_| calendar_err("transport_error", "Invalid calendar response from Google.", true))?;
        if body["deleted"] == true || body["primary"] == true {
            return Err(calendar_err(
                "calendar_deleted",
                "The dedicated StudyFlow calendar is no longer available in Google Calendar.",
                false,
            ));
        }
        if body["id"].as_str() != Some(safe_id)
            || body["summary"].as_str() != Some(DEDICATED_CALENDAR_NAME)
        {
            return Err(calendar_err("transport_error", "Google could not verify the StudyFlow calendar ID and name.", false));
        }
        return Ok(json!({ "calendarId": safe_id, "created": false }));
    }

    let url = calendar_url(&[]).map_err(&pre_dispatch)?;
    let payload = json!({
        "summary": DEDICATED_CALENDAR_NAME,
        "timeZone": tz,
    });
    let response = send_authed_calendar_request(&client, &cache, sub, true, |c, token| {
        c.post(url.as_str()).bearer_auth(token).json(&payload)
    })
    .await?;
    let status = response.status().as_u16();
    if status == 408 || status >= 500 { return Err(create_uncertain()); }
    if status == 429 {
        return Err(create_not_sent(calendar_err("rate_limited", "Google Calendar rate limit reached.", true)));
    }
    if !response.status().is_success() {
        return Err(create_not_sent(calendar_err(
            "transport_error",
            "Could not create the dedicated StudyFlow calendar.",
            false,
        )));
    }
    let body: Value = response
        .json()
        .await
        .map_err(|_| create_uncertain())?;
    let created_id = body["id"]
        .as_str()
        .ok_or_else(create_uncertain)?;
    validate_secondary_calendar_id(created_id).map_err(|_| create_uncertain())?;
    Ok(json!({ "calendarId": created_id, "created": true }))
}

#[tauri::command]
pub async fn google_calendar_create_event(
    cache: State<'_, GoogleCalendarTokenCache>,
    account_sub: String,
    calendar_id: String,
    event: Value,
) -> Result<Value, String> {
    let sub = validate_account_sub(&account_sub)?;
    let safe_calendar_id = validate_secondary_calendar_id(&calendar_id)?;
    let event_id = event["eventId"]
        .as_str()
        .or_else(|| event["id"].as_str())
        .ok_or_else(|| calendar_err("transport_error", "Missing event ID.", false))?;
    let safe_event_id = validate_event_id(event_id)?;
    let body = sanitize_event_body(&event, safe_event_id)?;
    let client = https_client()
        .map_err(|message| calendar_err("transport_error", &message, false))?;
    let url = calendar_url(&[safe_calendar_id, "events"])?;

    let response = send_authed_calendar_request(&client, &cache, sub, false, |c, token| {
        c.post(url.as_str()).bearer_auth(token).json(&body)
    })
    .await?;
    let status = response.status().as_u16();
    if status == 409 {
        return Ok(json!({ "outcome": "already_exists", "eventId": safe_event_id }));
    }
    if status == 404 || status == 410 {
        return Err(calendar_err(
            "calendar_deleted",
            "The dedicated StudyFlow calendar was deleted in Google Calendar.",
            false,
        ));
    }
    if status == 429 {
        return Err(calendar_err("rate_limited", "Google Calendar rate limit reached.", true));
    }
    if !response.status().is_success() {
        return Err(calendar_err(
            "transport_error",
            "Could not create event in Google Calendar.",
            status >= 500,
        ));
    }
    let created: Value = response
        .json()
        .await
        .map_err(|_| calendar_err("transport_error", "Invalid event response from Google.", true))?;
    let etag = created["etag"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Google returned no event version (etag).", true))?;
    Ok(json!({
        "outcome": "created",
        "eventId": safe_event_id,
        "etag": etag,
    }))
}

#[tauri::command]
pub async fn google_calendar_get_event(
    cache: State<'_, GoogleCalendarTokenCache>,
    account_sub: String,
    calendar_id: String,
    event_id: String,
) -> Result<Value, String> {
    let sub = validate_account_sub(&account_sub)?;
    let safe_calendar_id = validate_secondary_calendar_id(&calendar_id)?;
    let safe_event_id = validate_event_id(&event_id)?;
    let client = https_client()
        .map_err(|message| calendar_err("transport_error", &message, false))?;
    let url = calendar_url(&[safe_calendar_id, "events", safe_event_id])?;

    let response = send_authed_calendar_request(&client, &cache, sub, false, |c, token| {
        c.get(url.as_str()).bearer_auth(token)
    })
    .await?;
    let status = response.status().as_u16();
    if status == 404 || status == 410 {
        return Ok(json!({ "found": false, "status": "deleted" }));
    }
    if status == 429 {
        return Err(calendar_err("rate_limited", "Google Calendar rate limit reached.", true));
    }
    if !response.status().is_success() {
        return Err(calendar_err(
            "transport_error",
            "Could not inspect existing event in Google Calendar.",
            status >= 500,
        ));
    }
    let remote: Value = response
        .json()
        .await
        .map_err(|_| calendar_err("transport_error", "Invalid event response from Google.", true))?;
    Ok(json!({
        "found": true,
        "event": {
            "id": remote["id"],
            "etag": remote["etag"],
            "status": remote["status"],
            "summary": remote["summary"],
            "description": remote["description"],
            "location": remote["location"],
            "start": remote["start"],
            "end": remote["end"],
            "extendedProperties": remote["extendedProperties"],
        }
    }))
}

#[tauri::command]
pub async fn google_calendar_update_event(
    cache: State<'_, GoogleCalendarTokenCache>,
    account_sub: String,
    calendar_id: String,
    event_id: String,
    expected_etag: String,
    event: Value,
) -> Result<Value, String> {
    let sub = validate_account_sub(&account_sub)?;
    let safe_calendar_id = validate_secondary_calendar_id(&calendar_id)?;
    let safe_event_id = validate_event_id(&event_id)?;
    let safe_etag = validate_etag(&expected_etag)?;
    let body = sanitize_event_body(&event, safe_event_id)?;
    let client = https_client()
        .map_err(|message| calendar_err("transport_error", &message, false))?;
    let url = calendar_url(&[safe_calendar_id, "events", safe_event_id])?;

    let response = send_authed_calendar_request(&client, &cache, sub, false, |c, token| {
        c.put(url.as_str())
            .bearer_auth(token)
            .header("If-Match", safe_etag)
            .json(&body)
    })
    .await?;
    let status = response.status().as_u16();
    if status == 412 {
        return Ok(json!({ "outcome": "precondition_failed", "eventId": safe_event_id }));
    }
    if status == 404 || status == 410 {
        return Ok(json!({ "outcome": "remote_deleted", "eventId": safe_event_id }));
    }
    if status == 429 {
        return Err(calendar_err("rate_limited", "Google Calendar rate limit reached.", true));
    }
    if !response.status().is_success() {
        return Err(calendar_err(
            "transport_error",
            "Could not update event in Google Calendar.",
            status >= 500,
        ));
    }
    let updated: Value = response
        .json()
        .await
        .map_err(|_| calendar_err("transport_error", "Invalid event update response from Google.", true))?;
    let etag = updated["etag"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| calendar_err("transport_error", "Google returned no updated event version (etag).", true))?;
    Ok(json!({
        "outcome": "updated",
        "eventId": safe_event_id,
        "etag": etag,
    }))
}

fn read_callback(
    listener: TcpListener,
    state: &str,
    response_body: &str,
) -> Result<CallbackOutcome, String> {
    let until = Instant::now() + Duration::from_secs(120);
    while Instant::now() < until {
        let (mut stream, _) = match listener.accept() {
            Ok(connection) => connection,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(80));
                continue;
            }
            Err(_) => return Err("Google sign-in was interrupted.".into()),
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
        let mut line = String::new();
        use std::io::Read;
        if BufReader::new(&stream)
            .take(8192)
            .read_line(&mut line)
            .is_err()
        {
            continue;
        }
        let mut parts = line.split_whitespace();
        if parts.next() != Some("GET") {
            continue;
        }
        let Some(target) = parts
            .next()
            .filter(|target| target.starts_with("/callback?"))
        else {
            continue;
        };
        let Ok(url) = Url::parse(&format!("http://127.0.0.1{target}")) else {
            continue;
        };
        let values: HashMap<_, _> = url.query_pairs().collect();
        if values.get("state").map(|value| value.as_ref()) != Some(state) {
            continue;
        }
        let _ = write!(
            stream,
            "HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nContent-Length: {}\r\n\r\n{}",
            response_body.len(),
            response_body
        );
        if values.get("error").map(|value| value.as_ref()) == Some("access_denied") {
            return Ok(CallbackOutcome::Denied);
        }
        return match values.get("code") {
            Some(code) if !code.is_empty() => Ok(CallbackOutcome::Code(code.to_string())),
            _ => Ok(CallbackOutcome::Cancelled),
        };
    }
    Err("Google sign-in timed out. Try again from StudyFlow.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_least_privilege_calendar_scopes() {
        assert!(validate_calendar_scopes(
            "openid https://www.googleapis.com/auth/calendar.app.created"
        )
        .is_ok());
        assert!(validate_calendar_scopes("openid email profile").is_err());
        assert!(validate_calendar_scopes(
            "https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar"
        )
        .is_err());
        assert!(validate_calendar_scopes(
            "https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/drive.appdata"
        )
        .is_err());
    }

    #[test]
    fn rejects_primary_or_personal_calendar_ids() {
        assert!(validate_secondary_calendar_id("primary").is_err());
        assert!(validate_secondary_calendar_id("student@gmail.com").is_err());
        assert!(validate_secondary_calendar_id("../primary").is_err());
        assert!(validate_secondary_calendar_id("sf-cal-1@group.calendar.google.com").is_ok());
    }

    #[test]
    fn validates_deterministic_event_ids_and_etags() {
        assert!(validate_event_id("sf0123456789abcdefghij").is_ok());
        assert!(validate_event_id("short").is_ok());
        assert!(validate_event_id("bad/id").is_err());
        assert!(validate_event_id("BADUPPERCASE").is_err());
        assert!(validate_etag("\"etag-123\"").is_ok());
        assert!(validate_etag("bad\r\nheader").is_err());
        assert!(validate_etag("").is_err());
    }
}
