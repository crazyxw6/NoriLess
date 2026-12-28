use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::redirect::Policy;
use reqwest::{Client, Method, Proxy, Response};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tokio::sync::Mutex;
use tokio::task::AbortHandle;
use url::Url;

const MAX_BODY_BYTES: usize = 25 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;

#[derive(Default)]
struct StreamRegistry {
    handles: Arc<Mutex<HashMap<String, AbortHandle>>>,
}

#[derive(Debug, Clone, Deserialize)]
struct ProxyConfig {
    mode: Option<String>,
    url: Option<String>,
    bypass: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct SystemProxyStatus {
    ok: bool,
    platform: &'static str,
    #[serde(rename = "systemProxy")]
    system_proxy: Option<String>,
    source: &'static str,
}

#[derive(Debug, Clone, Serialize)]
struct ProxyTestResult {
    ok: bool,
    status: Option<u16>,
    #[serde(rename = "latencyMs")]
    latency_ms: Option<u64>,
    #[serde(rename = "effectiveProxy")]
    effective_proxy: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct ProxyRequestPayload {
    #[serde(rename = "requestId")]
    request_id: String,
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    proxy: Option<ProxyConfig>,
}

#[derive(Debug, Clone, Serialize)]
struct StreamStartEvent {
    #[serde(rename = "requestId")]
    request_id: String,
    status: u16,
    #[serde(rename = "contentType")]
    content_type: String,
}

#[derive(Debug, Clone, Serialize)]
struct StreamChunkEvent {
    #[serde(rename = "requestId")]
    request_id: String,
    chunk: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
struct StreamDoneEvent {
    #[serde(rename = "requestId")]
    request_id: String,
    error: Option<String>,
}

fn normalize_proxy_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("socks5://")
    {
        return Some(trimmed.to_string());
    }
    if lower.starts_with("socks5h://") {
        return Some(format!("socks5://{}", &trimmed[10..]));
    }
    Some(format!("http://{}", trimmed))
}

#[cfg(windows)]
fn parse_windows_proxy_server(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if !trimmed.contains('=') {
        return normalize_proxy_url(trimmed);
    }
    let mut map = HashMap::new();
    for part in trimmed.split(';') {
        if let Some((k, v)) = part.split_once('=') {
            let key = k.trim().to_lowercase();
            let val = v.trim();
            if !key.is_empty() && !val.is_empty() {
                map.insert(key, val.to_string());
            }
        }
    }
    if let Some(v) = map.get("https") {
        return normalize_proxy_url(v);
    }
    if let Some(v) = map.get("http") {
        return normalize_proxy_url(v);
    }
    if let Some(v) = map.get("socks") {
        return if v.contains("://") {
            Some(v.to_string())
        } else {
            Some(format!("socks5://{}", v))
        };
    }
    None
}

fn detect_system_proxy() -> (Option<String>, &'static str) {
    for var in [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ] {
        if let Ok(val) = std::env::var(var) {
            if let Some(norm) = normalize_proxy_url(&val) {
                return (Some(norm), "env");
            }
        }
    }

    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(key) =
            hkcu.open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings")
        {
            let enabled: u32 = key.get_value("ProxyEnable").unwrap_or(0);
            if enabled == 1 {
                if let Ok(server) = key.get_value::<String, _>("ProxyServer") {
                    if let Some(parsed) = parse_windows_proxy_server(&server) {
                        return (Some(parsed), "windows-registry");
                    }
                }
            }
        }
    }

    (None, "none")
}

fn should_bypass(target: &Url, bypass_raw: Option<&str>) -> bool {
    let host = target.host_str().unwrap_or("").to_lowercase();
    let clean_host = host.trim_matches(|c| c == '[' || c == ']');
    if clean_host == "localhost" || clean_host == "127.0.0.1" || clean_host == "::1" {
        return true;
    }
    let raw = bypass_raw.unwrap_or("localhost,127.0.0.1,::1");
    for rule in raw
        .split(|c: char| c == ',' || c == ';' || c.is_whitespace())
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
    {
        if rule == "*" {
            return true;
        }
        if rule == "<local>" && !clean_host.contains('.') {
            return true;
        }
        if let Some(suffix) = rule.strip_prefix("*.") {
            if clean_host.ends_with(&format!(".{}", suffix)) {
                return true;
            }
        } else if rule.starts_with('.') {
            if clean_host.ends_with(&rule) || clean_host == &rule[1..] {
                return true;
            }
        } else if let Some(prefix) = rule.strip_suffix('*') {
            if clean_host.starts_with(prefix) {
                return true;
            }
        } else if clean_host == rule {
            return true;
        }
    }
    false
}

fn is_metadata_or_loopback(url: &Url) -> bool {
    let h = url
        .host_str()
        .unwrap_or("")
        .to_lowercase()
        .trim_matches(|c| c == '[' || c == ']')
        .to_string();
    h == "localhost"
        || h == "127.0.0.1"
        || h == "::1"
        || h == "0.0.0.0"
        || h == "169.254.169.254"
        || h.starts_with("127.")
        || h.starts_with("169.254.")
}

fn build_client(target: &Url, proxy_cfg: Option<&ProxyConfig>) -> Result<(Client, Option<String>), String> {
    let mut builder = Client::builder()
        .redirect(Policy::none())
        .no_proxy()
        .connect_timeout(Duration::from_secs(20));

    let mode = proxy_cfg
        .and_then(|p| p.mode.as_deref())
        .unwrap_or("system");

    let mut effective_proxy: Option<String> = None;
    if mode != "none" && !should_bypass(target, proxy_cfg.and_then(|p| p.bypass.as_deref())) {
        let candidate = if mode == "custom" {
            proxy_cfg
                .and_then(|p| p.url.as_deref())
                .and_then(normalize_proxy_url)
        } else {
            detect_system_proxy().0
        };
        if let Some(proxy_url) = candidate {
            let p = Proxy::all(&proxy_url)
                .map_err(|e| format!("代理地址无效 ({}): {}", proxy_url, e))?;
            builder = builder.proxy(p);
            effective_proxy = Some(proxy_url);
        }
    }

    let client = builder
        .build()
        .map_err(|e| format!("创建网络客户端失败: {}", e))?;
    Ok((client, effective_proxy))
}

fn build_safe_headers(raw: Option<HashMap<String, String>>) -> HeaderMap {
    let mut map = HeaderMap::new();
    if let Some(headers) = raw {
        for (k, v) in headers {
            if k.contains('\r') || k.contains('\n') || v.contains('\r') || v.contains('\n') {
                continue;
            }
            let lower = k.to_lowercase();
            if matches!(
                lower.as_str(),
                "host"
                    | "content-length"
                    | "connection"
                    | "cookie"
                    | "origin"
                    | "referer"
                    | "sec-fetch-site"
                    | "sec-fetch-mode"
                    | "sec-fetch-dest"
            ) {
                continue;
            }
            if let (Ok(name), Ok(val)) = (
                HeaderName::from_bytes(k.as_bytes()),
                HeaderValue::from_str(&v),
            ) {
                map.insert(name, val);
            }
        }
    }
    map
}

fn parse_http_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw.trim()).map_err(|_| "无效的目标 URL".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("仅支持 http:// 或 https:// 地址".to_string());
    }
    Ok(parsed)
}

async fn send_with_safe_redirects(
    initial_url: Url,
    initial_method: Method,
    mut headers: HeaderMap,
    mut body: Option<String>,
    proxy_cfg: Option<&ProxyConfig>,
) -> Result<Response, String> {
    let initial_is_local = is_metadata_or_loopback(&initial_url);
    let mut current_url = initial_url;
    let mut method = initial_method;

    for hop in 0..=MAX_REDIRECTS {
        let (client, _) = build_client(&current_url, proxy_cfg)?;
        let mut req = client.request(method.clone(), current_url.clone()).headers(headers.clone());
        if method != Method::GET && method != Method::HEAD {
            if let Some(ref b) = body {
                req = req.body(b.clone());
            }
        }
        let res = req.send().await.map_err(|e| format!("网络请求失败: {}", e))?;
        let status = res.status();

        if status.is_redirection() {
            let loc = match res.headers().get("location").and_then(|v| v.to_str().ok()) {
                Some(l) if hop < MAX_REDIRECTS => l.to_string(),
                _ => return Ok(res),
            };
            let next_url = current_url
                .join(&loc)
                .map_err(|_| "上游返回了无效的重定向地址".to_string())?;
            if next_url.scheme() != "http" && next_url.scheme() != "https" {
                return Err("已拦截重定向至非 HTTP/HTTPS 协议".to_string());
            }
            if !initial_is_local && is_metadata_or_loopback(&next_url) {
                return Err("已拦截外部服务重定向至本机或元数据地址".to_string());
            }
            if next_url.origin() != current_url.origin() {
                headers.remove("authorization");
                headers.remove("x-api-key");
                headers.remove("x-goog-api-key");
            }
            if status.as_u16() == 303
                || ((status.as_u16() == 301 || status.as_u16() == 302) && method == Method::POST)
            {
                method = Method::GET;
                body = None;
            }
            current_url = next_url;
            continue;
        }
        return Ok(res);
    }

    Err("重定向次数过多".to_string())
}

#[tauri::command]
fn proxy_get_system_proxy() -> SystemProxyStatus {
    let (url, source) = detect_system_proxy();
    SystemProxyStatus {
        ok: true,
        platform: std::env::consts::OS,
        system_proxy: url,
        source,
    }
}

#[tauri::command]
async fn proxy_test(url: String, proxy: Option<ProxyConfig>) -> ProxyTestResult {
    let parsed = match parse_http_url(&url) {
        Ok(u) => u,
        Err(e) => {
            return ProxyTestResult {
                ok: false,
                status: None,
                latency_ms: None,
                effective_proxy: None,
                error: Some(e),
            };
        }
    };
    let effective_proxy = match build_client(&parsed, proxy.as_ref()) {
        Ok((_, eff)) => eff,
        Err(e) => {
            return ProxyTestResult {
                ok: false,
                status: None,
                latency_ms: None,
                effective_proxy: None,
                error: Some(e),
            };
        }
    };

    let start = Instant::now();
    let res = tokio::time::timeout(
        Duration::from_secs(10),
        send_with_safe_redirects(parsed, Method::HEAD, HeaderMap::new(), None, proxy.as_ref()),
    )
    .await;

    match res {
        Ok(Ok(resp)) => ProxyTestResult {
            ok: true,
            status: Some(resp.status().as_u16()),
            latency_ms: Some(start.elapsed().as_millis() as u64),
            effective_proxy,
            error: None,
        },
        Ok(Err(e)) => ProxyTestResult {
            ok: false,
            status: None,
            latency_ms: None,
            effective_proxy,
            error: Some(e),
        },
        Err(_) => ProxyTestResult {
            ok: false,
            status: None,
            latency_ms: None,
            effective_proxy,
            error: Some("测试连接超时（10 秒）".to_string()),
        },
    }
}

#[tauri::command]
async fn proxy_stream_start(
    app: AppHandle,
    state: State<'_, StreamRegistry>,
    payload: ProxyRequestPayload,
) -> Result<(), String> {
    let req_id = payload.request_id.clone();
    if let Some(ref b) = payload.body {
        if b.len() > MAX_BODY_BYTES {
            return Err("请求体超过本地安全限制 (25MB)".to_string());
        }
    }
    let parsed_url = parse_http_url(&payload.url)?;
    let method_str = payload.method.unwrap_or_else(|| "GET".to_string()).to_uppercase();
    let method = match method_str.as_str() {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "HEAD" => Method::HEAD,
        other => return Err(format!("不支持的请求方法: {}", other)),
    };
    let headers = build_safe_headers(payload.headers);
    let handles = state.handles.clone();
    let app_clone = app.clone();
    let id_for_task = req_id.clone();

    let join = tokio::spawn(async move {
        let send_res = send_with_safe_redirects(
            parsed_url,
            method,
            headers,
            payload.body,
            payload.proxy.as_ref(),
        )
        .await;

        match send_res {
            Ok(resp) => {
                let status = resp.status().as_u16();
                let content_type = resp
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("application/octet-stream")
                    .to_string();

                let _ = app_clone.emit(
                    "noriless-stream-start",
                    StreamStartEvent {
                        request_id: id_for_task.clone(),
                        status,
                        content_type,
                    },
                );

                let mut stream = resp.bytes_stream();
                let mut stream_err: Option<String> = None;
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(bytes) => {
                            if !bytes.is_empty() {
                                let _ = app_clone.emit(
                                    "noriless-stream-chunk",
                                    StreamChunkEvent {
                                        request_id: id_for_task.clone(),
                                        chunk: bytes.to_vec(),
                                    },
                                );
                            }
                        }
                        Err(e) => {
                            stream_err = Some(format!("流读取失败: {}", e));
                            break;
                        }
                    }
                }

                let _ = app_clone.emit(
                    "noriless-stream-done",
                    StreamDoneEvent {
                        request_id: id_for_task.clone(),
                        error: stream_err,
                    },
                );
            }
            Err(e) => {
                let _ = app_clone.emit(
                    "noriless-stream-done",
                    StreamDoneEvent {
                        request_id: id_for_task.clone(),
                        error: Some(e),
                    },
                );
            }
        }

        handles.lock().await.remove(&id_for_task);
    });

    state.handles.lock().await.insert(req_id, join.abort_handle());
    Ok(())
}

#[tauri::command]
async fn proxy_stream_abort(
    state: State<'_, StreamRegistry>,
    request_id: String,
) -> Result<(), String> {
    if let Some(handle) = state.handles.lock().await.remove(&request_id) {
        handle.abort();
    }
    Ok(())
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(StreamRegistry::default())
        .setup(|app| {
            let show_item = MenuItem::with_id(app, "show", "显示 NoriLess", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出 NoriLess", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("NoriLess — Thin, calm, less is more")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_main_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            proxy_get_system_proxy,
            proxy_test,
            proxy_stream_start,
            proxy_stream_abort,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NoriLess desktop application");
}
