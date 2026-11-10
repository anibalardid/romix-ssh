use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::Once;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;
use tokio::task::JoinHandle;

#[derive(Clone, Deserialize, Serialize)]
pub struct HttpRequestHeader {
    name: String,
    value: String,
}

#[derive(Serialize)]
pub struct HttpResponseHeader {
    name: String,
    value: String,
}

#[derive(Serialize)]
pub struct HttpResponse {
    status: u16,
    status_text: String,
    headers: Vec<HttpResponseHeader>,
    body: String,
}

#[derive(Clone, Serialize)]
pub struct HttpSseClosedPayload {
    error: Option<String>,
}

#[derive(Clone, serde::Serialize)]
pub struct HttpSseOpenPayload {
    pub status: u16,
    pub headers: Vec<HttpRequestHeader>,
}

pub struct HttpSseStreamManager {
    streams: Arc<Mutex<HashMap<String, JoinHandle<()>>>>,
}

impl HttpSseStreamManager {
    pub fn new() -> Self {
        Self {
            streams: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn stop(&self, stream_id: &str) {
        if let Some(handle) = self.streams.lock().await.remove(stream_id) {
            handle.abort();
        }
    }
}

/// reqwest client builder with a platform-appropriate TLS stack.
///
/// Reqwest uses `rustls-no-provider`, so install the ring provider before any client is
/// built. Android additionally receives a preconfigured rustls config with bundled roots
/// because its platform trust store can stall the TLS handshake.
pub(crate) fn client_builder() -> reqwest::ClientBuilder {
    static INSTALL_RUSTLS_PROVIDER: Once = Once::new();
    INSTALL_RUSTLS_PROVIDER.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
    let builder = reqwest::Client::builder().user_agent("RoMix");
    #[cfg(target_os = "android")]
    let builder = builder.use_preconfigured_tls(android_tls_config());
    builder
}

#[cfg(test)]
mod tests {
    use super::{client_builder, http_request, HttpRequestHeader};

    #[test]
    fn client_builder_installs_a_rustls_provider() {
        assert!(client_builder().build().is_ok());
    }

    /// Complements the frontend IPC adapter with the actual reqwest transport.
    #[tokio::test]
    #[ignore = "requires the local Postman AI simulation and ROMIX_AI_MOCK_URL"]
    async fn ai_simulation_uses_native_http_transport() {
        let base = std::env::var("ROMIX_AI_MOCK_URL").expect("ROMIX_AI_MOCK_URL");
        for (model, terminal_event, media_type) in [
            ("test-completed", "response.completed", "text/event-stream"),
            ("test-failed", "response.failed", "text/event-stream"),
            ("test-mislabelled", "response.completed", "text/plain"),
            ("test-json-completed", "\"completed\"", "application/json"),
        ] {
            let response = http_request(
                format!("{base}/v1/responses"),
                "POST".into(),
                vec![
                    HttpRequestHeader { name: "Authorization".into(), value: "Bearer test-token".into() },
                    HttpRequestHeader { name: "Content-Type".into(), value: "application/json".into() },
                    HttpRequestHeader { name: "Accept".into(), value: "text/event-stream".into() },
                ],
                Some(serde_json::json!({ "model": model, "input": [{ "role": "user", "content": "synthetic request" }], "store": false, "stream": true }).to_string()),
                Some(2_000),
            ).await.unwrap();
            assert_eq!(response.status, 200);
            assert!(response.headers.iter().any(
                |header| header.name == "content-type" && header.value.starts_with(media_type)
            ));
            assert!(response.body.contains(terminal_event));
        }
    }
}

#[cfg(target_os = "android")]
fn android_tls_config() -> rustls::ClientConfig {
    use std::sync::OnceLock;
    static CFG: OnceLock<rustls::ClientConfig> = OnceLock::new();
    CFG.get_or_init(|| {
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        rustls::ClientConfig::builder_with_provider(std::sync::Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .expect("ring provider supports the default TLS protocol versions")
        .with_root_certificates(roots)
        .with_no_client_auth()
    })
    .clone()
}

#[tauri::command]
pub async fn http_request(
    url: String,
    method: String,
    headers: Vec<HttpRequestHeader>,
    body: Option<String>,
    connect_timeout_ms: Option<u64>,
) -> Result<HttpResponse, String> {
    let url = reqwest::Url::parse(&url).map_err(|_| "invalid URL".to_string())?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("unsupported URL scheme".to_string());
    }

    let method = match method.to_uppercase().as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        "PATCH" => reqwest::Method::PATCH,
        "DELETE" => reqwest::Method::DELETE,
        _ => return Err("unsupported HTTP method".to_string()),
    };

    let mut builder = client_builder();
    if let Some(ms) = connect_timeout_ms {
        builder = builder.connect_timeout(std::time::Duration::from_millis(ms));
    }
    // Defensive overall cap: a stalled handshake or read must surface as an error,
    // never an indefinitely-pending IPC promise (which froze the cloud-login UI on Android).
    builder = builder.timeout(std::time::Duration::from_secs(30));
    let client = builder.build().map_err(|e| e.to_string())?;

    let mut request = client.request(method, url);
    for header in headers {
        request = request.header(header.name, header.value);
    }
    if let Some(body) = body {
        request = request.body(body);
    }

    let response = request.send().await.map_err(|e| e.to_string())?;
    let status = response.status();
    let status_text = status.canonical_reason().unwrap_or("").to_string();
    let headers = response
        .headers()
        .iter()
        .filter_map(|(name, value)| {
            value.to_str().ok().map(|value| HttpResponseHeader {
                name: name.to_string(),
                value: value.to_string(),
            })
        })
        .collect();
    let body = response.text().await.map_err(|e| e.to_string())?;

    Ok(HttpResponse {
        status: status.as_u16(),
        status_text,
        headers,
        body,
    })
}

#[tauri::command]
pub async fn http_sse_start(
    app: AppHandle,
    stream_manager: State<'_, HttpSseStreamManager>,
    stream_id: String,
    url: String,
    method: String,
    headers: Vec<HttpRequestHeader>,
    body: Option<String>,
) -> Result<(), String> {
    let url = reqwest::Url::parse(&url).map_err(|_| "invalid URL".to_string())?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("unsupported URL scheme".to_string());
    }

    let task_stream_id = stream_id.clone();
    let join_handle = tokio::spawn(async move {
        let data_event = format!("http:sse:data:{task_stream_id}");
        let closed_event = format!("http:sse:closed:{task_stream_id}");
        let close = |app: &AppHandle, error: Option<String>| {
            let _ = app.emit(&closed_event, HttpSseClosedPayload { error });
        };

        let client = match client_builder().build() {
            Ok(client) => client,
            Err(e) => {
                close(&app, Some(e.to_string()));
                return;
            }
        };

        let mut request = match method.to_ascii_uppercase().as_str() {
            "POST" => client.post(url),
            "PUT" => client.put(url),
            "DELETE" => client.delete(url),
            "PATCH" => client.patch(url),
            _ => client.get(url),
        };
        for header in headers {
            request = request.header(header.name, header.value);
        }
        if let Some(body) = body {
            request = request.body(body);
        }

        let mut response = match request.send().await {
            Ok(response) => response,
            Err(e) => {
                close(&app, Some(e.to_string()));
                return;
            }
        };

        let status = response.status();
        let open_headers: Vec<HttpRequestHeader> = response
            .headers()
            .iter()
            .filter_map(|(name, value)| {
                value.to_str().ok().map(|v| HttpRequestHeader {
                    name: name.as_str().to_string(),
                    value: v.to_string(),
                })
            })
            .collect();
        let _ = app.emit(
            &format!("http:sse:open:{task_stream_id}"),
            HttpSseOpenPayload {
                status: status.as_u16(),
                headers: open_headers,
            },
        );

        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            let snippet: String = body.chars().take(2048).collect();
            close(&app, Some(format!("HTTP {}: {}", status.as_u16(), snippet)));
            return;
        }

        loop {
            match response.chunk().await {
                Ok(Some(chunk)) => {
                    let text = String::from_utf8_lossy(&chunk).to_string();
                    let _ = app.emit(&data_event, text);
                }
                Ok(None) => {
                    close(&app, None);
                    return;
                }
                Err(e) => {
                    close(&app, Some(e.to_string()));
                    return;
                }
            }
        }
    });

    stream_manager
        .streams
        .lock()
        .await
        .insert(stream_id, join_handle);

    Ok(())
}

#[tauri::command]
pub async fn http_sse_stop(
    stream_manager: State<'_, HttpSseStreamManager>,
    stream_id: String,
) -> Result<(), String> {
    stream_manager.stop(&stream_id).await;
    Ok(())
}
