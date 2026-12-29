use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::redirect::Policy;
use reqwest::{Client, Method, Proxy, Response};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tokio::sync::Mutex;
use tokio::task::AbortHandle;
use url::Url;

const MAX_BODY_BYTES: usize = 25 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;
const MAX_UPDATE_BYTES: u64 = 120 * 1024 * 1024;
const MAX_EXTRACTED_EXE_BYTES: u64 = 100 * 1024 * 1024;
const MAX_CHECKSUMS_BYTES: usize = 64 * 1024;

#[cfg(windows)]
mod win_dwm {
    use std::ffi::c_void;
    use tauri::WebviewWindow;
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    #[repr(C)]
    struct Margins {
        cx_left_width: i32,
        cx_right_width: i32,
        cy_top_height: i32,
        cy_bottom_height: i32,
    }

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: isize,
            dw_attribute: u32,
            pv_attribute: *const c_void,
            cb_attribute: u32,
        ) -> i32;
        fn DwmExtendFrameIntoClientArea(hwnd: isize, p_mar_inset: *const Margins) -> i32;
    }

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    pub fn open_url_in_browser(url: &str) -> Result<(), String> {
        use std::os::windows::ffi::OsStrExt;
        let op: Vec<u16> = std::ffi::OsStr::new("open").encode_wide().chain(std::iter::once(0)).collect();
        let target: Vec<u16> = std::ffi::OsStr::new(url).encode_wide().chain(std::iter::once(0)).collect();
        let res = unsafe {
            ShellExecuteW(0, op.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), 1)
        };
        if res <= 32 {
            return Err(format!("无法调用系统浏览器打开链接（错误码 {}）", res));
        }
        Ok(())
    }

    const DWMWA_NCRENDERING_POLICY: u32 = 2;
    const DWMNCRP_ENABLED: i32 = 2;
    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;

    fn windows_build_number() -> u32 {
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        hklm.open_subkey("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion")
            .ok()
            .and_then(|key| key.get_value::<String, _>("CurrentBuildNumber").ok())
            .and_then(|s| s.trim().parse::<u32>().ok())
            .unwrap_or(0)
    }

    pub fn set_immersive_dark_mode(win: &WebviewWindow, dark: bool) {
        if let Ok(hwnd) = win.hwnd() {
            let h = hwnd.0 as isize;
            let val: i32 = if dark { 1 } else { 0 };
            unsafe {
                let _ = DwmSetWindowAttribute(
                    h,
                    DWMWA_USE_IMMERSIVE_DARK_MODE,
                    (&val as *const i32).cast::<c_void>(),
                    std::mem::size_of::<i32>() as u32,
                );
            }
        }
    }

    pub fn apply_frameless_style(win: &WebviewWindow) {
        let is_win11_or_newer = windows_build_number() >= 22000;

        if !is_win11_or_newer {
            // Windows 10 (build < 22000): tao's `decorations: false, shadow: true` retains
            // WS_CAPTION | WS_THICKFRAME and shrinks the client area via WM_NCCALCSIZE, causing
            // DWM to paint a bright 1px white/gray active border on focus.
            // Strip tao's shadow frame first, then re-attach soft native shadow via DWM.
            let _ = win.set_shadow(false);
        }

        if let Ok(hwnd) = win.hwnd() {
            let h = hwnd.0 as isize;
            unsafe {
                let dark: i32 = 1;
                let _ = DwmSetWindowAttribute(
                    h,
                    DWMWA_USE_IMMERSIVE_DARK_MODE,
                    (&dark as *const i32).cast::<c_void>(),
                    std::mem::size_of::<i32>() as u32,
                );

                if is_win11_or_newer {
                    let color_none: u32 = DWMWA_COLOR_NONE;
                    let _ = DwmSetWindowAttribute(
                        h,
                        DWMWA_BORDER_COLOR,
                        (&color_none as *const u32).cast::<c_void>(),
                        std::mem::size_of::<u32>() as u32,
                    );
                } else {
                    let policy: i32 = DWMNCRP_ENABLED;
                    let _ = DwmSetWindowAttribute(
                        h,
                        DWMWA_NCRENDERING_POLICY,
                        (&policy as *const i32).cast::<c_void>(),
                        std::mem::size_of::<i32>() as u32,
                    );
                    let margins = Margins {
                        cx_left_width: 1,
                        cx_right_width: 1,
                        cy_top_height: 0,
                        cy_bottom_height: 1,
                    };
                    let _ = DwmExtendFrameIntoClientArea(h, &margins);
                }
            }
        }
    }
}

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

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("无效的链接地址".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "无效的链接地址".to_string())?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err("出于安全考虑，仅支持打开 http:// 或 https:// 链接".to_string());
    }
    #[cfg(windows)]
    {
        return win_dwm::open_url_in_browser(parsed.as_str());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(parsed.as_str())
            .spawn()
            .map_err(|e| format!("无法打开链接: {}", e))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(parsed.as_str())
            .spawn()
            .map_err(|e| format!("无法打开链接: {}", e))?;
        return Ok(());
    }
}

#[tauri::command]
fn set_window_theme(app: AppHandle, dark: bool) {
    #[cfg(windows)]
    if let Some(win) = app.get_webview_window("main") {
        win_dwm::set_immersive_dark_mode(&win, dark);
    }
    #[cfg(not(windows))]
    let _ = (app, dark);
}

fn hide_tray_menu(app: &AppHandle) {
    if let Some(menu_win) = app.get_webview_window("tray-menu") {
        let _ = menu_win.hide();
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn position_and_show_tray_menu(app: &AppHandle, pos: PhysicalPosition<f64>) {
    if let Some(menu_win) = app.get_webview_window("tray-menu") {
        let size = menu_win
            .outer_size()
            .unwrap_or(PhysicalSize::new(216, 224));
        let px = pos.x.round() as i32;
        let py = pos.y.round() as i32;
        let mut x = px - size.width as i32 + 24;
        let mut y = py - size.height as i32 - 8;

        let monitor = app
            .available_monitors()
            .ok()
            .and_then(|list| {
                list.into_iter().find(|m| {
                    let mp = m.position();
                    let ms = m.size();
                    px >= mp.x
                        && px < mp.x + ms.width as i32
                        && py >= mp.y
                        && py < mp.y + ms.height as i32
                })
            })
            .or_else(|| menu_win.current_monitor().ok().flatten());

        if let Some(m) = monitor {
            let mp = m.position();
            let ms = m.size();
            let top_edge = py - mp.y < (ms.height as i32 / 3);
            if top_edge {
                y = py + 10;
            }
            let min_x = mp.x + 6;
            let max_x = mp.x + ms.width as i32 - size.width as i32 - 6;
            let min_y = mp.y + 6;
            let max_y = mp.y + ms.height as i32 - size.height as i32 - 6;
            if max_x >= min_x {
                x = x.clamp(min_x, max_x);
            }
            if max_y >= min_y {
                y = y.clamp(min_y, max_y);
            }
        }

        let _ = menu_win.set_position(PhysicalPosition::new(x, y));
        let _ = menu_win.show();
        let _ = menu_win.set_focus();
    }
}

#[tauri::command]
fn tray_hide_menu(app: AppHandle) {
    hide_tray_menu(&app);
}

#[tauri::command]
fn tray_show_main(app: AppHandle) {
    hide_tray_menu(&app);
    show_main_window(&app);
}

#[tauri::command]
fn tray_new_chat(app: AppHandle) {
    hide_tray_menu(&app);
    show_main_window(&app);
    let _ = app.emit("noriless-tray-action", "new-chat");
}

#[tauri::command]
fn tray_open_settings(app: AppHandle) {
    hide_tray_menu(&app);
    show_main_window(&app);
    let _ = app.emit("noriless-tray-action", "open-settings");
}

#[tauri::command]
fn tray_quit(app: AppHandle) {
    app.exit(0);
}

#[derive(Debug, Clone, Serialize)]
struct InstallInfo {
    #[serde(rename = "isTauri")]
    is_tauri: bool,
    mode: &'static str,
    #[serde(rename = "exePath")]
    exe_path: String,
}

#[derive(Debug, Clone, Serialize)]
struct UpdateProgressEvent {
    phase: &'static str,
    downloaded: u64,
    total: u64,
    message: String,
}

fn emit_update_progress(app: &AppHandle, phase: &'static str, downloaded: u64, total: u64, message: impl Into<String>) {
    let _ = app.emit(
        "noriless-update-progress",
        UpdateProgressEvent {
            phase,
            downloaded,
            total,
            message: message.into(),
        },
    );
}

fn detect_install_mode() -> (&'static str, String) {
    match std::env::current_exe() {
        Ok(exe) => {
            let path_str = exe.to_string_lossy().to_string();
            let is_nsis = exe
                .parent()
                .map(|dir| dir.join("uninstall.exe").exists())
                .unwrap_or(false);
            if is_nsis {
                ("nsis", path_str)
            } else {
                ("portable", path_str)
            }
        }
        Err(_) => ("portable", String::new()),
    }
}

#[tauri::command]
fn update_get_install_info() -> InstallInfo {
    let (mode, exe_path) = detect_install_mode();
    InstallInfo {
        is_tauri: true,
        mode,
        exe_path,
    }
}

fn is_allowed_update_host(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let host = url.host_str().unwrap_or("").to_lowercase();
    host == "github.com"
        || host == "objects.githubusercontent.com"
        || host == "release-assets.githubusercontent.com"
        || host.ends_with(".githubusercontent.com")
}

fn parse_github_release_repo(raw: &str) -> Result<String, String> {
    let url = Url::parse(raw.trim()).map_err(|_| "无效的更新下载地址".to_string())?;
    if url.scheme() != "https" || url.host_str().unwrap_or("").to_lowercase() != "github.com" {
        return Err("仅允许从 github.com 的 HTTPS Release 下载更新".to_string());
    }
    let segs: Vec<&str> = url
        .path_segments()
        .map(|s| s.collect())
        .unwrap_or_default();
    if segs.len() < 6 || segs[2] != "releases" || segs[3] != "download" {
        return Err("下载地址不是有效的 GitHub Release 资产链接".to_string());
    }
    Ok(format!("{}/{}", segs[0].to_lowercase(), segs[1].to_lowercase()))
}

fn is_safe_asset_filename(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

async fn send_update_get(url: Url, proxy_cfg: Option<&ProxyConfig>) -> Result<Response, String> {
    if !is_allowed_update_host(&url) {
        return Err("已拦截非 GitHub 官方域名的更新请求".to_string());
    }
    let mut current_url = url;
    for hop in 0..=MAX_REDIRECTS {
        let (client, _) = build_client(&current_url, proxy_cfg)?;
        let res = client
            .get(current_url.clone())
            .header("User-Agent", "NoriLess-Updater")
            .send()
            .await
            .map_err(|e| format!("连接更新服务器失败: {}", e))?;
        let status = res.status();
        if status.is_redirection() {
            let loc = match res.headers().get("location").and_then(|v| v.to_str().ok()) {
                Some(l) if hop < MAX_REDIRECTS => l.to_string(),
                _ => return Ok(res),
            };
            let next_url = current_url
                .join(&loc)
                .map_err(|_| "更新服务器返回了无效的重定向地址".to_string())?;
            if !is_allowed_update_host(&next_url) {
                return Err("已拦截更新重定向至非 GitHub 官方域名".to_string());
            }
            current_url = next_url;
            continue;
        }
        return Ok(res);
    }
    Err("更新下载重定向次数过多".to_string())
}

fn parse_expected_sha256(checksums_text: &str, asset_name: &str) -> Option<String> {
    for line in checksums_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let hash = match parts.next() {
            Some(h) if h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()) => h,
            _ => continue,
        };
        let file = match parts.next() {
            Some(f) => f.trim_start_matches('*'),
            None => continue,
        };
        if file.eq_ignore_ascii_case(asset_name) {
            return Some(hash.to_lowercase());
        }
    }
    None
}

fn constant_time_eq_hex(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.bytes().zip(b.bytes()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(windows)]
fn extract_exe_from_zip(zip_path: &std::path::Path, out_exe: &std::path::Path) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| format!("打开更新包失败: {}", e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("解析更新包失败: {}", e))?;

    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("读取更新包条目失败: {}", e))?;
        if !entry.is_file() {
            continue;
        }
        let base = entry
            .name()
            .rsplit(|c| c == '/' || c == '\\')
            .next()
            .unwrap_or("");
        if !base.eq_ignore_ascii_case("NoriLess.exe") {
            continue;
        }
        if entry.size() > MAX_EXTRACTED_EXE_BYTES {
            return Err("更新包内主程序体积异常，已中止解压".to_string());
        }

        let mut out_file =
            std::fs::File::create(out_exe).map_err(|e| format!("创建临时程序文件失败: {}", e))?;
        let mut limited = entry.take(MAX_EXTRACTED_EXE_BYTES + 1);
        let copied = std::io::copy(&mut limited, &mut out_file)
            .map_err(|e| format!("解压主程序失败: {}", e))?;
        if copied > MAX_EXTRACTED_EXE_BYTES {
            let _ = std::fs::remove_file(out_exe);
            return Err("更新包解压大小超出安全限制".to_string());
        }
        return Ok(());
    }

    Err("更新包中未找到 NoriLess.exe".to_string())
}

#[cfg(windows)]
fn write_utf8_bom_file(path: &std::path::Path, content: &str) -> Result<(), String> {
    let mut bytes = Vec::with_capacity(3 + content.len());
    bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    bytes.extend_from_slice(content.as_bytes());
    std::fs::write(path, bytes).map_err(|e| format!("写入更新脚本失败: {}", e))
}

#[tauri::command]
async fn update_download_and_install(
    app: AppHandle,
    asset_url: String,
    asset_name: String,
    checksums_url: String,
    mode: String,
    proxy: Option<ProxyConfig>,
) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (app, asset_url, asset_name, checksums_url, mode, proxy);
        return Err("自动覆盖更新目前仅支持 Windows 桌面版".to_string());
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        if !is_safe_asset_filename(&asset_name) {
            return Err("更新文件名不合法".to_string());
        }
        let asset_repo = parse_github_release_repo(&asset_url)?;
        let checksum_repo = parse_github_release_repo(&checksums_url)?;
        const OFFICIAL_GITHUB_REPO: &str = "crazyxw6/noriless";
        if asset_repo != OFFICIAL_GITHUB_REPO || checksum_repo != OFFICIAL_GITHUB_REPO {
            return Err("仅允许从 NoriLess 官方仓库下载更新".to_string());
        }
        if !checksums_url.to_lowercase().ends_with("/sha256sums.txt") {
            return Err("校验文件必须为 Release 中的 SHA256SUMS.txt".to_string());
        }

        let is_nsis = mode == "nsis";
        if is_nsis && !asset_name.to_lowercase().ends_with(".exe") {
            return Err("安装版更新必须为 .exe 安装包".to_string());
        }
        if !is_nsis && !asset_name.to_lowercase().ends_with(".zip") {
            return Err("便携版更新必须为 .zip 压缩包".to_string());
        }

        let parsed_checksum_url =
            Url::parse(checksums_url.trim()).map_err(|_| "校验文件链接无效".to_string())?;
        let parsed_asset_url =
            Url::parse(asset_url.trim()).map_err(|_| "更新包链接无效".to_string())?;

        // Step 1: Fetch SHA256SUMS.txt
        emit_update_progress(&app, "verifying", 0, 0, "正在获取版本校验信息...");
        let sum_resp = send_update_get(parsed_checksum_url, proxy.as_ref()).await?;
        if !sum_resp.status().is_success() {
            return Err(format!("获取 SHA256SUMS.txt 失败（HTTP {}）", sum_resp.status().as_u16()));
        }
        let sum_bytes = sum_resp
            .bytes()
            .await
            .map_err(|e| format!("读取校验文件失败: {}", e))?;
        if sum_bytes.len() > MAX_CHECKSUMS_BYTES {
            return Err("校验文件体积异常".to_string());
        }
        let sum_text = String::from_utf8_lossy(&sum_bytes);
        let expected_sha = parse_expected_sha256(&sum_text, &asset_name)
            .ok_or_else(|| format!("SHA256SUMS.txt 中未找到 {} 的校验值", asset_name))?;

        // Step 2: Prepare temp dir & download asset with live progress + streaming SHA-256
        let temp_dir = std::env::temp_dir().join("noriless-update");
        if temp_dir.exists() {
            let _ = std::fs::remove_dir_all(&temp_dir);
        }
        std::fs::create_dir_all(&temp_dir)
            .map_err(|e| format!("创建临时更新目录失败: {}", e))?;
        let download_path = temp_dir.join(&asset_name);

        emit_update_progress(&app, "downloading", 0, 0, "正在连接下载服务器...");
        let resp = send_update_get(parsed_asset_url, proxy.as_ref()).await?;
        if !resp.status().is_success() {
            let _ = std::fs::remove_dir_all(&temp_dir);
            return Err(format!("下载更新失败（HTTP {}）", resp.status().as_u16()));
        }

        let total = resp.content_length().unwrap_or(0);
        if total > MAX_UPDATE_BYTES {
            let _ = std::fs::remove_dir_all(&temp_dir);
            return Err("更新包超过安全大小限制 (120 MB)".to_string());
        }

        let mut out_file = std::fs::File::create(&download_path)
            .map_err(|e| format!("创建下载文件失败: {}", e))?;
        let mut hasher = Sha256::new();
        let mut downloaded: u64 = 0;
        let mut last_emit = Instant::now();
        let mut stream = resp.bytes_stream();

        while let Some(chunk_res) = stream.next().await {
            let chunk = match chunk_res {
                Ok(c) => c,
                Err(e) => {
                    drop(out_file);
                    let _ = std::fs::remove_dir_all(&temp_dir);
                    return Err(format!("下载中断: {}", e));
                }
            };
            downloaded = downloaded.saturating_add(chunk.len() as u64);
            if downloaded > MAX_UPDATE_BYTES {
                drop(out_file);
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Err("下载文件超过安全大小限制 (120 MB)".to_string());
            }
            if let Err(e) = std::io::Write::write_all(&mut out_file, &chunk) {
                drop(out_file);
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Err(format!("写入下载文件失败: {}", e));
            }
            hasher.update(&chunk);

            if last_emit.elapsed() >= Duration::from_millis(120) || (total > 0 && downloaded >= total) {
                emit_update_progress(&app, "downloading", downloaded, total, "正在下载更新包...");
                last_emit = Instant::now();
            }
        }
        drop(out_file);

        // Step 3: Mandatory SHA-256 verification
        emit_update_progress(&app, "verifying", downloaded, total.max(downloaded), "正在校验 SHA-256 完整性...");
        let digest = hasher.finalize();
        let actual_sha: String = digest.iter().map(|b| format!("{:02x}", b)).collect();
        if !constant_time_eq_hex(&actual_sha, &expected_sha) {
            let _ = std::fs::remove_dir_all(&temp_dir);
            return Err("SHA-256 校验未通过，已自动删除下载文件，请稍后重试。".to_string());
        }

        // Step 4: Apply update
        if is_nsis {
            emit_update_progress(&app, "installing", downloaded, total.max(downloaded), "校验通过，正在启动安装程序并自动重启...");
            std::process::Command::new(&download_path)
                .args(["/P", "/R", "/UPDATE"])
                .spawn()
                .map_err(|e| format!("启动安装程序失败: {}", e))?;
        } else {
            emit_update_progress(&app, "extracting", downloaded, total.max(downloaded), "校验通过，正在解压新版本...");
            let new_exe = temp_dir.join("NoriLess.new.exe");
            let dl_clone = download_path.clone();
            let ne_clone = new_exe.clone();
            tokio::task::spawn_blocking(move || extract_exe_from_zip(&dl_clone, &ne_clone))
                .await
                .map_err(|e| format!("解压任务异常: {}", e))??;

            let target_exe = std::env::current_exe()
                .map_err(|e| format!("无法获取当前程序路径: {}", e))?;
            let target_dir = target_exe
                .parent()
                .ok_or_else(|| "无法获取当前程序目录".to_string())?;

            // Ensure target directory is writable before exiting app
            let probe = target_dir.join(".noriless-write-test");
            match std::fs::File::create(&probe) {
                Ok(_) => {
                    let _ = std::fs::remove_file(&probe);
                }
                Err(_) => {
                    let _ = std::fs::remove_dir_all(&temp_dir);
                    return Err("当前目录没有写入权限，请将 NoriLess 移至桌面或非系统盘后重试自动更新。".to_string());
                }
            }

            let plan_path = temp_dir.join("plan.json");
            let plan_json = serde_json::json!({
                "pid": std::process::id(),
                "newExe": new_exe.to_string_lossy().to_string(),
                "targetExe": target_exe.to_string_lossy().to_string(),
                "tempDir": temp_dir.to_string_lossy().to_string(),
            });
            std::fs::write(&plan_path, plan_json.to_string())
                .map_err(|e| format!("写入更新计划失败: {}", e))?;

            let script_path = temp_dir.join("apply-update.ps1");
            let ps_script = r#"param([string]$PlanPath)
$ErrorActionPreference = 'Stop'
$plan = $null
try {
  $plan = Get-Content -LiteralPath $PlanPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $pidToWait = [int]$plan.pid
  for ($i = 0; $i -lt 60; $i++) {
    if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 250
  }
  Start-Sleep -Milliseconds 350
  $backup = "$($plan.targetExe).bak"
  if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $plan.targetExe) {
    Move-Item -LiteralPath $plan.targetExe -Destination $backup -Force
  }
  try {
    Move-Item -LiteralPath $plan.newExe -Destination $plan.targetExe -Force
    if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue }
  } catch {
    if ((Test-Path -LiteralPath $backup) -and (-not (Test-Path -LiteralPath $plan.targetExe))) {
      Move-Item -LiteralPath $backup -Destination $plan.targetExe -Force -ErrorAction SilentlyContinue
    }
    throw
  }
  Start-Process -FilePath $plan.targetExe
} finally {
  Start-Sleep -Milliseconds 500
  if ($plan -and $plan.tempDir -and (Test-Path -LiteralPath $plan.tempDir)) {
    Remove-Item -LiteralPath $plan.tempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
"#;
            write_utf8_bom_file(&script_path, ps_script)?;

            emit_update_progress(&app, "installing", downloaded, total.max(downloaded), "正在自动替换并重启 NoriLess...");
            std::process::Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-WindowStyle",
                    "Hidden",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                ])
                .arg(&script_path)
                .arg(&plan_path)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("启动更新助手失败: {}", e))?;
        }

        let app_exit = app.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(400)).await;
            app_exit.exit(0);
        });

        Ok(())
    }
}

#[allow(dead_code)]
fn _keep_webview_window_import(_w: &WebviewWindow) {}

const MAX_PREVIEW_BYTES: usize = 2 * 1024 * 1024;
const MAX_PREVIEW_ENTRIES: usize = 24;
const STRICT_PREVIEW_CSP_HEADER: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none';";
const HTTPS_PREVIEW_CSP_HEADER: &str = "default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src https:; form-action 'none';";

struct PreviewEntry {
    html: String,
    csp: &'static str,
}

#[derive(Default)]
struct PreviewRegistry {
    map: std::sync::Mutex<HashMap<String, PreviewEntry>>,
    order: std::sync::Mutex<std::collections::VecDeque<String>>,
    seq: std::sync::atomic::AtomicU64,
}

#[tauri::command]
fn preview_store_html(
    state: State<'_, PreviewRegistry>,
    html: String,
    allow_network: bool,
) -> Result<String, String> {
    if html.len() > MAX_PREVIEW_BYTES {
        return Err("预览内容超过 2MB 安全限制".to_string());
    }
    let seq = state.seq.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let id = format!("p-{}-{}.html", nanos, seq);
    let csp = if allow_network {
        HTTPS_PREVIEW_CSP_HEADER
    } else {
        STRICT_PREVIEW_CSP_HEADER
    };

    if let (Ok(mut map), Ok(mut order)) = (state.map.lock(), state.order.lock()) {
        map.insert(id.clone(), PreviewEntry { html, csp });
        order.push_back(id.clone());
        while order.len() > MAX_PREVIEW_ENTRIES {
            if let Some(old_id) = order.pop_front() {
                map.remove(&old_id);
            }
        }
    }

    #[cfg(windows)]
    {
        Ok(format!("http://noriless-preview.localhost/{}", id))
    }
    #[cfg(not(windows))]
    {
        Ok(format!("noriless-preview://localhost/{}", id))
    }
}

#[tauri::command]
fn open_data_dir(app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("无法获取数据目录: {}", e))?;
    if !dir.exists() {
        std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建数据目录: {}", e))?;
    }
    let dir_str = dir.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("无法打开文件夹: {}", e))?;
        return Ok(dir_str);
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("无法打开文件夹: {}", e))?;
        return Ok(dir_str);
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("无法打开文件夹: {}", e))?;
        Ok(dir_str)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(PreviewRegistry::default())
        .register_uri_scheme_protocol("noriless-preview", |ctx, request| {
            let raw_path = request.uri().path().trim_start_matches('/');
            let id = raw_path.split('?').next().unwrap_or("");
            let registry = ctx.app_handle().state::<PreviewRegistry>();
            let found = registry
                .map
                .lock()
                .ok()
                .and_then(|map| map.get(id).map(|e| (e.html.clone(), e.csp)));

            match found {
                Some((html, csp)) => tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type", "text/html; charset=utf-8")
                    .header("Content-Security-Policy", csp)
                    .header("X-Content-Type-Options", "nosniff")
                    .header("Cache-Control", "no-store")
                    .body(html.into_bytes())
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(500)
                            .body(b"Preview error".to_vec())
                            .unwrap()
                    }),
                None => tauri::http::Response::builder()
                    .status(404)
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .body(b"Preview expired".to_vec())
                    .unwrap(),
            }
        })
        .manage(StreamRegistry::default())
        .setup(|app| {
            // Apply Windows frameless DWM fix BEFORE showing main window (eliminates startup
            // frame flash and the Windows 10 1px bright white border on focus).
            if let Some(main_win) = app.get_webview_window("main") {
                #[cfg(windows)]
                win_dwm::apply_frameless_style(&main_win);
                let _ = main_win.show();
            }

            // Build NoriLess-styled frameless transparent tray popup window.
            let _ = WebviewWindowBuilder::new(
                app,
                "tray-menu",
                WebviewUrl::App("index.html".into()),
            )
            .title("NoriLess Menu")
            .initialization_script("window.__NORILESS_WINDOW__ = 'tray-menu';")
            .inner_size(216.0, 224.0)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .visible(false)
            .build();

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("NoriLess — Thin, calm, less is more")
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } => {
                        hide_tray_menu(tray.app_handle());
                        show_main_window(tray.app_handle());
                    }
                    TrayIconEvent::Click {
                        button: MouseButton::Right,
                        button_state: MouseButtonState::Up,
                        position,
                        ..
                    } => {
                        position_and_show_tray_menu(tray.app_handle(), position);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| match (window.label(), event) {
            ("tray-menu", WindowEvent::Focused(false)) => {
                let _ = window.hide();
            }
            (_, WindowEvent::CloseRequested { api, .. }) => {
                api.prevent_close();
                let _ = window.hide();
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            proxy_get_system_proxy,
            proxy_test,
            proxy_stream_start,
            proxy_stream_abort,
            open_external_url,
            open_data_dir,
            preview_store_html,
            set_window_theme,
            tray_hide_menu,
            tray_show_main,
            tray_new_chat,
            tray_open_settings,
            tray_quit,
            update_get_install_info,
            update_download_and_install,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NoriLess desktop application");
}
