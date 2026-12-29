use tauri::{
    webview::WebviewBuilder,
    window::WindowBuilder,
    AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, WindowEvent,
};
use url::Url;

const EMBEDDED_LABEL: &str = "embedded_app";
const UI_LABEL: &str = "ui";
const MAIN_WINDOW_LABEL: &str = "main";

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

#[tauri::command]
async fn mount_embedded_site(
    app: AppHandle,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    allow_any_https: Option<bool>,
) -> Result<(), String> {
    let parsed = validate_allowed_url(&url, allow_any_https.unwrap_or(false))?;
    let window = app
        .get_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "Main window not found".to_string())?;

    let pos = LogicalPosition::new(x.max(0.0), y.max(0.0));
    let size = LogicalSize::new(width.max(200.0), height.max(300.0));

    if let Some(existing) = app.get_webview(EMBEDDED_LABEL) {
        let current_url = existing.url().ok().map(|u| u.to_string()).unwrap_or_default();
        if current_url != parsed.as_str() {
            let _ = existing.navigate(parsed);
        }
        let _ = existing.set_position(pos);
        let _ = existing.set_size(size);
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let builder = WebviewBuilder::new(EMBEDDED_LABEL, WebviewUrl::External(parsed))
        .focused(true);

    let wv = window
        .add_child(builder, pos, size)
        .map_err(|e| format!("Failed to mount embedded WebView: {e}"))?;

    let _ = wv.set_position(pos);
    let _ = wv.set_size(size);
    let _ = wv.show();
    let _ = wv.set_focus();

    Ok(())
}

#[tauri::command]
async fn resize_embedded_site(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if width < 40.0 || height < 40.0 {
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
async fn unmount_embedded_site(app: AppHandle) -> Result<(), String> {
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
    tauri::Builder::default()
        .setup(|app| {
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

            let ui_for_events = ui_webview.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Resized(new_size) = event {
                    if new_size.width > 0 && new_size.height > 0 {
                        let s = ui_for_events
                            .window()
                            .scale_factor()
                            .unwrap_or(1.0);
                        let l = new_size.to_logical::<f64>(s);
                        let _ = ui_for_events.set_size(LogicalSize::new(l.width, l.height));
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mount_embedded_site,
            resize_embedded_site,
            unmount_embedded_site,
            get_embedded_site_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running Sanctuary Desktop");
}
