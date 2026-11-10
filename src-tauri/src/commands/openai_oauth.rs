use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::timeout;
use tokio_util::sync::CancellationToken;
use url::Url;
use uuid::Uuid;

use crate::commands::http::client_builder;
use crate::commands::local_store::{local_kv_set, read_value};

const AUTHORIZATION_ENDPOINT: &str = "https://auth.openai.com/api/accounts/authorize";
const TOKEN_ENDPOINT: &str = "https://auth.openai.com/api/accounts/oauth/token";
const JWKS_ENDPOINT: &str = "https://auth.openai.com/.well-known/jwks.json";
const RESOURCE: &str = "https://api.openai.com/v1";
const HOST_ID_KEY: &str = "ai:openai:host-id";
const ACCOUNTS_KEY: &str = "ai:openai:registrations";
const REGISTRATION_KEY: &str = "ai:openai:registration";
const REQUIRED_SCOPE: &str = "chatgpt.tokens.use.direct";
static ACCOUNTS_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct OpenAIOAuthProfile {
    pub email: Option<String>,
    pub subject: String,
    pub client_id: String,
    pub scopes: Vec<String>,
    pub expires_at: u64,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct OAuthRecord {
    pub email: Option<String>,
    pub subject: String,
    pub client_id: String,
    pub ext_agent_host_id: String,
    pub id_token: String,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub token_type: String,
    pub scopes: Vec<String>,
    pub expires_at: u64,
}

#[derive(Clone, Serialize)]
pub struct OpenAIOAuthStartResult {
    pub profile: OpenAIOAuthProfile,
    pub record: OAuthRecord,
}

#[derive(Clone, Serialize)]
pub struct OpenAIOAuthTokenResult {
    pub access_token: String,
    pub record: OAuthRecord,
}

// Public registration metadata survives OAuth sign-out. Tokens remain in the vault.
#[derive(Clone, Default, Deserialize, Serialize)]
pub struct OAuthRegistration {
    client_id: String,
    subject: Option<String>,
    email: Option<String>,
    #[serde(default)]
    has_session: Option<bool>,
    #[serde(default)]
    session_version: u64,
}

fn parse_registration(value: Option<&str>) -> Result<Option<OAuthRegistration>, String> {
    let registration: Option<OAuthRegistration> = value
        .map(serde_json::from_str)
        .transpose()
        .map_err(|_| "Saved ChatGPT registration is invalid.".to_string())?;
    if registration.as_ref().is_some_and(|value| {
        value.client_id.trim().is_empty() || value.client_id == "dynamic_agent_client"
    }) {
        return Err("Saved ChatGPT registration is invalid.".into());
    }
    Ok(registration)
}

fn choose_host_id(saved: Option<&str>, existing: Option<&OAuthRecord>) -> String {
    saved
        .filter(|value| !value.trim().is_empty())
        .or_else(|| {
            existing
                .map(|record| record.ext_agent_host_id.as_str())
                .filter(|value| !value.trim().is_empty())
        })
        .map(str::to_string)
        .unwrap_or_else(|| format!("urn:uuid:{}", Uuid::new_v4()))
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub struct OpenAIAccounts {
    accounts: Vec<OAuthRegistration>,
    active_client_id: Option<String>,
}

impl From<&OAuthRecord> for OAuthRegistration {
    fn from(record: &OAuthRecord) -> Self {
        Self {
            client_id: record.client_id.clone(),
            subject: Some(record.subject.clone()),
            email: record.email.clone(),
            has_session: None,
            session_version: 0,
        }
    }
}

impl OpenAIAccounts {
    fn upsert(&mut self, incoming: OAuthRegistration) -> Result<(), String> {
        if incoming.client_id.trim().is_empty() || incoming.client_id == "dynamic_agent_client" {
            return Err("Saved ChatGPT registration is invalid.".into());
        }
        if let Some(current) = self
            .accounts
            .iter_mut()
            .find(|item| item.client_id == incoming.client_id)
        {
            if let Some(subject) = incoming.subject.as_deref() {
                validate_returning_identity(current.subject.as_deref(), subject)?;
                current.subject = incoming.subject;
                current.email = incoming.email;
            }
            // Session state belongs to the vault transaction, not a browser callback.
        } else {
            self.accounts.push(incoming);
        }
        Ok(())
    }
}

fn parse_accounts(current: Option<&str>, legacy: Option<&str>) -> Result<OpenAIAccounts, String> {
    let registry = if let Some(value) = current {
        serde_json::from_str::<OpenAIAccounts>(value)
            .map_err(|_| "Saved ChatGPT accounts are invalid.".to_string())?
    } else {
        let mut registry = OpenAIAccounts::default();
        if let Some(account) = parse_registration(legacy)? {
            registry.active_client_id = Some(account.client_id.clone());
            registry.accounts.push(account);
        }
        registry
    };
    let mut validated = OpenAIAccounts::default();
    for account in registry.accounts {
        if validated
            .accounts
            .iter()
            .any(|item| item.client_id == account.client_id)
        {
            return Err("Saved ChatGPT accounts contain duplicate registrations.".into());
        }
        validated.upsert(account)?;
    }
    if registry
        .active_client_id
        .as_ref()
        .is_some_and(|id| !validated.accounts.iter().any(|item| &item.client_id == id))
    {
        return Err("The selected ChatGPT registration is unavailable.".into());
    }
    validated.active_client_id = registry.active_client_id;
    Ok(validated)
}

fn load_accounts(app: &AppHandle) -> Result<OpenAIAccounts, String> {
    parse_accounts(
        read_value(app, ACCOUNTS_KEY)?.as_deref(),
        read_value(app, REGISTRATION_KEY)?.as_deref(),
    )
}

fn save_accounts(app: &AppHandle, accounts: &OpenAIAccounts) -> Result<(), String> {
    local_kv_set(
        app.clone(),
        ACCOUNTS_KEY.into(),
        serde_json::to_string(accounts)
            .map_err(|_| "Could not encode ChatGPT accounts".to_string())?,
    )
}

fn save_registration(app: &AppHandle, registration: &OAuthRegistration) -> Result<(), String> {
    let _guard = ACCOUNTS_LOCK
        .lock()
        .map_err(|_| "ChatGPT account store is unavailable")?;
    let mut accounts = load_accounts(app)?;
    accounts.upsert(registration.clone())?;
    save_accounts(app, &accounts)
}

#[tauri::command]
pub fn openai_oauth_accounts(app: AppHandle) -> Result<OpenAIAccounts, String> {
    // Metadata only: mounting Settings must never read tokens from the vault.
    load_accounts(&app)
}

#[tauri::command]
pub fn openai_oauth_update_account(
    app: AppHandle,
    client_id: Option<String>,
    registration: Option<OAuthRegistration>,
    has_session: Option<bool>,
    activate: bool,
) -> Result<OpenAIAccounts, String> {
    let _guard = ACCOUNTS_LOCK
        .lock()
        .map_err(|_| "ChatGPT account store is unavailable")?;
    let mut accounts = load_accounts(&app)?;
    if let Some(registration) = registration {
        accounts.upsert(registration)?;
    }
    if let Some(id) = &client_id {
        let account = accounts
            .accounts
            .iter_mut()
            .find(|item| &item.client_id == id)
            .ok_or_else(|| "ChatGPT registration not found".to_string())?;
        if has_session == Some(true) && account.subject.is_none() {
            return Err("ChatGPT account identity has not been validated".into());
        }
        if has_session.is_some() {
            account.has_session = has_session;
            if has_session == Some(false) {
                account.session_version = account.session_version.saturating_add(1);
            }
        }
    } else if has_session.is_some() {
        return Err("Select a ChatGPT account first".into());
    }
    if activate {
        accounts.active_client_id = client_id;
    }
    save_accounts(&app, &accounts)?;
    Ok(accounts)
}

fn select_registration(
    accounts: &OpenAIAccounts,
    requested: Option<&str>,
    new_account: bool,
    existing: Option<&OAuthRecord>,
) -> Result<Option<OAuthRegistration>, String> {
    if new_account {
        if existing.is_some() {
            return Err("A new ChatGPT account cannot reuse another account's credentials".into());
        }
        return Ok(None);
    }
    let id = requested
        .or_else(|| existing.map(|record| record.client_id.as_str()))
        .or(accounts.active_client_id.as_deref());
    let Some(id) = id else {
        return Ok(None);
    };
    if existing.is_some_and(|record| record.client_id != id) {
        return Err("ChatGPT account and credentials do not match".into());
    }
    let account = accounts
        .accounts
        .iter()
        .find(|item| item.client_id == id)
        .cloned()
        .or_else(|| {
            existing
                .filter(|record| record.client_id == id)
                .map(OAuthRegistration::from)
        })
        .ok_or_else(|| "ChatGPT registration not found".to_string())?;
    if let Some(record) = existing {
        validate_returning_identity(account.subject.as_deref(), &record.subject)?;
    }
    Ok(Some(account))
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    token_type: Option<String>,
    refresh_token: Option<String>,
    id_token: Option<String>,
    expires_in: Option<u64>,
    scope: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Jwks {
    keys: Vec<Jwk>,
}

#[derive(Debug, Deserialize)]
struct Jwk {
    kid: Option<String>,
    kty: String,
    alg: Option<String>,
    n: String,
    e: String,
}

#[derive(Debug, Deserialize)]
struct IdTokenClaims {
    sub: String,
    email: Option<String>,
    iss: String,
    aud: serde_json::Value,
    exp: usize,
    nonce: Option<String>,
}

fn random_url_token(bytes: usize) -> String {
    let mut value = vec![0u8; bytes];
    rand::rngs::OsRng.fill_bytes(&mut value);
    URL_SAFE_NO_PAD.encode(value)
}

fn pkce_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn query_value(url: &Url, key: &str) -> Option<String> {
    let mut values = url
        .query_pairs()
        .filter_map(|(name, value)| (name == key).then(|| value.into_owned()));
    let value = values.next();
    if values.next().is_some() {
        None
    } else {
        value
    }
}

#[derive(Default)]
pub struct OpenAIOAuthAttempts {
    attempts: Mutex<HashMap<String, (Instant, CancellationToken)>>,
    authorizing: tokio::sync::Mutex<()>,
}

impl OpenAIOAuthAttempts {
    fn token(&self, id: &str) -> CancellationToken {
        let mut attempts = self.attempts.lock().unwrap();
        attempts.retain(|_, (created, _)| created.elapsed() < Duration::from_secs(180));
        attempts
            .entry(id.to_string())
            .or_insert_with(|| (Instant::now(), CancellationToken::new()))
            .1
            .clone()
    }

    fn cancel(&self, id: &str) {
        // Preserve cancellation even when IPC dispatches cancel before start.
        self.token(id).cancel();
    }
}

async fn run_attempt<T>(
    manager: &OpenAIOAuthAttempts,
    id: &str,
    work: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let _authorization = manager
        .authorizing
        .try_lock()
        .map_err(|_| "Another ChatGPT sign-in is open. Complete or cancel it first.".to_string())?;
    let cancel = manager.token(id);
    let result = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("ChatGPT sign-in was cancelled.".into()),
        outcome = timeout(Duration::from_secs(110), work) => outcome.unwrap_or_else(|_| Err("ChatGPT sign-in timed out. Please try again.".into())),
    };
    manager.attempts.lock().unwrap().remove(id);
    result
}

#[tauri::command]
pub fn openai_oauth_cancel(attempts: tauri::State<'_, OpenAIOAuthAttempts>, attempt_id: String) {
    attempts.cancel(&attempt_id);
}

async fn send_callback(socket: &mut TcpStream, success: bool) {
    let (status, body) = if success {
        (
            "200 OK",
            "Sign-in completed. You can close this window and return to RoMix.",
        )
    } else {
        (
            "400 Bad Request",
            "Sign-in was not completed. Return to RoMix for details.",
        )
    };
    let response = format!("HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}", body.len());
    let _ = timeout(
        Duration::from_secs(2),
        socket.write_all(response.as_bytes()),
    )
    .await;
}

async fn read_callback(socket: &mut TcpStream, state: &str) -> Result<Url, String> {
    let mut request = Vec::new();
    loop {
        let mut chunk = [0; 1024];
        let count = socket
            .read(&mut chunk)
            .await
            .map_err(|_| "Could not read the sign-in callback".to_string())?;
        if count == 0 {
            return Err("Incomplete sign-in callback".into());
        }
        request.extend_from_slice(&chunk[..count]);
        if request.len() > 16 * 1024 {
            return Err("Sign-in callback was too large".into());
        }
        if request.windows(4).any(|value| value == b"\r\n\r\n") {
            break;
        }
    }
    let request =
        std::str::from_utf8(&request).map_err(|_| "Invalid sign-in callback".to_string())?;
    let target = request
        .lines()
        .next()
        .and_then(|line| line.strip_prefix("GET "))
        .and_then(|line| line.split_whitespace().next())
        .filter(|target| target.starts_with('/'))
        .ok_or_else(|| "Invalid sign-in callback".to_string())?;
    let callback = Url::parse(&format!("http://127.0.0.1{target}"))
        .map_err(|_| "Invalid sign-in callback".to_string())?;
    if callback.path() != "/auth/callback"
        || query_value(&callback, "state").as_deref() != Some(state)
        || (query_value(&callback, "code").is_none() && query_value(&callback, "error").is_none())
    {
        return Err("Invalid sign-in callback".into());
    }
    Ok(callback)
}

async fn callback_query(listener: TcpListener, state: &str) -> Result<(Url, TcpStream), String> {
    loop {
        let (mut socket, _) = listener
            .accept()
            .await
            .map_err(|_| "ChatGPT sign-in callback failed".to_string())?;
        match timeout(Duration::from_secs(5), read_callback(&mut socket, state)).await {
            Ok(Ok(callback)) => return Ok((callback, socket)),
            _ => send_callback(&mut socket, false).await,
        }
    }
}

async fn validate_id_token(
    id_token: &str,
    client_id: &str,
    nonce: &str,
) -> Result<IdTokenClaims, String> {
    let header = decode_header(id_token)
        .map_err(|_| "OpenAI returned an invalid identity token.".to_string())?;
    if header.alg != Algorithm::RS256 {
        return Err(
            "OpenAI returned an identity token with an unsupported signature algorithm."
                .to_string(),
        );
    }
    let kid = header
        .kid
        .ok_or_else(|| "OpenAI identity token did not identify its signing key.".to_string())?;
    let client = client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| format!("Could not prepare OpenAI identity validation: {error}"))?;
    let jwks = client
        .get(JWKS_ENDPOINT)
        .send()
        .await
        .map_err(|error| format!("Could not fetch OpenAI identity keys: {error}"))?
        .error_for_status()
        .map_err(|error| format!("OpenAI identity key request failed: {error}"))?
        .json::<Jwks>()
        .await
        .map_err(|error| format!("OpenAI identity keys were invalid: {error}"))?;
    let key = jwks
        .keys
        .into_iter()
        .find(|key| {
            key.kid.as_deref() == Some(kid.as_str())
                && key.kty == "RSA"
                && key.alg.as_deref().unwrap_or("RS256") == "RS256"
        })
        .ok_or_else(|| "OpenAI identity signing key was not found.".to_string())?;
    let decoding_key = DecodingKey::from_rsa_components(&key.n, &key.e)
        .map_err(|_| "OpenAI identity signing key was invalid.".to_string())?;
    let mut validation = Validation::new(Algorithm::RS256);
    validation.set_issuer(&["https://auth.openai.com"]);
    validation.set_audience(&[client_id]);
    let token = decode::<IdTokenClaims>(id_token, &decoding_key, &validation)
        .map_err(|_| "OpenAI identity token validation failed.".to_string())?;
    if token.claims.iss != "https://auth.openai.com" || token.claims.nonce.as_deref() != Some(nonce)
    {
        return Err("OpenAI identity token did not match this sign-in attempt.".to_string());
    }
    Ok(token.claims)
}

fn parse_scopes(scope: Option<&str>) -> Vec<String> {
    scope
        .unwrap_or_default()
        .split_whitespace()
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .collect()
}

fn validate_token_grant(tokens: &TokenResponse) -> Result<Vec<String>, String> {
    if tokens.access_token.trim().is_empty()
        || !tokens
            .token_type
            .as_deref()
            .is_some_and(|value| value.eq_ignore_ascii_case("Bearer"))
        || !tokens.expires_in.is_some_and(|value| value > 0)
    {
        return Err("OpenAI returned an invalid token response. Please sign in again.".into());
    }
    let scopes = parse_scopes(tokens.scope.as_deref());
    if !scopes.iter().any(|scope| scope == REQUIRED_SCOPE) {
        return Err("This ChatGPT account did not grant direct model usage.".into());
    }
    Ok(scopes)
}

fn validate_returning_identity(expected: Option<&str>, subject: &str) -> Result<(), String> {
    if subject.trim().is_empty() || expected.is_some_and(|value| value != subject) {
        return Err(
            "ChatGPT returned a different account. The saved account was not changed.".into(),
        );
    }
    Ok(())
}

fn authorization_code_form(
    client_id: &str,
    code: &str,
    verifier: &str,
    redirect_uri: &str,
) -> String {
    let mut form = url::form_urlencoded::Serializer::new(String::new());
    form.append_pair("grant_type", "authorization_code")
        .append_pair("client_id", client_id)
        .append_pair("code", code)
        .append_pair("code_verifier", verifier)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("resource", RESOURCE);
    form.finish()
}

fn refresh_token_form(client_id: &str, refresh_token: &str) -> String {
    let mut form = url::form_urlencoded::Serializer::new(String::new());
    form.append_pair("grant_type", "refresh_token")
        .append_pair("client_id", client_id)
        .append_pair("refresh_token", refresh_token)
        .append_pair("resource", RESOURCE);
    form.finish()
}

fn profile(record: &OAuthRecord) -> OpenAIOAuthProfile {
    OpenAIOAuthProfile {
        email: record.email.clone(),
        subject: record.subject.clone(),
        client_id: record.client_id.clone(),
        scopes: record.scopes.clone(),
        expires_at: record.expires_at,
    }
}

async fn token_exchange(
    client_id: &str,
    code: &str,
    verifier: &str,
    redirect_uri: &str,
) -> Result<TokenResponse, String> {
    let client = client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|error| format!("Could not prepare OpenAI sign-in: {error}"))?;
    let body = authorization_code_form(client_id, code, verifier, redirect_uri);
    let response = client
        .post(TOKEN_ENDPOINT)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|error| format!("OpenAI sign-in token exchange failed: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(if body.contains("invalid_grant") {
            "OpenAI sign-in code expired. Please try again.".to_string()
        } else {
            format!("OpenAI sign-in token exchange failed ({status}).")
        });
    }
    response
        .json::<TokenResponse>()
        .await
        .map_err(|error| format!("OpenAI returned an invalid sign-in response: {error}"))
}

#[tauri::command]
pub async fn openai_oauth_start(
    app: AppHandle,
    attempts: tauri::State<'_, OpenAIOAuthAttempts>,
    attempt_id: String,
    existing_record: Option<String>,
    client_id: Option<String>,
    new_account: Option<bool>,
) -> Result<OpenAIOAuthStartResult, String> {
    run_attempt(
        &attempts,
        &attempt_id,
        authorize(
            app,
            existing_record,
            client_id,
            new_account.unwrap_or(false),
        ),
    )
    .await
}

async fn authorize(
    app: AppHandle,
    existing_record: Option<String>,
    requested_client_id: Option<String>,
    new_account: bool,
) -> Result<OpenAIOAuthStartResult, String> {
    let existing = existing_record
        .as_deref()
        .map(serde_json::from_str::<OAuthRecord>)
        .transpose()
        .map_err(|_| {
            "Stored ChatGPT sign-in data is invalid. Please sign out and try again.".to_string()
        })?;
    let saved_host = read_value(&app, HOST_ID_KEY)?;
    let host_id = choose_host_id(saved_host.as_deref(), existing.as_ref());
    // Persist before opening the browser, even if registration or exchange fails.
    local_kv_set(app.clone(), HOST_ID_KEY.into(), host_id.clone())?;
    let accounts = load_accounts(&app)?;
    let mut registration = select_registration(
        &accounts,
        requested_client_id.as_deref(),
        new_account,
        existing.as_ref(),
    )?;
    let client_id = registration
        .as_ref()
        .map(|value| value.client_id.as_str())
        .unwrap_or("dynamic_agent_client")
        .to_string();
    let state = random_url_token(32);
    let nonce = random_url_token(32);
    let verifier = random_url_token(48);
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|error| format!("Could not start the local OpenAI sign-in callback: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Could not determine the OpenAI callback port: {error}"))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/auth/callback");
    let mut authorization =
        Url::parse(AUTHORIZATION_ENDPOINT).expect("valid OpenAI authorization endpoint");
    {
        let mut query = authorization.query_pairs_mut();
        query.append_pair("client_id", &client_id);
        if client_id == "dynamic_agent_client" {
            query.append_pair("agent_name_hint", "RoMix");
        }
        query.append_pair("ext_agent_host_id", &host_id);
        if let Some(record) = &existing {
            query.append_pair("id_token_hint", &record.id_token);
            if let Some(email) = &record.email {
                query.append_pair("login_hint", email);
            }
        }
        query.append_pair("response_type", "code");
        query.append_pair("redirect_uri", &redirect_uri);
        query.append_pair(
            "scope",
            "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        );
        query.append_pair("resource", RESOURCE);
        query.append_pair("state", &state);
        query.append_pair("nonce", &nonce);
        query.append_pair("code_challenge_method", "S256");
        query.append_pair("code_challenge", &pkce_challenge(&verifier));
    }
    app.opener()
        .open_url(authorization.as_str(), None::<String>)
        .map_err(|_| "Could not open the ChatGPT sign-in page. Please try again.".to_string())?;
    let (callback, mut callback_socket) = callback_query(listener, &state).await?;
    let result = async {
        if query_value(&callback, "state").as_deref() != Some(state.as_str()) {
            return Err("OpenAI sign-in state did not match this attempt.".to_string());
        }
        if let Some(error) = query_value(&callback, "error") {
            return Err(if error == "access_denied" {
                "OpenAI sign-in was cancelled.".to_string()
            } else {
                "OpenAI sign-in was not completed.".to_string()
            });
        }
        let code = query_value(&callback, "code")
            .ok_or_else(|| "OpenAI sign-in did not return an authorization code.".to_string())?;
        let issued_client_id = query_value(&callback, "client_id").unwrap_or(client_id.clone());
        if client_id != "dynamic_agent_client" && issued_client_id != client_id {
            return Err(
                "OpenAI returned a different client registration than the selected account."
                    .to_string(),
            );
        }
        if issued_client_id == "dynamic_agent_client" {
            return Err("OpenAI did not return the issued client registration.".to_string());
        }
        let mut selected = registration
            .take()
            .or_else(|| {
                accounts
                    .accounts
                    .iter()
                    .find(|item| item.client_id == issued_client_id)
                    .cloned()
            })
            .unwrap_or_default();
        selected.client_id = issued_client_id.clone();
        // The issued registration remains usable when a code expires or exchange fails.
        save_registration(&app, &selected)?;
        let tokens = token_exchange(&issued_client_id, &code, &verifier, &redirect_uri).await?;
        let id_token = tokens
            .id_token
            .as_deref()
            .ok_or_else(|| "OpenAI sign-in did not return an identity token.".to_string())?;
        let claims = validate_id_token(id_token, &issued_client_id, &nonce).await?;
        validate_returning_identity(selected.subject.as_deref(), &claims.sub)?;
        selected.subject = Some(claims.sub.clone());
        selected.email = claims.email.clone();
        save_registration(&app, &selected)?;
        let scopes = validate_token_grant(&tokens)?;
        let record = OAuthRecord {
            email: claims.email,
            subject: claims.sub,
            client_id: issued_client_id,
            ext_agent_host_id: host_id,
            id_token: id_token.to_string(),
            access_token: tokens.access_token,
            refresh_token: tokens.refresh_token,
            token_type: tokens.token_type.unwrap_or_else(|| "Bearer".to_string()),
            scopes,
            expires_at: now_seconds().saturating_add(tokens.expires_in.unwrap_or(3600)),
        };
        Ok(OpenAIOAuthStartResult {
            profile: profile(&record),
            record,
        })
    }
    .await;
    // A browser success page is shown only after token and account validation.
    send_callback(&mut callback_socket, result.is_ok()).await;
    result
}

#[tauri::command]
pub async fn openai_oauth_access_token(record: String) -> Result<OpenAIOAuthTokenResult, String> {
    let mut record: OAuthRecord = serde_json::from_str(&record)
        .map_err(|_| "Stored OpenAI sign-in data is invalid. Please sign in again.".to_string())?;
    if record.expires_at > now_seconds().saturating_add(60) {
        return Ok(OpenAIOAuthTokenResult {
            access_token: record.access_token.clone(),
            record,
        });
    }
    let refresh_token = record
        .refresh_token
        .clone()
        .ok_or_else(|| "OpenAI sign-in expired. Please sign in again.".to_string())?;
    let client = client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|error| format!("Could not prepare OpenAI token refresh: {error}"))?;
    let body = refresh_token_form(record.client_id.as_str(), refresh_token.as_str());
    let response = client
        .post(TOKEN_ENDPOINT)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|error| format!("OpenAI token refresh failed: {error}"))?;
    if !response.status().is_success() {
        return Err("OpenAI sign-in expired. Please sign in again.".to_string());
    }
    let tokens = response
        .json::<TokenResponse>()
        .await
        .map_err(|error| format!("OpenAI returned an invalid token refresh response: {error}"))?;
    record.scopes = validate_token_grant(&tokens)?;
    record.token_type = tokens.token_type.clone().expect("validated token type");
    record.access_token = tokens.access_token;
    if tokens.refresh_token.is_some() {
        record.refresh_token = tokens.refresh_token;
    }
    record.expires_at = now_seconds().saturating_add(tokens.expires_in.unwrap_or(3600));
    Ok(OpenAIOAuthTokenResult {
        access_token: record.access_token.clone(),
        record,
    })
}

#[derive(Serialize)]
pub struct OpenAIRevocationResult {
    pub revoked: bool,
}

fn revocation_endpoint(value: &str) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|_| "Invalid ChatGPT revocation endpoint".to_string())?;
    if url.scheme() != "https"
        || url.host_str() != Some("auth.openai.com")
        || url.port_or_known_default() != Some(443)
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Unexpected ChatGPT revocation endpoint".into());
    }
    Ok(url)
}

async fn send_revocation(
    client: &reqwest::Client,
    endpoint: Url,
    client_id: &str,
    refresh_token: &str,
) -> Result<bool, String> {
    let body = {
        let mut form = url::form_urlencoded::Serializer::new(String::new());
        form.append_pair("token", refresh_token)
            .append_pair("token_type_hint", "refresh_token")
            .append_pair("client_id", client_id);
        form.finish()
    };
    let response = client
        .post(endpoint)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|_| "ChatGPT revocation request failed".to_string())?;
    if response.status().is_server_error() {
        return Err("ChatGPT revocation is temporarily unavailable".into());
    }
    Ok(response.status() == reqwest::StatusCode::OK)
}

async fn revoke_session(record: &OAuthRecord) -> Result<bool, String> {
    let Some(refresh) = record
        .refresh_token
        .as_deref()
        .filter(|value| !value.is_empty())
    else {
        return Ok(false);
    };
    let client = client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(2))
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|_| "Could not prepare ChatGPT revocation".to_string())?;
    for attempt in 0..2 {
        let result = async {
            let metadata: serde_json::Value = client
                .get("https://auth.openai.com/.well-known/openid-configuration")
                .send()
                .await
                .map_err(|_| "Could not fetch ChatGPT metadata".to_string())?
                .error_for_status()
                .map_err(|_| "ChatGPT metadata unavailable".to_string())?
                .json()
                .await
                .map_err(|_| "Invalid ChatGPT metadata".to_string())?;
            let endpoint = metadata
                .get("revocation_endpoint")
                .and_then(serde_json::Value::as_str)
                .ok_or_else(|| "ChatGPT did not supply a revocation endpoint".to_string())?;
            send_revocation(
                &client,
                revocation_endpoint(endpoint)?,
                &record.client_id,
                refresh,
            )
            .await
        }
        .await;
        match result {
            Ok(revoked) => return Ok(revoked),
            Err(_) if attempt == 0 => tokio::time::sleep(Duration::from_millis(250)).await,
            Err(error) => return Err(error),
        }
    }
    Ok(false)
}

#[tauri::command]
pub async fn openai_oauth_revoke(
    app: AppHandle,
    record: String,
) -> Result<OpenAIRevocationResult, String> {
    let Ok(record) = serde_json::from_str::<OAuthRecord>(&record) else {
        // Corrupt credentials must still have an explicit local sign-out path.
        return Ok(OpenAIRevocationResult { revoked: false });
    };
    let registration = OAuthRegistration::from(&record);
    // Retain registration even when signing out an older record that predates metadata storage.
    save_registration(&app, &registration)?;
    if read_value(&app, HOST_ID_KEY)?.is_none() {
        local_kv_set(app, HOST_ID_KEY.into(), choose_host_id(None, Some(&record)))?;
    }
    // Bound the entire retry sequence so local sign-out always finishes promptly.
    let revoked = timeout(Duration::from_secs(10), revoke_session(&record))
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(false);
    Ok(OpenAIRevocationResult { revoked })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_registry_migrates_and_keeps_duplicate_emails_separate() {
        let legacy =
            r#"{"client_id":"client-a","subject":"account-a","email":"same@example.invalid"}"#;
        let mut registry = parse_accounts(None, Some(legacy)).unwrap();
        registry
            .upsert(OAuthRegistration {
                client_id: "client-b".into(),
                subject: Some("account-b".into()),
                email: Some("same@example.invalid".into()),
                has_session: Some(true),
                session_version: 0,
            })
            .unwrap();
        assert_eq!(registry.accounts.len(), 2);
        assert_eq!(registry.active_client_id.as_deref(), Some("client-a"));
        let encoded = serde_json::to_string(&registry).unwrap();
        assert!(!encoded.contains("token"));
        let restored = parse_accounts(Some(&encoded), None).unwrap();
        assert_eq!(restored.accounts[0].client_id, "client-a");
        assert_eq!(restored.accounts[1].client_id, "client-b");
    }

    #[test]
    fn new_registration_never_borrows_the_active_accounts_identity() {
        let legacy = r#"{"client_id":"client-a","subject":"account-a","email":null}"#;
        let registry = parse_accounts(None, Some(legacy)).unwrap();
        assert!(select_registration(&registry, Some("client-a"), true, None)
            .unwrap()
            .is_none());
        assert_eq!(
            select_registration(&registry, Some("client-a"), false, None)
                .unwrap()
                .unwrap()
                .subject
                .as_deref(),
            Some("account-a")
        );
        assert!(select_registration(&registry, Some("missing-client"), false, None).is_err());
    }

    #[test]
    fn browser_metadata_cannot_restore_a_signed_out_session() {
        let saved = r#"{"accounts":[{"client_id":"client-a","subject":"account-a","has_session":false,"session_version":2}],"active_client_id":"client-a"}"#;
        let mut accounts = parse_accounts(Some(saved), None).unwrap();
        accounts
            .upsert(OAuthRegistration {
                client_id: "client-a".into(),
                subject: Some("account-a".into()),
                has_session: Some(true),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(accounts.accounts[0].has_session, Some(false));
        assert_eq!(accounts.accounts[0].session_version, 2);
    }

    fn tokens(scope: Option<&str>) -> TokenResponse {
        TokenResponse {
            access_token: "synthetic-access".into(),
            token_type: Some("Bearer".into()),
            refresh_token: Some("synthetic-refresh".into()),
            id_token: Some("synthetic-identity".into()),
            expires_in: Some(3600),
            scope: scope.map(str::to_string),
        }
    }

    #[test]
    fn permission_comes_only_from_the_token_response() {
        assert!(validate_token_grant(&tokens(None)).is_err());
        assert!(validate_token_grant(&tokens(Some("openid email"))).is_err());
        assert!(validate_token_grant(&tokens(Some(REQUIRED_SCOPE))).is_ok());
    }

    #[test]
    fn invalid_token_responses_cannot_be_saved_as_authenticated() {
        let mut response = tokens(Some(REQUIRED_SCOPE));
        response.access_token.clear();
        assert!(validate_token_grant(&response).is_err());
        response.access_token = "synthetic-access".into();
        response.token_type = Some("NotBearer".into());
        assert!(validate_token_grant(&response).is_err());
    }

    #[test]
    fn returning_identity_cannot_replace_a_different_account() {
        assert!(validate_returning_identity(Some("account-a"), "account-b").is_err());
        assert!(validate_returning_identity(Some("account-a"), "account-a").is_ok());
        assert!(validate_returning_identity(None, "account-b").is_ok());
    }

    #[test]
    fn registration_metadata_survives_without_tokens() {
        let registration = OAuthRegistration {
            client_id: "issued-client".into(),
            subject: Some("verified-account".into()),
            email: None,
            has_session: None,
            session_version: 0,
        };
        let saved = serde_json::to_string(&registration).unwrap();
        let restored = parse_registration(Some(&saved)).unwrap().unwrap();
        assert_eq!(restored.client_id, "issued-client");
        assert_eq!(restored.subject.as_deref(), Some("verified-account"));
        assert!(!saved.contains("token"));
        assert!(parse_registration(Some(r#"{"client_id":"dynamic_agent_client"}"#)).is_err());
    }

    #[test]
    fn host_id_is_reused_across_sign_in_attempts() {
        let first = choose_host_id(None, None);
        assert!(first.starts_with("urn:uuid:"));
        assert_eq!(choose_host_id(Some(&first), None), first);
    }

    #[tokio::test]
    async fn callback_survives_unrelated_requests_and_fragmented_headers() {
        use tokio::net::TcpStream;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (callback, mut socket) = callback_query(listener, "expected-state").await.unwrap();
            send_callback(&mut socket, true).await;
            callback
        });
        for target in ["/favicon.ico", "/auth/callback?state=wrong&code=synthetic"] {
            let mut socket = TcpStream::connect(address).await.unwrap();
            socket
                .write_all(format!("GET {target} HTTP/1.1\r\nHost: localhost\r\n\r\n").as_bytes())
                .await
                .unwrap();
            let mut response = String::new();
            socket.read_to_string(&mut response).await.unwrap();
            assert!(response.starts_with("HTTP/1.1 400"));
            assert!(!response.contains("Sign-in completed"));
            assert!(!server.is_finished());
        }
        let mut socket = TcpStream::connect(address).await.unwrap();
        socket
            .write_all(b"GET /auth/callback?state=expected-")
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(10)).await;
        socket
            .write_all(b"state&code=synthetic HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .unwrap();
        let mut response = String::new();
        socket.read_to_string(&mut response).await.unwrap();
        assert!(response.starts_with("HTTP/1.1 200"));
        assert_eq!(
            query_value(&server.await.unwrap(), "code").as_deref(),
            Some("synthetic")
        );
    }

    #[tokio::test]
    async fn cancelled_attempt_drops_its_live_listener() {
        let manager = std::sync::Arc::new(OpenAIOAuthAttempts::default());
        let worker_manager = manager.clone();
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(async move {
            run_attempt(&worker_manager, "synthetic-attempt", async {
                let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
                sender.send(listener.local_addr().unwrap()).unwrap();
                let _listener = listener;
                std::future::pending::<Result<(), String>>().await
            })
            .await
        });
        let address = receiver.await.unwrap();
        assert!(run_attempt(&manager, "second-attempt", async { Ok(()) })
            .await
            .unwrap_err()
            .contains("Another ChatGPT sign-in"));
        manager.cancel("synthetic-attempt");
        assert!(task.await.unwrap().unwrap_err().contains("cancelled"));
        assert!(TcpListener::bind(address).await.is_ok());
        assert!(run_attempt(&manager, "third-attempt", async { Ok(()) })
            .await
            .is_ok());
    }

    #[test]
    fn revocation_metadata_cannot_redirect_tokens_to_another_host() {
        assert!(revocation_endpoint("https://auth.openai.com/oauth/revoke").is_ok());
        for value in [
            "http://auth.openai.com/revoke",
            "https://other.example/revoke",
            "https://auth.openai.com:8443/revoke",
            "https://user@auth.openai.com/revoke",
        ] {
            assert!(revocation_endpoint(value).is_err());
        }
    }

    #[tokio::test]
    async fn revocation_sends_the_refresh_token_as_form_data_and_accepts_empty_200() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut data = Vec::new();
            loop {
                let mut chunk = [0; 1024];
                let count = socket.read(&mut chunk).await.unwrap();
                assert!(count > 0);
                data.extend_from_slice(&chunk[..count]);
                if let Some(split) = data.windows(4).position(|value| value == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&data[..split]);
                    let length: usize = headers
                        .lines()
                        .find_map(|line| {
                            line.to_lowercase()
                                .strip_prefix("content-length: ")
                                .map(str::to_string)
                        })
                        .unwrap()
                        .parse()
                        .unwrap();
                    if data.len() >= split + 4 + length {
                        break;
                    }
                }
            }
            socket
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await
                .unwrap();
            String::from_utf8(data).unwrap()
        });
        let client = client_builder().build().unwrap();
        assert!(send_revocation(
            &client,
            Url::parse(&format!("http://{address}/revoke")).unwrap(),
            "synthetic-client",
            "refresh+with&characters"
        )
        .await
        .unwrap());
        let request = server.await.unwrap();
        assert!(request.starts_with("POST /revoke HTTP/1.1"));
        assert!(!request.lines().next().unwrap().contains("refresh"));
        let body = request.split("\r\n\r\n").nth(1).unwrap();
        let form: std::collections::HashMap<_, _> = url::form_urlencoded::parse(body.as_bytes())
            .into_owned()
            .collect();
        assert_eq!(form.get("token").unwrap(), "refresh+with&characters");
        assert_eq!(form.get("client_id").unwrap(), "synthetic-client");
        assert_eq!(form.get("token_type_hint").unwrap(), "refresh_token");
    }
}
