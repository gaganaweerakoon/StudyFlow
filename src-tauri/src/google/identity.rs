//! Desktop verification stays in the native process. No token goes into a
//! WorkspaceSnapshot, IPC profile or error. No registration in the legacy shell.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde_json::{json, Value};
const REJECT: &str = "Firebase could not verify this Google account.";
pub struct Verified {
    pub project: String,
    pub uid: String,
    pub google_sub: String,
    pub refresh: String,
    pub until_ms: u64,
}
fn verified(project: &str, sub: &str, response: &Value) -> Result<Verified, String> {
    let uid = response["localId"].as_str().ok_or(REJECT)?;
    let refresh = response["refreshToken"].as_str().ok_or(REJECT)?;
    let token = response["idToken"].as_str().ok_or(REJECT)?;
    // Claims are an additional consistency check on a response obtained directly
    // from Firebase over TLS. Never use this function on an externally supplied JWT.
    let mut parts = token.split('.');
    let (_, Some(payload), Some(sig), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(REJECT.into());
    };
    let decoded = URL_SAFE_NO_PAD.decode(payload).map_err(|_| REJECT)?;
    let claims: Value = serde_json::from_slice(&decoded).map_err(|_| REJECT)?;
    if project.is_empty()
        || sub.is_empty()
        || uid.is_empty()
        || refresh.is_empty()
        || sig.is_empty()
        || response["providerId"] != "google.com"
        || response["needConfirmation"] == true
        || claims["aud"] != project
        || claims["iss"] != format!("https://securetoken.google.com/{project}")
        || claims["sub"] != uid
        || claims["email_verified"] != true
        || claims["firebase"]["sign_in_provider"] != "google.com"
        || claims["firebase"]["identities"]["google.com"] != json!([sub])
    {
        return Err(REJECT.into());
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| REJECT)?
        .as_secs();
    let expiry = claims["exp"].as_u64().ok_or(REJECT)?;
    if expiry <= now + 60 || expiry > now + 3660 {
        return Err(REJECT.into());
    }
    Ok(Verified {
        until_ms: (expiry - 60) * 1000,
        project: project.into(),
        uid: uid.into(),
        google_sub: sub.into(),
        refresh: refresh.into(),
    })
}
pub async fn exchange(
    client: &reqwest::Client,
    access: &str,
    sub: &str,
    project: &str,
    key: &str,
) -> Result<Verified, String> {
    if project.is_empty() || key.is_empty() {
        return Err("Configure Firebase sign-in first.".into());
    }
    let body = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("access_token", access)
        .append_pair("providerId", "google.com")
        .finish();
    let mut endpoint =
        url::Url::parse("https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp")
            .map_err(|_| REJECT)?;
    endpoint.query_pairs_mut().append_pair("key", key);
    let response = client
        .post(endpoint)
        .json(&json!({"requestUri":"http://localhost","postBody":body,"returnSecureToken":true}))
        .send()
        .await
        .map_err(|_| "Sign-in unavailable.")?
        .error_for_status()
        .map_err(|_| REJECT)?
        .json::<Value>()
        .await
        .map_err(|_| REJECT)?;
    verified(project, sub, &response)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn response_binding() {
        let expiry = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 3600;
        let claims = json!({"exp":expiry,"iss":"https://securetoken.google.com/p","aud":"p","sub":"uid","email_verified":true,"firebase":{"sign_in_provider":"google.com","identities":{"google.com":["g"]}}});
        let mut response = json!({"localId":"uid","providerId":"google.com","refreshToken":"fake","idToken":format!("h.{}.s",URL_SAFE_NO_PAD.encode(claims.to_string()))});
        assert!(verified("p", "g", &response).is_ok());
        assert!(verified("other", "g", &response).is_err());
        assert!(verified("p", "other", &response).is_err());
        let mut expired = claims.clone();
        expired["exp"] = json!(1);
        let mut old = response.clone();
        old["idToken"] = json!(format!(
            "h.{}.s",
            URL_SAFE_NO_PAD.encode(expired.to_string())
        ));
        assert!(verified("p", "g", &old).is_err());
        response["localId"] = json!("wrong");
        assert!(verified("p", "g", &response).is_err());
    }
}
