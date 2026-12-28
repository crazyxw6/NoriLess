use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::redirect::Policy;
use reqwest::{Client, Method, Proxy, Response};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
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

#[allow(dead_code)]
fn _keep_webview_window_import(_w: &WebviewWindow) {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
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
            set_window_theme,
            tray_hide_menu,
            tray_show_main,
            tray_new_chat,
            tray_open_settings,
            tray_quit,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NoriLess desktop application");
}
