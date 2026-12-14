use crate::google_loopback::{
    read_callback, BrowserSignIn, BrowserSignal, CallbackOutcome, SIGN_IN_TIMEOUT,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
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
    session: Option<String>,
}

#[derive(Default)]
pub struct GoogleCalendarTokenCache(
    Mutex<HashMap<String, CachedAccessToken>>,
    Mutex<HashMap<String, CalendarLifecycle>>,
    BrowserSignIn,
    BrowserSignIn,
);

#[derive(Default)]
struct CalendarLifecycle {
    generation: u64,
    blocked: bool,
    gate: Arc<tokio::sync::Mutex<()>>,
    attempt: Option<String>,
    invalidated_session: Option<String>,
}

/// Native-only Calendar adapter. Create from an opaque verified session handle.
pub(crate) struct ScopedCalendar<'a> {
    boundary: &'a boundary::Boundary,
    handle: &'a str,
    subject: String,
    key: String,
}

#[derive(Clone, Copy)]
enum CalendarAccount<'a> {
    Legacy(&'a str),
    Scoped(&'a ScopedCalendar<'a>),
}

impl<'a> CalendarAccount<'a> {
    fn key(self) -> std::borrow::Cow<'a, str> {
        match self {
            Self::Legacy(sub) => format!("legacy/{sub}").into(),
            Self::Scoped(scope) => scope.key.as_str().into(),
        }
    }

    fn session(self) -> Option<&'a str> {
        match self {
            Self::Legacy(_) => None,
            Self::Scoped(scope) => Some(scope.handle),
        }
    }

    fn current(self) -> Result<(), String> {
        if let Self::Scoped(scope) = self {
            scope
                .boundary
                .calendar_context(scope.handle)
                .map_err(|_| fenced())?;
        }
        Ok(())
    }

    fn online(self, grant_required: bool) -> Result<(), String> {
        if let Self::Scoped(scope) = self {
            let valid = if grant_required {
                scope.boundary.check_calendar(scope.handle, &scope.subject)
            } else {
                scope
                    .boundary
                    .expected_google_sub(scope.handle)
                    .and_then(|sub| {
                        if sub == scope.subject {
                            Ok(())
                        } else {
                            Err(fenced())
                        }
                    })
            };
            valid.map_err(|_| fenced())?;
        }
        Ok(())
    }

    fn read(self) -> Result<Option<(String, String)>, String> {
        match self {
            Self::Legacy(sub) => crate::credentials::read_google_calendar(sub),
            Self::Scoped(scope) => scope
                .boundary
                .with_calendar_context(scope.handle, |_, _, _| {
                    crate::credentials::read_owner_calendar(&scope.key)
                }),
        }
    }

    fn write(self, token: &str) -> Result<(), String> {
        match self {
            Self::Legacy(sub) => {
                crate::credentials::write_google_calendar(sub, token, CALENDAR_APP_CREATED_SCOPE)
            }
            Self::Scoped(scope) => scope
                .boundary
                .with_calendar_context(scope.handle, |_, _, _| {
                    crate::credentials::write_owner_calendar(
                        &scope.key,
                        token,
                        CALENDAR_APP_CREATED_SCOPE,
                    )
                }),
        }
    }

    fn delete(self) -> Result<(), String> {
        match self {
            Self::Legacy(sub) => crate::credentials::delete_google_calendar(sub),
            Self::Scoped(scope) => scope
                .boundary
                .with_calendar_context(scope.handle, |_, _, _| {
                    crate::credentials::delete_owner_calendar(&scope.key)
                }),
        }
    }

    fn clear_grant(self) -> Result<(), String> {
        if let Self::Scoped(scope) = self {
            scope
                .boundary
                .clear_calendar(scope.handle)
                .map_err(|_| fenced())?;
        }
        Ok(())
    }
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
    fn lifecycle(
        &self,
    ) -> Result<std::sync::MutexGuard<'_, HashMap<String, CalendarLifecycle>>, String> {
        self.1.lock().map_err(|_| fenced())
    }

    fn ticket(
        &self,
        account: CalendarAccount<'_>,
    ) -> Result<(u64, Arc<tokio::sync::Mutex<()>>), String> {
        let mut rows = self.lifecycle()?;
        let row = rows.entry(account.key().into_owned()).or_default();
        if row.blocked || account.session().is_some_and(|handle| row.invalidated_session.as_deref() == Some(handle)) {
            return Err(fenced());
        }
        Ok((row.generation, row.gate.clone()))
    }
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
    signal: Option<Arc<BrowserSignal>>,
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
        read_callback(listener, &state, callback_body, signal.as_deref(), Duration::from_secs(120))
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

fn cache_get(cache: &GoogleCalendarTokenCache, account: CalendarAccount<'_>) -> Option<String> {
    let guard = cache.0.lock().ok()?;
    let key = account.key();
    let entry = guard.get(key.as_ref())?;
    (entry.session.as_deref() == account.session() && Instant::now() < entry.expires_at)
        .then(|| entry.access_token.clone())
}

fn cache_set(
    cache: &GoogleCalendarTokenCache,
    account: CalendarAccount<'_>,
    access_token: String,
    ttl: u64,
) {
    if let Ok(mut guard) = cache.0.lock() {
        guard.insert(
            account.key().into_owned(),
            CachedAccessToken {
                access_token,
                expires_at: Instant::now() + Duration::from_secs(ttl),
                session: account.session().map(str::to_owned),
            },
        );
    }
}

fn cache_clear(cache: &GoogleCalendarTokenCache, account: CalendarAccount<'_>) {
    if let Ok(mut guard) = cache.0.lock() {
        let key = account.key();
        if guard
            .get(key.as_ref())
            .is_some_and(|entry| entry.session.as_deref() == account.session())
        {
            guard.remove(key.as_ref());
        }
    }
}

fn access_ttl(account: CalendarAccount<'_>, expires_in: u64) -> u64 {
    let ttl = expires_in.saturating_sub(60);
    match account {
        CalendarAccount::Legacy(_) => ttl.clamp(30, 3540),
        CalendarAccount::Scoped(_) => ttl.min(3540),
    }
}

fn validate_bound_scopes(account: CalendarAccount<'_>, scopes: &str) -> Result<(), String> {
    let granted = validate_calendar_scopes(scopes)?;
    if matches!(account, CalendarAccount::Scoped(_))
        && granted.iter().any(|scope| !matches!(scope.as_str(), "openid" | CALENDAR_APP_CREATED_SCOPE))
    {
        return Err(calendar_err("scope_violation", "Calendar consent included an extra permission.", false));
    }
    Ok(())
}

fn calendar_result(sub: &str, ttl: u64) -> Value {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    json!({"accountSub": sub, "grantedScopes": [CALENDAR_APP_CREATED_SCOPE], "expiresAtMs": now + ttl * 1000})
}

fn check_request(
    cache: &GoogleCalendarTokenCache,
    account: CalendarAccount<'_>,
    generation: u64,
    grant_required: bool,
) -> Result<(), String> {
    account.online(grant_required)?;
    let (current, _) = cache.ticket(account)?;
    if current == generation { Ok(()) } else { Err(fenced()) }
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
    account: CalendarAccount<'_>,
    force_refresh: bool,
    generation: u64,
    grant_required: bool,
) -> Result<(String, u64), String> {
    check_request(cache, account, generation, grant_required)?;
    if !force_refresh {
        if let Some(token) = cache_get(cache, account) {
            return Ok((token, 0));
        }
    }
    let stored = account
        .read()
        .map_err(|message| calendar_err("revoked", &message, false))?;
    let Some((refresh_token, stored_scope)) = stored else {
        cache_clear(cache, account);
        return Err(calendar_err(
            "revoked",
            "Google Calendar permission is missing or was revoked. Reconnect Google Calendar to continue.",
            false,
        ));
    };
    validate_bound_scopes(account, &stored_scope)?;
    let (client_id, client_secret) = desktop_oauth_client()
        .map_err(|message| calendar_err("transport_error", &message, false))?;

    check_request(cache, account, generation, grant_required)?;
    let response = client
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("client_id", client_id.as_str()),
            ("client_secret", client_secret.as_str()),
            ("refresh_token", refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await;
    check_request(cache, account, generation, grant_required)?;
    let response = response.map_err(|err| map_reqwest_network_err(&err))?;
    let status = response.status().as_u16();
    if status == 400 || status == 401 {
        let _ = account.delete();
        let _ = account.clear_grant();
        cache_clear(cache, account);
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

    let token = response.json::<Value>().await;
    check_request(cache, account, generation, grant_required)?;
    let token = token.map_err(|_| calendar_err("transport_error", "Invalid token refresh response.", true))?;
    if let Some(scope_str) = token["scope"].as_str() {
        if let Err(err) = validate_bound_scopes(account, scope_str) {
            let _ = account.delete();
            let _ = account.clear_grant();
            cache_clear(cache, account);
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
    let ttl = access_ttl(
        account,
        token["expires_in"].as_u64().unwrap_or(match account {
            CalendarAccount::Legacy(_) => 3600,
            CalendarAccount::Scoped(_) => 0,
        }),
    );
    if ttl == 0 {
        return Err(fenced());
    }
    if let CalendarAccount::Scoped(scope) = account {
        let profile = client
            .get("https://openidconnect.googleapis.com/v1/userinfo")
            .bearer_auth(&access_token);
        check_request(cache, account, generation, grant_required)?;
        let response = profile.send().await;
        check_request(cache, account, generation, grant_required)?;
        let response = response.map_err(|err| map_reqwest_network_err(&err))?;
        if !response.status().is_success() {
            return Err(fenced());
        }
        let profile = response.json::<Value>().await;
        check_request(cache, account, generation, grant_required)?;
        let profile = profile.map_err(|_| fenced())?;
        if profile["sub"] != scope.subject {
            let _ = account.delete();
            let _ = account.clear_grant();
            cache_clear(cache, account);
            return Err(fenced());
        }
    }
    let rotated_token = token["refresh_token"].as_str().filter(|s| !s.is_empty());
    let key = account.key();
    let rows = cache.lifecycle()?;
    if !rows
        .get(key.as_ref())
        .is_some_and(|r| !r.blocked && r.generation == generation)
    {
        return Err(fenced());
    }
    account.online(grant_required)?;
    if let Some(rotated) = rotated_token.filter(|value| *value != refresh_token.as_str()) {
        account.write(rotated).map_err(|_| {
            calendar_err(
                "transport_error",
                "Could not save refreshed Calendar access.",
                false,
            )
        })?;
    }
    cache_set(cache, account, access_token.clone(), ttl);
    Ok((access_token, ttl))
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
    account: CalendarAccount<'_>,
    generation: u64,
) -> String {
    let body_text = response.text().await.unwrap_or_default();
    if let Err(err) = check_request(cache, account, generation, true) {
        return err;
    }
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
    let _ = account.delete();
    let _ = account.clear_grant();
    cache_clear(cache, account);
    calendar_err(
        "revoked",
        "Google Calendar permission is missing or was revoked. Reconnect Google Calendar.",
        false,
    )
}

struct CalendarResponse<'a> {
    response: reqwest::Response,
    cache: &'a GoogleCalendarTokenCache,
    account: CalendarAccount<'a>,
    generation: u64,
}

impl CalendarResponse<'_> {
    fn status(&self) -> reqwest::StatusCode {
        self.response.status()
    }

    async fn json(self) -> Result<Value, String> {
        let result = self.response.json().await;
        check_request(self.cache, self.account, self.generation, true)?;
        result
            .map_err(|_| calendar_err("transport_error", "Invalid Google Calendar response.", true))
    }
}

async fn send_authed_calendar_request<'a, F>(
    client: &reqwest::Client,
    cache: &'a GoogleCalendarTokenCache,
    account: CalendarAccount<'a>,
    first_create: bool,
    build: F,
) -> Result<CalendarResponse<'a>, String>
where
    F: Fn(&reqwest::Client, &str) -> reqwest::RequestBuilder,
{
    let rejected = |err| {
        if first_create {
            create_not_sent(err)
        } else {
            err
        }
    };
    let (generation, gate) = cache.ticket(account).map_err(&rejected)?;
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
    let wrap = |response| CalendarResponse {
        response,
        cache,
        account,
        generation,
    };
    let (token, _) = acquire_calendar_access_token(client, cache, account, false, generation, true)
        .await
        .map_err(&rejected)?;
    check_request(cache, account, generation, true).map_err(&rejected)?;
    let response = build(client, &token).send().await;
    check_request(cache, account, generation, true).map_err(|err| {
        if first_create {
            create_uncertain()
        } else {
            err
        }
    })?;
    let response = response.map_err(&network_error)?;
    if response.status().as_u16() == 401 {
        cache_clear(cache, account);
        let (refreshed, _) =
            acquire_calendar_access_token(client, cache, account, true, generation, true)
                .await
                .map_err(&rejected)?;
        check_request(cache, account, generation, true).map_err(&rejected)?;
        let retry = build(client, &refreshed).send().await;
        check_request(cache, account, generation, true).map_err(|err| {
            if first_create {
                create_uncertain()
            } else {
                err
            }
        })?;
        let retry = retry.map_err(&network_error)?;
        let retry_status = retry.status().as_u16();
        if retry_status == 401 {
            let _ = account.delete();
            let _ = account.clear_grant();
            cache_clear(cache, account);
            return Err(rejected(calendar_err(
                "revoked",
                "Google Calendar permission was revoked or rejected. Reconnect Google Calendar.",
                false,
            )));
        }
        if retry_status == 403 {
            return Err(rejected(
                map_forbidden_or_rate_limit(retry, cache, account, generation).await,
            ));
        }
        return Ok(wrap(retry));
    }
    if response.status().as_u16() == 403 {
        return Err(rejected(
            map_forbidden_or_rate_limit(response, cache, account, generation).await,
        ));
    }
    Ok(wrap(response))
}

#[tauri::command]
pub async fn google_sign_in() -> Result<Value, String> {
    google_profile().await.map(|(profile, _)| profile)
}

pub(crate) mod boundary;
pub(crate) mod identity;

// Called only by the verified bootstrap. Never serialize refresh material to IPC.
pub(crate) async fn verified_login() -> Result<identity::Verified, String> {
    let project = option_env!("STUDYFLOW_FIREBASE_PROJECT_ID").ok_or("Configure the Firebase project.")?;
    let key = option_env!("STUDYFLOW_FIREBASE_API_KEY").ok_or("Configure the Firebase client.")?;
    let (profile, access) = google_profile().await?;
    let sub = profile["id"].as_str().ok_or("Google identity missing.")?;
    identity::exchange(&https_client()?, &access, sub, project, key).await
}

async fn google_profile() -> Result<(Value, String), String> {
    let (client_id, client_secret) = desktop_oauth_client()?;
    let (outcome, verifier, redirect) = run_pkce_loopback_oauth(
        &client_id,
        "openid email profile",
        &[("prompt", "select_account")],
        "Return to StudyFlow to finish signing in.",
        None,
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
    Ok((json!({"id":profile["sub"],"name":profile["name"].as_str().unwrap_or(email),"email":email}), access_token.to_owned()))
}

#[tauri::command]
pub fn google_calendar_cancel_sign_in(
    cache: State<'_, GoogleCalendarTokenCache>,
    attempt_id: String,
) -> bool {
    cache.2.cancel(&attempt_id)
}

#[tauri::command]
pub async fn google_calendar_connect(
    cache: State<'_, GoogleCalendarTokenCache>,
    expected_account_sub: Option<String>,
    login_hint: Option<String>,
    attempt_id: String,
) -> Result<Value, String> {
    connect_calendar(&cache, expected_account_sub, login_hint, attempt_id, None).await
}

async fn connect_calendar(
    cache: &GoogleCalendarTokenCache,
    expected_account_sub: Option<String>,
    login_hint: Option<String>,
    attempt_id: String,
    scoped: Option<&ScopedCalendar<'_>>,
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
    let initial: HashMap<String, (u64, bool)> = cache
        .lifecycle()?
        .iter()
        .map(|(sub, row)| (sub.clone(), (row.generation, row.blocked)))
        .collect();
    let expected_key = scoped.map(|scope| scope.key.clone()).or_else(|| {
        expected_account_sub
            .as_deref()
            .map(|sub| CalendarAccount::Legacy(sub).key().into_owned())
    });
    if expected_key
        .as_ref()
        .and_then(|key| initial.get(key))
        .is_some_and(|r| r.1)
    {
        return Err(fenced());
    }
    let connect_guard = || {
        if let Some(scope) = scoped {
            let generation = initial.get(&scope.key).map_or(0, |row| row.0);
            check_request(cache, CalendarAccount::Scoped(scope), generation, false)?;
        }
        Ok::<(), String>(())
    };
    connect_guard()?;
    let clean_hint = login_hint.as_deref().map(str::trim).filter(|hint| {
        !hint.is_empty() && hint.len() <= 254 && !hint.bytes().any(|byte| byte.is_ascii_control())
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

    if Uuid::parse_str(&attempt_id).is_err() {
        return Err(calendar_err(
            "transport_error",
            "Could not identify this sign-in attempt.",
            false,
        ));
    }
    let browser = if scoped.is_some() { &cache.3 } else { &cache.2 };
    let attempt = browser
        .begin(attempt_id.clone())
        .map_err(|message| calendar_err("transport_error", message, true))?;
    let _registered = if let Some(scope) = scoped {
        let mut rows = cache.lifecycle()?;
        let row = rows.entry(scope.key.clone()).or_default();
        if row.blocked || row.generation != initial.get(&scope.key).map_or(0, |row| row.0) {
            return Err(fenced());
        }
        row.attempt = Some(attempt_id.clone());
        Some(CalendarAttempt {
            cache,
            key: &scope.key,
            attempt_id: &attempt_id,
        })
    } else {
        None
    };
    connect_guard()?;
    let (outcome, verifier, redirect) = run_pkce_loopback_oauth(
        &client_id,
        &scope,
        &extra_params,
        "Return to StudyFlow to finish connecting Google Calendar.",
        Some(attempt.signal.clone()),
    )
    .await
    .map_err(|message| {
        if message == SIGN_IN_TIMEOUT {
            calendar_err("sign_in_timeout", "Google did not finish connecting. If your browser showed 403 or Access blocked, ask the app publisher to approve this Google account for the pilot, then try again.", true)
        } else {
            calendar_err("transport_error", &message, true)
        }
    })?;

    let code = match outcome {
        CallbackOutcome::Code(code) => code,
        CallbackOutcome::Denied => {
            return Err(calendar_err(
                "denied",
                "Google did not authorize this connection. If your account was blocked, ask the app publisher to approve it for the pilot or try an approved account.",
                false,
            ));
        }
        CallbackOutcome::Cancelled => {
            return Err(calendar_err(
                "sign_in_cancelled",
                "Google Calendar sign-in was cancelled. You can try again.",
                true,
            ));
        }
    };

    connect_guard()?;
    let client =
        https_client().map_err(|message| calendar_err("transport_error", &message, false))?;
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
        .await;
    connect_guard()?;
    let response = response.map_err(|err| map_reqwest_network_err(&err))?;
    if !response.status().is_success() {
        return Err(calendar_err(
            "transport_error",
            "Google rejected the Calendar authorization code.",
            false,
        ));
    }
    let token = response.json::<Value>().await;
    connect_guard()?;
    let token = token.map_err(|_| {
        calendar_err("transport_error", "Google returned an invalid token response.", false)
    })?;
    let revoke = |token| revoke_calendar_connection(&client, &connect_guard, token);
    let access_token = token["access_token"].as_str().unwrap_or("");
    let refresh_token = token["refresh_token"].as_str().unwrap_or("");
    let granted_scope_str = token["scope"].as_str().unwrap_or("");

    let consent_account = scoped.map_or(CalendarAccount::Legacy(""), CalendarAccount::Scoped);
    if let Err(scope_err) = validate_bound_scopes(consent_account, granted_scope_str) {
        revoke(refresh_token).await;
        revoke(access_token).await;
        return Err(scope_err);
    }
    if access_token.is_empty() || refresh_token.is_empty() {
        revoke(refresh_token).await;
        revoke(access_token).await;
        return Err(calendar_err(
            "revoked",
            "Google did not return an offline Calendar credential. Try connecting again and approve access.",
            false,
        ));
    }

    connect_guard()?;
    let profile_res = client
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(access_token)
        .send()
        .await;
    connect_guard()?;
    let profile_res = profile_res.map_err(|err| map_reqwest_network_err(&err))?;
    if !profile_res.status().is_success() {
        revoke(refresh_token).await;
        return Err(calendar_err(
            "transport_error",
            "Could not verify the connected Google account.",
            true,
        ));
    }
    let profile = profile_res.json::<Value>().await;
    connect_guard()?;
    let profile = profile.map_err(|_| {
        calendar_err("transport_error", "Google returned an invalid account response.", false)
    })?;
    let sub = match profile["sub"]
        .as_str()
        .ok_or(())
        .and_then(|s| validate_account_sub(s).map_err(|_| ()))
    {
        Ok(sub) => sub,
        Err(()) => {
            revoke(refresh_token).await;
            return Err(calendar_err(
                "wrong_account",
                "Google did not return a valid account identifier.",
                false,
            ));
        }
    };
    if let Some(expected) = expected_account_sub.as_deref() {
        if expected != sub {
            revoke(refresh_token).await;
            revoke(access_token).await;
            return Err(calendar_err(
                "wrong_account",
                "You approved Calendar access for a different Google account. Choose the matching account or disconnect first.",
                false,
            ));
        }
    }

    let account = scoped.map_or(CalendarAccount::Legacy(sub), CalendarAccount::Scoped);
    let key = account.key();
    let (generation, gate) = cache.ticket(account)?;
    if initial.get(key.as_ref()).copied().unwrap_or((0, false)) != (generation, false) {
        return Err(fenced());
    }
    let _permit = gate.lock().await;
    let rows = cache.lifecycle()?;
    if !rows
        .get(key.as_ref())
        .is_some_and(|r| !r.blocked && r.generation == generation)
    {
        return Err(fenced());
    }
    account.online(false)?;
    let expires_in =
        token["expires_in"]
            .as_u64()
            .unwrap_or(if scoped.is_some() { 0 } else { 3600 });
    let ttl = access_ttl(account, expires_in);
    if ttl == 0 {
        return Err(fenced());
    }
    account
        .write(refresh_token)
        .map_err(|message| calendar_err("transport_error", &message, false))?;
    let mut result = calendar_result(sub, expires_in.min(3600).saturating_sub(60));
    if let Some(scope) = scoped {
        result["grant"] = scope
            .boundary
            .bind_calendar(scope.handle, &result)
            .map_err(|_| fenced())?;
    }
    cache_set(cache, account, access_token.to_owned(), ttl);
    Ok(result)
}

struct CalendarAttempt<'a> {
    cache: &'a GoogleCalendarTokenCache,
    key: &'a str,
    attempt_id: &'a str,
}

impl Drop for CalendarAttempt<'_> {
    fn drop(&mut self) {
        if let Ok(mut rows) = self.cache.lifecycle() {
            if let Some(row) = rows.get_mut(self.key) {
                if row.attempt.as_deref() == Some(self.attempt_id) {
                    row.attempt = None;
                }
            }
        }
    }
}

async fn revoke_calendar_connection<F: Fn() -> Result<(), String>>(
    client: &reqwest::Client,
    check: &F,
    token: &str,
) {
    if check().is_ok() {
        revoke_token_best_effort(client, token).await;
        let _ = check();
    }
}

#[tauri::command]
pub fn google_calendar_status(
    cache: State<'_, GoogleCalendarTokenCache>,
    account_sub: String,
) -> Result<Value, String> {
    let sub = validate_account_sub(&account_sub)?;
    calendar_status(&cache, CalendarAccount::Legacy(sub), sub)
}

fn calendar_status(
    cache: &GoogleCalendarTokenCache,
    account: CalendarAccount<'_>,
    sub: &str,
) -> Result<Value, String> {
    account.current()?;
    if !cfg!(windows) {
        return Ok(json!({
            "available": false,
            "connected": false,
            "accountSub": sub,
            "grantedScopes": [],
        }));
    }
    let rows = cache.lifecycle()?;
    if rows.get(account.key().as_ref()).is_some_and(|r| r.blocked) {
        return Ok(
            json!({"available": true, "connected": false, "accountSub": sub, "grantedScopes": []}),
        );
    }
    match account.read() {
        Ok(Some((_, scope))) if validate_bound_scopes(account, &scope).is_ok() => Ok(json!({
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
    disconnect_calendar(&cache, CalendarAccount::Legacy(sub)).await
}

async fn disconnect_calendar(
    cache: &GoogleCalendarTokenCache,
    account: CalendarAccount<'_>,
) -> Result<Value, String> {
    account.current()?;
    let key = account.key();
    // Publish the fence *before* awaiting work already in flight.
    let (generation, gate, attempt) = {
        let mut rows = cache.lifecycle()?;
        let row = rows.entry(key.to_string()).or_default();
        if account.session().is_some_and(|handle| row.invalidated_session.as_deref() == Some(handle)) {
            return Err(fenced());
        }
        row.generation = row.generation.checked_add(1).ok_or_else(fenced)?;
        row.blocked = true;
        (row.generation, row.gate.clone(), row.attempt.take())
    };
    if let Some(attempt) = attempt {
        cache.3.cancel(&attempt);
    }
    account.clear_grant()?;
    let _permit = gate.lock().await;
    let owns_disconnect = || {
        account.current()?;
        if cache
            .lifecycle()?
            .get(key.as_ref())
            .is_some_and(|row| row.generation == generation && row.blocked)
        {
            Ok(())
        } else {
            Err(fenced())
        }
    };
    owns_disconnect()?;
    let stored = account.read().ok().flatten();
    cache_clear(cache, account);
    account
        .delete()
        .map_err(|message| calendar_err("transport_error", &message, false))?;
    if let Some((refresh_token, _)) = stored {
        if let Ok(client) = https_client() {
            let can_revoke = || {
                owns_disconnect()?;
                account.online(false)
            };
            revoke_calendar_connection(&client, &can_revoke, &refresh_token).await;
        }
    }
    let current = owns_disconnect();
    if let Some(row) = cache.lifecycle()?.get_mut(key.as_ref()) {
        if row.generation == generation {
            row.blocked = false;
        }
    }
    current?;
    Ok(json!({ "disconnected": true }))
}

#[tauri::command]
pub async fn google_calendar_ensure_calendar(
    cache: State<'_, GoogleCalendarTokenCache>,
    account_sub: String,
    existing_calendar_id: Option<String>,
    time_zone: String,
) -> Result<Value, String> {
    let existing = existing_calendar_id
        .as_deref()
        .is_some_and(|id| !id.trim().is_empty());
    let sub = validate_account_sub(&account_sub).map_err(|err| {
        if existing {
            err
        } else {
            create_not_sent(err)
        }
    })?;
    ensure_calendar(
        &cache,
        CalendarAccount::Legacy(sub),
        existing_calendar_id,
        time_zone,
    )
    .await
}

fn scoped_event_body(account: CalendarAccount<'_>, event: &Value, event_id: &str) -> Result<Value, String> {
    let body = sanitize_event_body(event, event_id)?;
    if matches!(account, CalendarAccount::Scoped(_))
        && (body["summary"] != "Study session" || body["description"] != "Managed one-way by StudyFlow."
            || body.get("location").is_some())
    {
        return Err(calendar_err("scope_violation", "Calendar only accepts the minimal study session projection.", false));
    }
    Ok(body)
}

async fn ensure_calendar(
    cache: &GoogleCalendarTokenCache,
    account: CalendarAccount<'_>,
    existing_calendar_id: Option<String>,
    time_zone: String,
) -> Result<Value, String> {
    let recovering_or_verifying = existing_calendar_id
        .as_deref()
        .is_some_and(|id| !id.trim().is_empty());
    let pre_dispatch = |err| {
        if recovering_or_verifying {
            err
        } else {
            create_not_sent(err)
        }
    };
    let tz = time_zone.trim();
    if tz.is_empty() || tz.len() > 100 || tz.bytes().any(|b| b.is_ascii_control()) {
        return Err(pre_dispatch(calendar_err(
            "transport_error",
            "Invalid time zone.",
            false,
        )));
    }
    // Calendar creation has no idempotency key. No implicit transport retries.
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| {
            pre_dispatch(calendar_err(
                "transport_error",
                "Could not initialize Google Calendar.",
                false,
            ))
        })?;

    if let Some(existing_id) = existing_calendar_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let safe_id = validate_secondary_calendar_id(existing_id)?;
        let url = calendar_url(&[safe_id])?;
        let response = send_authed_calendar_request(&client, cache, account, false, |c, token| {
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
            return Err(calendar_err(
                "rate_limited",
                "Google Calendar rate limit reached.",
                true,
            ));
        }
        if !response.status().is_success() {
            return Err(calendar_err(
                "transport_error",
                "Could not verify the dedicated StudyFlow calendar.",
                status >= 500,
            ));
        }
        let body: Value = response.json().await.map_err(|_| {
            calendar_err(
                "transport_error",
                "Invalid calendar response from Google.",
                true,
            )
        })?;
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
            return Err(calendar_err(
                "transport_error",
                "Google could not verify the StudyFlow calendar ID and name.",
                false,
            ));
        }
        return Ok(json!({ "calendarId": safe_id, "created": false }));
    }

    let url = calendar_url(&[]).map_err(&pre_dispatch)?;
    let payload = json!({
        "summary": DEDICATED_CALENDAR_NAME,
        "timeZone": tz,
    });
    let response = send_authed_calendar_request(&client, cache, account, true, |c, token| {
        c.post(url.as_str()).bearer_auth(token).json(&payload)
    })
    .await?;
    let status = response.status().as_u16();
    if status == 408 || status >= 500 {
        return Err(create_uncertain());
    }
    if status == 429 {
        return Err(create_not_sent(calendar_err(
            "rate_limited",
            "Google Calendar rate limit reached.",
            true,
        )));
    }
    if !response.status().is_success() {
        return Err(create_not_sent(calendar_err(
            "transport_error",
            "Could not create the dedicated StudyFlow calendar.",
            false,
        )));
    }
    let body: Value = response.json().await.map_err(|_| create_uncertain())?;
    let created_id = body["id"].as_str().ok_or_else(create_uncertain)?;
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
    create_event(&cache, CalendarAccount::Legacy(sub), calendar_id, event).await
}

async fn create_event(
    cache: &GoogleCalendarTokenCache,
    account: CalendarAccount<'_>,
    calendar_id: String,
    event: Value,
) -> Result<Value, String> {
    let safe_calendar_id = validate_secondary_calendar_id(&calendar_id)?;
    let event_id = event["eventId"]
        .as_str()
        .or_else(|| event["id"].as_str())
        .ok_or_else(|| calendar_err("transport_error", "Missing event ID.", false))?;
    let safe_event_id = validate_event_id(event_id)?;
    let body = scoped_event_body(account, &event, safe_event_id)?;
    let client =
        https_client().map_err(|message| calendar_err("transport_error", &message, false))?;
    let url = calendar_url(&[safe_calendar_id, "events"])?;

    let response = send_authed_calendar_request(&client, cache, account, false, |c, token| {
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
        return Err(calendar_err(
            "rate_limited",
            "Google Calendar rate limit reached.",
            true,
        ));
    }
    if !response.status().is_success() {
        return Err(calendar_err(
            "transport_error",
            "Could not create event in Google Calendar.",
            status >= 500,
        ));
    }
    let created: Value = response.json().await.map_err(|_| {
        calendar_err(
            "transport_error",
            "Invalid event response from Google.",
            true,
        )
    })?;
    let etag = created["etag"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            calendar_err(
                "transport_error",
                "Google returned no event version (etag).",
                true,
            )
        })?;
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
    get_event(&cache, CalendarAccount::Legacy(sub), calendar_id, event_id).await
}

async fn get_event(
    cache: &GoogleCalendarTokenCache,
    account: CalendarAccount<'_>,
    calendar_id: String,
    event_id: String,
) -> Result<Value, String> {
    let safe_calendar_id = validate_secondary_calendar_id(&calendar_id)?;
    let safe_event_id = validate_event_id(&event_id)?;
    let client =
        https_client().map_err(|message| calendar_err("transport_error", &message, false))?;
    let url = calendar_url(&[safe_calendar_id, "events", safe_event_id])?;

    let response = send_authed_calendar_request(&client, cache, account, false, |c, token| {
        c.get(url.as_str()).bearer_auth(token)
    })
    .await?;
    let status = response.status().as_u16();
    if status == 404 || status == 410 {
        return Ok(json!({ "found": false, "status": "deleted" }));
    }
    if status == 429 {
        return Err(calendar_err(
            "rate_limited",
            "Google Calendar rate limit reached.",
            true,
        ));
    }
    if !response.status().is_success() {
        return Err(calendar_err(
            "transport_error",
            "Could not inspect existing event in Google Calendar.",
            status >= 500,
        ));
    }
    let remote: Value = response.json().await.map_err(|_| {
        calendar_err(
            "transport_error",
            "Invalid event response from Google.",
            true,
        )
    })?;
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
    update_event(
        &cache,
        CalendarAccount::Legacy(sub),
        calendar_id,
        event_id,
        expected_etag,
        event,
    )
    .await
}

async fn update_event(
    cache: &GoogleCalendarTokenCache,
    account: CalendarAccount<'_>,
    calendar_id: String,
    event_id: String,
    expected_etag: String,
    event: Value,
) -> Result<Value, String> {
    let safe_calendar_id = validate_secondary_calendar_id(&calendar_id)?;
    let safe_event_id = validate_event_id(&event_id)?;
    let safe_etag = validate_etag(&expected_etag)?;
    let body = scoped_event_body(account, &event, safe_event_id)?;
    let client =
        https_client().map_err(|message| calendar_err("transport_error", &message, false))?;
    let url = calendar_url(&[safe_calendar_id, "events", safe_event_id])?;

    let response = send_authed_calendar_request(&client, cache, account, false, |c, token| {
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
        return Err(calendar_err(
            "rate_limited",
            "Google Calendar rate limit reached.",
            true,
        ));
    }
    if !response.status().is_success() {
        return Err(calendar_err(
            "transport_error",
            "Could not update event in Google Calendar.",
            status >= 500,
        ));
    }
    let updated: Value = response.json().await.map_err(|_| {
        calendar_err(
            "transport_error",
            "Invalid event update response from Google.",
            true,
        )
    })?;
    let etag = updated["etag"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            calendar_err(
                "transport_error",
                "Google returned no updated event version (etag).",
                true,
            )
        })?;
    Ok(json!({
        "outcome": "updated",
        "eventId": safe_event_id,
        "etag": etag,
    }))
}

impl<'a> ScopedCalendar<'a> {
    pub(crate) fn new(boundary: &'a boundary::Boundary, handle: &'a str) -> Result<Self, String> {
        let (owner, device, subject) = boundary.calendar_context(handle).map_err(|_| fenced())?;
        validate_account_sub(&subject)?;
        let key = crate::credentials::calendar_owner_key(&owner, &device, &subject)
            .map_err(|_| fenced())?;
        Ok(Self {
            boundary,
            handle,
            subject,
            key,
        })
    }

    pub(crate) async fn connect(
        &self,
        cache: &GoogleCalendarTokenCache,
        attempt_id: String,
    ) -> Result<Value, String> {
        connect_calendar(
            cache,
            Some(self.subject.clone()),
            None,
            attempt_id,
            Some(self),
        )
        .await
    }

    pub(crate) fn cancel_sign_in(
        &self,
        cache: &GoogleCalendarTokenCache,
        attempt_id: &str,
    ) -> Result<bool, String> {
        CalendarAccount::Scoped(self).current()?;
        let matches = cache
            .lifecycle()?
            .get(&self.key)
            .and_then(|row| row.attempt.as_deref())
            == Some(attempt_id);
        Ok(matches && cache.3.cancel(attempt_id))
    }

    /// Validate a stored v2 grant with Google before allowing it in this session.
    pub(crate) async fn resume(&self, cache: &GoogleCalendarTokenCache) -> Result<Value, String> {
        let account = CalendarAccount::Scoped(self);
        account.online(false)?;
        let (generation, gate) = cache.ticket(account)?;
        let _permit = gate.lock().await;
        let client = https_client()?;
        let (_, ttl) =
            acquire_calendar_access_token(&client, cache, account, true, generation, false).await?;
        let rows = cache.lifecycle()?;
        if !rows
            .get(&self.key)
            .is_some_and(|row| !row.blocked && row.generation == generation)
        {
            return Err(fenced());
        }
        account.online(false)?;
        let mut result = calendar_result(&self.subject, ttl);
        result["grant"] = self
            .boundary
            .bind_calendar(self.handle, &result)
            .map_err(|_| fenced())?;
        Ok(result)
    }

    pub(crate) fn status(&self, cache: &GoogleCalendarTokenCache) -> Result<Value, String> {
        calendar_status(cache, CalendarAccount::Scoped(self), &self.subject)
    }

    pub(crate) async fn disconnect(
        &self,
        cache: &GoogleCalendarTokenCache,
    ) -> Result<Value, String> {
        disconnect_calendar(cache, CalendarAccount::Scoped(self)).await
    }

    /// Call while the session is still active and before the native store closes.
    /// Invalidate jobs and cancel browser consent without removing the saved grant.
    pub(crate) fn invalidate(&self, cache: &GoogleCalendarTokenCache) -> Result<(), String> {
        let account = CalendarAccount::Scoped(self);
        account.current()?;
        let attempt = {
            let mut rows = cache.lifecycle()?;
            let row = rows.entry(self.key.clone()).or_default();
            row.generation = row.generation.checked_add(1).ok_or_else(fenced)?;
            row.blocked = false;
            row.invalidated_session = Some(self.handle.into());
            let attempt = row.attempt.take();
            account.clear_grant()?;
            attempt
        };
        if let Some(attempt) = attempt {
            cache.3.cancel(&attempt);
        }
        cache_clear(cache, account);
        Ok(())
    }

    pub(crate) async fn ensure_calendar(
        &self,
        cache: &GoogleCalendarTokenCache,
        existing_calendar_id: Option<String>,
        time_zone: String,
    ) -> Result<Value, String> {
        ensure_calendar(
            cache,
            CalendarAccount::Scoped(self),
            existing_calendar_id,
            time_zone,
        )
        .await
    }

    pub(crate) async fn create_event(
        &self,
        cache: &GoogleCalendarTokenCache,
        calendar_id: String,
        event: Value,
    ) -> Result<Value, String> {
        create_event(cache, CalendarAccount::Scoped(self), calendar_id, event).await
    }

    pub(crate) async fn get_event(
        &self,
        cache: &GoogleCalendarTokenCache,
        calendar_id: String,
        event_id: String,
    ) -> Result<Value, String> {
        get_event(cache, CalendarAccount::Scoped(self), calendar_id, event_id).await
    }

    pub(crate) async fn update_event(
        &self,
        cache: &GoogleCalendarTokenCache,
        calendar_id: String,
        event_id: String,
        expected_etag: String,
        event: Value,
    ) -> Result<Value, String> {
        update_event(
            cache,
            CalendarAccount::Scoped(self),
            calendar_id,
            event_id,
            expected_etag,
            event,
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_slots_and_access_cache_isolate_owners_and_sessions() {
        use studyflow_storage::account::Owner;
        let owner = Owner {
            project: "p".into(),
            uid: "a".into(),
            workspace: "w".into(),
        };
        let key = crate::credentials::calendar_owner_key(&owner, "pc", "same-google-sub").unwrap();
        let other_owner = Owner {
            uid: "b".into(),
            ..owner.clone()
        };
        assert_ne!(
            key,
            crate::credentials::calendar_owner_key(&other_owner, "pc", "same-google-sub").unwrap()
        );
        assert_ne!(
            key,
            crate::credentials::calendar_owner_key(&owner, "pc-2", "same-google-sub").unwrap()
        );
        assert_ne!(
            key,
            crate::credentials::calendar_owner_key(&owner, "pc", "different-google-sub").unwrap()
        );

        let boundary = boundary::Boundary::default();
        let old = ScopedCalendar {
            boundary: &boundary,
            handle: "old",
            subject: "same-google-sub".into(),
            key: key.clone(),
        };
        let reopened = ScopedCalendar {
            boundary: &boundary,
            handle: "reopened",
            subject: old.subject.clone(),
            key,
        };
        let cache = GoogleCalendarTokenCache::default();
        let legacy = CalendarAccount::Legacy(&old.subject);
        let old_account = CalendarAccount::Scoped(&old);
        let reopened_account = CalendarAccount::Scoped(&reopened);
        cache_set(&cache, legacy, "legacy".into(), 60);
        cache_set(&cache, old_account, "old".into(), 60);
        assert_eq!(cache_get(&cache, legacy).as_deref(), Some("legacy"));
        assert_eq!(cache_get(&cache, old_account).as_deref(), Some("old"));
        assert!(cache_get(&cache, reopened_account).is_none());
        cache_set(&cache, reopened_account, "new".into(), 60);
        cache_clear(&cache, old_account);
        assert_eq!(cache_get(&cache, reopened_account).as_deref(), Some("new"));
        assert!(reopened_account.online(true).is_err());
        let (generation, _) = cache.ticket(old_account).unwrap();
        let old_key = old_account.key();
        {
            let mut rows = cache.lifecycle().unwrap();
            let row = rows.get_mut(old_key.as_ref()).unwrap();
            row.generation += 1;
            row.invalidated_session = Some(old.handle.into());
        }
        assert!(cache.ticket(old_account).is_err());
        assert_eq!(cache.ticket(reopened_account).unwrap().0, generation + 1);
        assert!(validate_bound_scopes(old_account, &format!("{CALENDAR_APP_CREATED_SCOPE} https://www.googleapis.com/auth/calendar.events.freebusy")).is_err());
    }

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
