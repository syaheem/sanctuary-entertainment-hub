use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use serde::{Deserialize, Serialize};
use tauri::{
    webview::WebviewBuilder,
    window::WindowBuilder,
    AppHandle, LogicalPosition, LogicalSize, Manager, State, WebviewUrl, WindowEvent,
};
use url::Url;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const EMBEDDED_LABEL: &str = "embedded_app";
const UI_LABEL: &str = "ui";
const MAIN_WINDOW_LABEL: &str = "main";

#[derive(Default)]
struct EmbedLayoutInner {
    is_fullscreen: bool,
    saved_rect: (f64, f64, f64, f64),
}

#[derive(Clone, Default)]
struct EmbedLayoutState(Arc<Mutex<EmbedLayoutInner>>);

const SYSTEM_PROTECTED_EXES: &[&str] = &[
    "explorer.exe",
    "dwm.exe",
    "csrss.exe",
    "winlogon.exe",
    "wininit.exe",
    "lsass.exe",
    "services.exe",
    "svchost.exe",
    "smss.exe",
    "system",
    "registry",
    "taskmgr.exe",
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "conhost.exe",
    "windowsterminal.exe",
    "sanctuary-desktop.exe",
    "node.exe",
    "code.exe",
    "antigravity.exe",
    "msedgewebview2.exe",
    "systemsettings.exe",
    "applicationframehost.exe",
    "control.exe",
    "mmc.exe",
    "regedit.exe",
    "searchhost.exe",
    "startmenuexperiencehost.exe",
    "shellexperiencehost.exe",
];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PcGuardStatus {
    enabled: bool,
    blocked_processes: Vec<String>,
    last_blocked: Option<String>,
    last_blocked_at: Option<u64>,
    total_blocks: u32,
}

struct PcGuardInner {
    enabled: bool,
    blocked_processes: Vec<String>,
    last_blocked: Option<String>,
    last_blocked_at: Option<u64>,
    total_blocks: u32,
}

impl Default for PcGuardInner {
    fn default() -> Self {
        Self {
            enabled: false, // Safe default: never intercepts anything until user turns it ON
            blocked_processes: Vec::new(),
            last_blocked: None,
            last_blocked_at: None,
            total_blocks: 0,
        }
    }
}

impl PcGuardInner {
    fn to_status(&self) -> PcGuardStatus {
        PcGuardStatus {
            enabled: self.enabled,
            blocked_processes: self.blocked_processes.clone(),
            last_blocked: self.last_blocked.clone(),
            last_blocked_at: self.last_blocked_at,
            total_blocks: self.total_blocks,
        }
    }
}

#[derive(Clone, Default)]
struct PcGuardState(Arc<Mutex<PcGuardInner>>);

fn sanitize_exe_list(raw: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    for item in raw {
        let trimmed = item.trim().to_lowercase();
        // Strip any directory paths just in case
        let base = trimmed
            .rsplit(|c| c == '\\' || c == '/')
            .next()
            .unwrap_or(&trimmed)
            .trim();
        if base.is_empty() {
            continue;
        }
        let exe = if base.ends_with(".exe") {
            base.to_string()
        } else {
            format!("{base}.exe")
        };
        if !exe
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
        {
            continue;
        }
        if SYSTEM_PROTECTED_EXES.contains(&exe.as_str()) {
            continue;
        }
        if !out.contains(&exe) {
            out.push(exe);
        }
    }
    out
}

#[cfg(windows)]
fn list_running_exes() -> Vec<String> {
    let mut cmd = Command::new("tasklist.exe");
    cmd.args(["/FO", "CSV", "/NH"]);
    cmd.creation_flags(CREATE_NO_WINDOW);
    let Ok(output) = cmd.output() else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let mut exes = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix('"') {
            if let Some(end_quote) = rest.find('"') {
                let name = rest[..end_quote].to_lowercase();
                if !name.is_empty() {
                    exes.push(name);
                }
            }
        }
    }
    exes
}

#[cfg(windows)]
fn kill_exe_by_image_name(exe: &str) {
    if SYSTEM_PROTECTED_EXES.contains(&exe) {
        return;
    }
    let mut cmd = Command::new("taskkill.exe");
    cmd.args(["/IM", exe, "/F"]);
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.output();
}

fn spawn_pc_guard_thread(app: AppHandle, guard: PcGuardState, stop_flag: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        while !stop_flag.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(2500));
            if stop_flag.load(Ordering::Relaxed) {
                break;
            }
            let (enabled, targets) = {
                let Ok(inner) = guard.0.lock() else {
                    continue;
                };
                if !inner.enabled || inner.blocked_processes.is_empty() {
                    continue;
                }
                (inner.enabled, inner.blocked_processes.clone())
            };
            if !enabled {
                continue;
            }

            #[cfg(windows)]
            {
                let running = list_running_exes();
                let mut blocked_any: Option<String> = None;
                for target in &targets {
                    if SYSTEM_PROTECTED_EXES.contains(&target.as_str()) {
                        continue;
                    }
                    if running.iter().any(|r| r == target) {
                        kill_exe_by_image_name(target);
                        blocked_any = Some(target.clone());
                    }
                }
                if let Some(exe_name) = blocked_any {
                    let now_ms = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0);
                    if let Ok(mut inner) = guard.0.lock() {
                        inner.last_blocked = Some(exe_name);
                        inner.last_blocked_at = Some(now_ms);
                        inner.total_blocks = inner.total_blocks.saturating_add(1);
                    }
                    if let Some(win) = app.get_window(MAIN_WINDOW_LABEL) {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                }
            }
        }
    });
}

#[tauri::command]
fn get_pc_guard_status(guard: State<'_, PcGuardState>) -> PcGuardStatus {
    guard
        .0
        .lock()
        .map(|g| g.to_status())
        .unwrap_or_else(|_| PcGuardInner::default().to_status())
}

#[tauri::command]
fn set_pc_guard_config(
    guard: State<'_, PcGuardState>,
    enabled: Option<bool>,
    blocked_processes: Option<Vec<String>>,
) -> PcGuardStatus {
    if let Ok(mut inner) = guard.0.lock() {
        if let Some(list) = blocked_processes {
            inner.blocked_processes = sanitize_exe_list(list);
        }
        if let Some(flag) = enabled {
            inner.enabled = flag;
        }
        inner.to_status()
    } else {
        PcGuardInner::default().to_status()
    }
}

#[tauri::command]
fn restore_pc_normal(guard: State<'_, PcGuardState>) -> PcGuardStatus {
    if let Ok(mut inner) = guard.0.lock() {
        inner.enabled = false;
        inner.to_status()
    } else {
        PcGuardInner::default().to_status()
    }
}

#[cfg(windows)]
fn attach_embedded_fullscreen_handler(wv: &tauri::Webview, app: AppHandle, layout: EmbedLayoutState) {
    let _ = wv.with_webview(move |platform_webview| {
        let controller = platform_webview.controller();
        let Ok(core) = (unsafe { controller.CoreWebView2() }) else {
            return;
        };
        let app_cb = app.clone();
        let layout_cb = layout.clone();
        let handler = webview2_com::ContainsFullScreenElementChangedEventHandler::create(Box::new(
            move |sender, _| {
                let mut is_fs = windows_core::BOOL(0);
                if let Some(wv2) = sender {
                    unsafe {
                        let _ = wv2.ContainsFullScreenElement(&mut is_fs);
                    }
                }
                let entering = is_fs.as_bool();
                let saved = {
                    if let Ok(mut guard) = layout_cb.0.lock() {
                        guard.is_fullscreen = entering;
                        guard.saved_rect
                    } else {
                        (0.0, 0.0, 960.0, 640.0)
                    }
                };
                if let Some(win) = app_cb.get_window(MAIN_WINDOW_LABEL) {
                    let _ = win.set_fullscreen(entering);
                    if let Some(emb) = app_cb.get_webview(EMBEDDED_LABEL) {
                        if entering {
                            let s = win.scale_factor().unwrap_or(1.0);
                            if let Ok(phys) = win.inner_size() {
                                let l = phys.to_logical::<f64>(s);
                                let _ = emb.set_position(LogicalPosition::new(0.0, 0.0));
                                let _ = emb.set_size(LogicalSize::new(l.width, l.height));
                            }
                        } else {
                            let (x, y, w, h) = saved;
                            let _ = emb.set_position(LogicalPosition::new(x.max(0.0), y.max(0.0)));
                            let _ = emb.set_size(LogicalSize::new(w.max(200.0), h.max(300.0)));
                        }
                    }
                }
                Ok(())
            },
        ));
        let mut token = 0i64;
        unsafe {
            let _ = core.add_ContainsFullScreenElementChanged(&handler, &mut token);
        }
    });
}

#[cfg(windows)]
fn attach_ui_fullscreen_handler(wv: &tauri::Webview, app: AppHandle) {
    let _ = wv.with_webview(move |platform_webview| {
        let controller = platform_webview.controller();
        let Ok(core) = (unsafe { controller.CoreWebView2() }) else {
            return;
        };
        let app_cb = app.clone();
        let handler = webview2_com::ContainsFullScreenElementChangedEventHandler::create(Box::new(
            move |sender, _| {
                let mut is_fs = windows_core::BOOL(0);
                if let Some(wv2) = sender {
                    unsafe {
                        let _ = wv2.ContainsFullScreenElement(&mut is_fs);
                    }
                }
                if let Some(win) = app_cb.get_window(MAIN_WINDOW_LABEL) {
                    let _ = win.set_fullscreen(is_fs.as_bool());
                }
                Ok(())
            },
        ));
        let mut token = 0i64;
        unsafe {
            let _ = core.add_ContainsFullScreenElementChanged(&handler, &mut token);
        }
    });
}

#[cfg(debug_assertions)]
fn is_dev_server_up() -> bool {
    let addrs = ["127.0.0.1:5173", "[::1]:5173"];
    for raw in addrs {
        if let Ok(addr) = raw.parse::<SocketAddr>() {
            if TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok() {
                return true;
            }
        }
    }
    false
}

#[cfg(debug_assertions)]
fn resolve_web_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        // target/debug/sanctuary-desktop.exe -> target/debug -> target -> src-tauri -> desktop -> apps -> web
        if let Some(apps_dir) = exe
            .parent()
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
        {
            let candidate = apps_dir.join("web");
            if candidate.join("package.json").exists() {
                return candidate;
            }
        }
    }
    PathBuf::from(r"d:\Entertainment Hub\apps\web")
}

#[cfg(debug_assertions)]
fn ensure_dev_server() -> Option<u32> {
    if is_dev_server_up() {
        return None;
    }

    let web_dir = resolve_web_dir();
    if !web_dir.join("package.json").exists() {
        return None;
    }

    let mut cmd = Command::new("cmd.exe");
    cmd.args(["/C", "npm", "run", "dev"]).current_dir(&web_dir);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let pid = cmd.spawn().ok().map(|c| c.id())?;

    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        if is_dev_server_up() {
            std::thread::sleep(Duration::from_millis(250));
            break;
        }
        std::thread::sleep(Duration::from_millis(150));
    }

    Some(pid)
}

#[cfg(not(debug_assertions))]
fn ensure_dev_server() -> Option<u32> {
    None
}

fn kill_process_tree(pid: u32) {
    let mut cmd = Command::new("taskkill.exe");
    cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.output();
}

fn is_private_host(host: &str) -> bool {
    host == "localhost"
        || host == "0.0.0.0"
        || host == "::1"
        || host == "[::1]"
        || host.starts_with("127.")
        || host.starts_with("10.")
        || host.starts_with("192.168.")
        || host.starts_with("169.254.")
        || (host.starts_with("172.")
            && host
                .split('.')
                .nth(1)
                .and_then(|s| s.parse::<u8>().ok())
                .map(|n| (16..=31).contains(&n))
                .unwrap_or(false))
}

fn validate_allowed_url(raw: &str, allow_any_https: bool) -> Result<Url, String> {
    let parsed = Url::parse(raw).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("Only https:// URLs can be embedded inside Sanctuary.".into());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "URL missing host".to_string())?
        .to_lowercase();
    if is_private_host(&host) {
        return Err(format!("Local/private host '{host}' cannot be embedded."));
    }
    if allow_any_https {
        return Ok(parsed);
    }
    let allowed = host == "tiktok.com"
        || host.ends_with(".tiktok.com")
        || host == "youtube.com"
        || host.ends_with(".youtube.com");
    if !allowed {
        return Err(format!("Domain '{host}' is not on the Sanctuary embed allowlist."));
    }
    Ok(parsed)
}

fn same_site_family(a: &str, b: &str) -> bool {
    let (Ok(ua), Ok(ub)) = (Url::parse(a), Url::parse(b)) else {
        return false;
    };
    let (Some(ha), Some(hb)) = (ua.host_str(), ub.host_str()) else {
        return false;
    };
    let ha = ha.to_lowercase();
    let hb = hb.to_lowercase();
    if ha == hb {
        return true;
    }
    let yt = |h: &str| h == "youtube.com" || h.ends_with(".youtube.com");
    let tt = |h: &str| h == "tiktok.com" || h.ends_with(".tiktok.com");
    (yt(&ha) && yt(&hb)) || (tt(&ha) && tt(&hb))
}

#[tauri::command]
async fn mount_embedded_site(
    app: AppHandle,
    layout: State<'_, EmbedLayoutState>,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    allow_any_https: Option<bool>,
    keep_current_url: Option<bool>,
) -> Result<(), String> {
    let parsed = validate_allowed_url(&url, allow_any_https.unwrap_or(false))?;
    let window = app
        .get_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "Main window not found".to_string())?;

    let pos = LogicalPosition::new(x.max(0.0), y.max(0.0));
    let size = LogicalSize::new(width.max(200.0), height.max(300.0));

    let is_fs = {
        if let Ok(mut guard) = layout.0.lock() {
            guard.saved_rect = (x.max(0.0), y.max(0.0), width.max(200.0), height.max(300.0));
            guard.is_fullscreen
        } else {
            false
        }
    };

    if let Some(existing) = app.get_webview(EMBEDDED_LABEL) {
        let current_url = existing.url().ok().map(|u| u.to_string()).unwrap_or_default();
        let should_keep = keep_current_url.unwrap_or(false)
            && same_site_family(&current_url, parsed.as_str());
        if !should_keep && current_url != parsed.as_str() {
            let _ = existing.navigate(parsed);
        }
        if !is_fs {
            let _ = existing.set_position(pos);
            let _ = existing.set_size(size);
        }
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let builder = WebviewBuilder::new(EMBEDDED_LABEL, WebviewUrl::External(parsed))
        .focused(true);

    let wv = window
        .add_child(builder, pos, size)
        .map_err(|e| format!("Failed to mount embedded WebView: {e}"))?;

    #[cfg(windows)]
    attach_embedded_fullscreen_handler(&wv, app.clone(), layout.inner().clone());

    let _ = wv.set_position(pos);
    let _ = wv.set_size(size);
    let _ = wv.show();
    let _ = wv.set_focus();

    Ok(())
}

#[tauri::command]
async fn resize_embedded_site(
    app: AppHandle,
    layout: State<'_, EmbedLayoutState>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if width < 40.0 || height < 40.0 {
        return Ok(());
    }
    let is_fs = {
        if let Ok(mut guard) = layout.0.lock() {
            guard.saved_rect = (x.max(0.0), y.max(0.0), width, height);
            guard.is_fullscreen
        } else {
            false
        }
    };
    if is_fs {
        return Ok(());
    }
    if let Some(wv) = app.get_webview(EMBEDDED_LABEL) {
        wv.set_position(LogicalPosition::new(x.max(0.0), y.max(0.0)))
            .map_err(|e| e.to_string())?;
        wv.set_size(LogicalSize::new(width, height))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn hide_embedded_site(
    app: AppHandle,
    layout: State<'_, EmbedLayoutState>,
) -> Result<(), String> {
    let was_fs = {
        if let Ok(mut guard) = layout.0.lock() {
            let prev = guard.is_fullscreen;
            guard.is_fullscreen = false;
            prev
        } else {
            false
        }
    };
    if was_fs {
        if let Some(win) = app.get_window(MAIN_WINDOW_LABEL) {
            let _ = win.set_fullscreen(false);
        }
    }
    if let Some(wv) = app.get_webview(EMBEDDED_LABEL) {
        wv.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn unmount_embedded_site(
    app: AppHandle,
    layout: State<'_, EmbedLayoutState>,
) -> Result<(), String> {
    let was_fs = {
        if let Ok(mut guard) = layout.0.lock() {
            let prev = guard.is_fullscreen;
            guard.is_fullscreen = false;
            prev
        } else {
            false
        }
    };
    if was_fs {
        if let Some(win) = app.get_window(MAIN_WINDOW_LABEL) {
            let _ = win.set_fullscreen(false);
        }
    }
    if let Some(wv) = app.get_webview(EMBEDDED_LABEL) {
        wv.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn get_embedded_site_url(app: AppHandle) -> Result<Option<String>, String> {
    let url = app
        .get_webview(EMBEDDED_LABEL)
        .and_then(|wv| wv.url().ok())
        .map(|u| u.to_string());
    Ok(url)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let layout_state = EmbedLayoutState::default();
    let layout_for_events = layout_state.clone();
    let guard_state = PcGuardState::default();
    let guard_for_thread = guard_state.clone();
    let guard_stop_flag = Arc::new(AtomicBool::new(false));
    let guard_stop_for_events = Arc::clone(&guard_stop_flag);
    tauri::Builder::default()
        .manage(layout_state)
        .manage(guard_state)
        .setup(move |app| {
            let owned_server_pid = Arc::new(Mutex::new(ensure_dev_server()));
            spawn_pc_guard_thread(
                app.handle().clone(),
                guard_for_thread.clone(),
                Arc::clone(&guard_stop_flag),
            );

            let window = WindowBuilder::new(app, MAIN_WINDOW_LABEL)
                .title("Sanctuary — Entertainment Hub")
                .inner_size(1360.0, 860.0)
                .min_inner_size(980.0, 680.0)
                .build()?;

            let scale = window.scale_factor().unwrap_or(1.0);
            let phys = window.inner_size().unwrap_or(tauri::PhysicalSize::new(1360, 860));
            let logical = phys.to_logical::<f64>(scale);

            let ui_webview = window.add_child(
                WebviewBuilder::new(UI_LABEL, WebviewUrl::App("index.html".into())).focused(true),
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(logical.width, logical.height),
            )?;

            #[cfg(windows)]
            attach_ui_fullscreen_handler(&ui_webview, app.handle().clone());

            let ui_for_events = ui_webview.clone();
            let app_for_events = app.handle().clone();
            let layout_evt = layout_for_events.clone();
            let server_pid_for_events = Arc::clone(&owned_server_pid);
            window.on_window_event(move |event| match event {
                WindowEvent::Resized(new_size) => {
                    if new_size.width > 0 && new_size.height > 0 {
                        let s = ui_for_events
                            .window()
                            .scale_factor()
                            .unwrap_or(1.0);
                        let l = new_size.to_logical::<f64>(s);
                        let _ = ui_for_events.set_size(LogicalSize::new(l.width, l.height));
                        let is_fs = layout_evt.0.lock().map(|g| g.is_fullscreen).unwrap_or(false);
                        if is_fs {
                            if let Some(emb) = app_for_events.get_webview(EMBEDDED_LABEL) {
                                let _ = emb.set_position(LogicalPosition::new(0.0, 0.0));
                                let _ = emb.set_size(LogicalSize::new(l.width, l.height));
                            }
                        }
                    }
                }
                WindowEvent::Destroyed => {
                    guard_stop_for_events.store(true, Ordering::Relaxed);
                    if let Ok(mut guard) = server_pid_for_events.lock() {
                        if let Some(pid) = guard.take() {
                            kill_process_tree(pid);
                        }
                    }
                }
                _ => {}
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mount_embedded_site,
            resize_embedded_site,
            hide_embedded_site,
            unmount_embedded_site,
            get_embedded_site_url,
            get_pc_guard_status,
            set_pc_guard_config,
            restore_pc_normal
        ])
        .run(tauri::generate_context!())
        .expect("error while running Sanctuary Desktop");
}
