// Separate, opt-in local model pack. A stock WKWebView can composite the frames
// even when it has no WebGPU. No Node runtime, dev server or debugging port.
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Mutex, OnceLock},
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;
use tiny_http::{Header, Method, Request, Response, Server};

const PACK: &str = "kitten-v2";
const INDEX: &str = include_str!("kitten-pack.json");
const INDEX_LEGACY: &str = include_str!("kitten-pack-legacy.json");
const PLAYER: &str = include_str!("kitten-player.js");

/// Where the local Chrome used for the opt-in WebGPU pack renderer lives.
fn chrome_path() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let candidates = vec![PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")];
    #[cfg(target_os = "windows")]
    let candidates = {
        let mut list = Vec::new();
        for var in ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"] {
            if let Ok(base) = std::env::var(var) {
                list.push(PathBuf::from(base).join("Google/Chrome/Application/chrome.exe"));
            }
        }
        list
    };
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    let candidates = Vec::<PathBuf>::new();
    candidates.into_iter().find(|path| path.is_file())
}

// Zero-copy slice adapter so tiny_http streams Arc<Vec<u8>> directly without cloning 18 MB per GET.
struct ArcBytes(Arc<Vec<u8>>);
impl AsRef<[u8]> for ArcBytes {
    fn as_ref(&self) -> &[u8] {
        self.0.as_slice()
    }
}

// In-memory cache of SHA-256 verified pack files (zero-copy Arc) so switching models never
// re-reads, re-hashes, or re-clones ~35 MB from disk.
static VERIFIED_PACK_CACHE: OnceLock<Mutex<BTreeMap<String, Arc<Vec<u8>>>>> = OnceLock::new();

fn normalize_model(raw: Option<&str>) -> &'static str {
    match raw {
        Some("a") => "a",
        Some("b") => "b",
        Some("c") => "c",
        Some("e") => "e",
        _ => "lingxi",
    }
}

fn needed_for_model(name: &str, model: &str) -> bool {
    if name.starts_with("assets/") {
        model == "a"
    } else if name.starts_with("catb/assets/") {
        model == "b" || model == "c" || model == "lingxi"
    } else if name.starts_with("catc/assets/") {
        model == "c"
    } else if name.starts_with("cate/assets/") {
        model == "e"
    } else {
        true
    }
}

fn query_for_model(model: &str) -> String {
    let pose = if model == "lingxi" { "&pose=full" } else { "" };
    format!("?cat={model}{pose}&look=film&desktop=1&paused=1")
}

fn pack_compatible(dir: &Path) -> bool {
    if !dir.join("index.html").is_file() || !dir.join("catb/assets/cat.bin").is_file() {
        return false;
    }
    let Ok(bytes) = fs::read(dir.join("catb/assets/cat.json")) else {
        return false;
    };
    let signature = format!("{:x}", Sha256::digest(&bytes));
    [INDEX, INDEX_LEGACY].iter().any(|text| {
        serde_json::from_str::<BTreeMap<String, String>>(text)
            .ok()
            .and_then(|m| m.get("catb/assets/cat.json").cloned())
            .is_some_and(|hash| hash == signature)
    })
}

fn root(app: &tauri::AppHandle) -> Option<PathBuf> {
    let config_dir = app.path().app_config_dir().ok();
    let resource_dir = app.path().resource_dir().ok();
    let local = config_dir.map(|d| d.join(PACK));
    let bundled = resource_dir.map(|d| d.join(PACK));
    if let Some(dir) = &local {
        if pack_compatible(dir) {
            return Some(dir.clone());
        }
    }
    if let Some(dir) = &bundled {
        if pack_compatible(dir) {
            return Some(dir.clone());
        }
    }
    local
        .filter(|d| d.join("index.html").is_file())
        .or_else(|| bundled.filter(|d| d.join("index.html").is_file()))
}

pub fn has_model_e(app: &tauri::AppHandle) -> bool {
    root(app).is_some_and(|dir| dir.join("cate/assets/cat.bin").is_file()
        && matches!(pick_manifest(&dir, "e"), Ok(("v2", _))))
}

pub fn availability(app: &tauri::AppHandle) -> &'static str {
    let Some(dir) = root(app) else {
        return "missing-pack";
    };
    if !dir.join("catb/assets/cat.bin").is_file() {
        "missing-pack"
    } else if chrome_path().is_none() {
        "missing-chrome"
    } else {
        "available"
    }
}

fn pick_manifest(dir: &Path, model: &str) -> Result<(&'static str, BTreeMap<String, String>), String> {
    let current: BTreeMap<String, String> =
        serde_json::from_str(INDEX).map_err(|e| e.to_string())?;
    let probe = "catb/assets/cat.json";
    if let (Some(expected), Ok(bytes)) = (current.get(probe), fs::read(dir.join(probe))) {
        if format!("{:x}", Sha256::digest(&bytes)) == *expected {
            return Ok(("v2", current));
        }
    }
    if model == "e" {
        return Err("模型 E 需要升级后的奶猫资源包".into());
    }
    let legacy: BTreeMap<String, String> =
        serde_json::from_str(INDEX_LEGACY).map_err(|e| e.to_string())?;
    if let (Some(expected), Ok(bytes)) = (legacy.get(probe), fs::read(dir.join(probe))) {
        if format!("{:x}", Sha256::digest(&bytes)) == *expected {
            return Ok(("legacy", legacy));
        }
    }
    Ok(("v2", current))
}

fn load_verified_file(dir: &Path, tag: &str, name: &str, hash: &str) -> Result<Arc<Vec<u8>>, String> {
    let cache_key = format!("{}::{tag}::{name}", dir.display());
    let cache = VERIFIED_PACK_CACHE.get_or_init(|| Mutex::new(BTreeMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some(bytes) = guard.get(&cache_key) {
            return Ok(Arc::clone(bytes));
        }
    }
    let data = fs::read(dir.join(name)).map_err(|_| format!("缺少奶猫资源 {name}"))?;
    if format!("{:x}", Sha256::digest(&data)) != hash {
        return Err(format!("奶猫资源版本不匹配 {name}"));
    }
    let arc = Arc::new(data);
    if let Ok(mut guard) = cache.lock() {
        guard.insert(cache_key, Arc::clone(&arc));
    }
    Ok(arc)
}

fn load_model_files(
    dir: &Path,
    model: &str,
    shared: &Arc<Mutex<BTreeMap<String, Arc<Vec<u8>>>>>,
) -> Result<(), String> {
    let (tag, manifest) = pick_manifest(dir, model)?;
    let mut additions = BTreeMap::new();
    let existing_keys: Vec<String> = shared
        .lock()
        .map_err(|_| "资源表不可用".to_string())?
        .keys()
        .cloned()
        .collect();
    for (name, hash) in manifest {
        if !needed_for_model(&name, model) {
            continue;
        }
        if existing_keys.iter().any(|k| k == &name) {
            continue;
        }
        let data = load_verified_file(dir, tag, &name, &hash)?;
        let entry = if name == "index.html" {
            let mut html = (*data).clone();
            html.extend_from_slice(br#"<script type="module" src="./lingxi-player.js"></script>"#);
            Arc::new(html)
        } else {
            data
        };
        additions.insert(name, entry);
    }
    let mut guard = shared.lock().map_err(|_| "资源表不可用".to_string())?;
    for (k, v) in additions {
        guard.insert(k, v);
    }
    guard
        .entry("lingxi-player.js".into())
        .or_insert_with(|| Arc::new(PLAYER.as_bytes().to_vec()));
    if !guard.contains_key("index.html") {
        return Err("缺少入口".into());
    }
    Ok(())
}

struct Session {
    model: String,
    dir: PathBuf,
    files: Arc<Mutex<BTreeMap<String, Arc<Vec<u8>>>>>,
    child: Child,
    profile: PathBuf,
    persistent_profile: bool,
    server: Arc<Server>,
    requests: mpsc::Receiver<Request>,
    pending: Option<Request>,
    last: Instant,
}
impl Drop for Session {
    fn drop(&mut self) {
        for _ in 0..4 {
            self.server.unblock();
        }
        if let Some(r) = self.pending.take() {
            let _ = r.respond(Response::empty(410));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        if !self.persistent_profile {
            let _ = fs::remove_dir_all(&self.profile);
        } else {
            // Remove Chrome singleton lock files on shutdown while keeping Dawn/Metal GPU shader cache intact.
            for lock in ["SingletonLock", "SingletonSocket", "SingletonCookie"] {
                let _ = fs::remove_file(self.profile.join(lock));
            }
        }
    }
}
impl Session {
    fn start(dir: PathBuf, model: &str, persistent_profile_dir: Option<PathBuf>) -> Result<Self, String> {
        // Cold shader compilation for two cats at once can stall WebGPU.
        // Serialize only startup. Each window then owns an independent frame queue.
        static COLD_START: Mutex<()> = Mutex::new(());
        let _boot = COLD_START.lock().map_err(|_| "奶猫启动失败".to_string())?;
        let model = normalize_model(Some(model));
        let files = Arc::new(Mutex::new(BTreeMap::new()));
        load_model_files(&dir, model, &files)?;
        let server = Arc::new(Server::http(("127.0.0.1", 0)).map_err(|e| e.to_string())?);
        let host = server.server_addr().to_string();
        let key = super::mint_token();
        let prefix = format!("/{key}/");
        // Reuse a dedicated per-slot profile directory inside app_cache_dir so Chrome persists its
        // Dawn/Metal WebGPU shader cache across restarts instead of recompiling WGSL every boot.
        let (profile, persistent_profile) = if let Some(cache_dir) = persistent_profile_dir {
            if fs::create_dir_all(&cache_dir).is_ok() {
                for lock in ["SingletonLock", "SingletonSocket", "SingletonCookie"] {
                    let _ = fs::remove_file(cache_dir.join(lock));
                }
                (cache_dir, true)
            } else {
                let tmp = std::env::temp_dir().join(format!("lingxi-render-{}", super::mint_token()));
                fs::create_dir(&tmp).map_err(|e| e.to_string())?;
                (tmp, false)
            }
        } else {
            let tmp = std::env::temp_dir().join(format!("lingxi-render-{}", super::mint_token()));
            fs::create_dir(&tmp).map_err(|e| e.to_string())?;
            (tmp, false)
        };
        let query = query_for_model(model);
        let chrome = chrome_path().ok_or_else(|| "未找到 Chrome（奶猫渲染需要本机安装 Google Chrome）".to_string())?;
        let child = Command::new(chrome)
            .args([
                "--headless=new",
                "--disable-field-trial-config",
                "--disable-background-networking",
                "--disable-background-timer-throttling",
                "--disable-backgrounding-occluded-windows",
                "--disable-renderer-backgrounding",
                "--disable-extensions",
                "--disable-component-extensions-with-background-pages",
                "--disable-sync",
                "--password-store=basic",
                "--use-mock-keychain",
                "--no-first-run",
                "--no-default-browser-check",
                "--mute-audio",
                "--window-size=576,384",
                "--force-device-scale-factor=1",
                "--disable-features=PaintHolding,ThirdPartyStoragePartitioning",
            ])
            .arg(format!("--user-data-dir={}", profile.display()))
            .arg(format!("http://{host}{prefix}{query}"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| {
                if !persistent_profile {
                    let _ = fs::remove_dir_all(&profile);
                }
                format!("启动 Chrome 失败 {e}")
            })?;
        let (tx, requests) = mpsc::sync_channel(1);
        // Spawn a small pool of HTTP worker threads so a large 18MB asset stream
        // (cat.bin) can never head-of-line block parallel fetches or POST /frame!
        for _ in 0..4 {
            let http = server.clone();
            let served_files = files.clone();
            let host = host.clone();
            let prefix = prefix.clone();
            let tx = tx.clone();
            thread::spawn(move || {
                while let Ok(req) = http.recv() {
                    let host_ok = req
                        .headers()
                        .iter()
                        .any(|h| h.field.equiv("Host") && h.value.as_str() == host);
                    let path = req
                        .url()
                        .split('?')
                        .next()
                        .unwrap_or("")
                        .strip_prefix(&prefix);
                    if !host_ok || path.is_none() {
                        let _ = req.respond(Response::empty(404));
                        continue;
                    }
                    let name = match path.unwrap() {
                        "" => "index.html",
                        n => n,
                    };
                    if req.method() == &Method::Post && name == "frame" {
                        if tx.try_send(req).is_err() {
                            break;
                        }
                        continue;
                    }
                    let data_opt = served_files
                        .lock()
                        .ok()
                        .and_then(|guard| guard.get(name).cloned());
                    let Some(data) = data_opt else {
                        let _ = req.respond(Response::empty(404));
                        continue;
                    };
                    let mime = match name.rsplit('.').next().unwrap_or("") {
                        "html" => "text/html; charset=utf-8",
                        "js" => "text/javascript; charset=utf-8",
                        "json" => "application/json",
                        "avif" => "image/avif",
                        _ => "application/octet-stream",
                    };
                    let len = data.len();
                    let cache_header = if name == "index.html" {
                        "no-cache"
                    } else {
                        "public, max-age=31536000, immutable"
                    };
                    let response = Response::new(
                        tiny_http::StatusCode(200),
                        vec![
                            Header::from_bytes("Content-Type", mime).unwrap(),
                            Header::from_bytes("Cache-Control", cache_header).unwrap(),
                            Header::from_bytes("Referrer-Policy", "no-referrer").unwrap(),
                            Header::from_bytes(
                                "Content-Security-Policy",
                                "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self'",
                            )
                            .unwrap(),
                        ],
                        Cursor::new(ArcBytes(data)),
                        Some(len),
                        None,
                    );
                    let _ = req.respond(response);
                }
            });
        }
        let mut session = Self {
            model: model.to_string(),
            dir,
            files,
            child,
            profile,
            persistent_profile,
            server,
            requests,
            pending: None,
            last: Instant::now(),
        };
        let handshake = session.next(90)?;
        if handshake.body_length().unwrap_or(0) > 0 {
            return Err("Chrome 无法初始化 WebGPU 奶猫".into());
        }
        session.pending = Some(handshake);
        Ok(session)
    }
    fn switch_model(&mut self, next_model: &str) -> Result<(), String> {
        let next_model = normalize_model(Some(next_model));
        if self.model == next_model {
            return Ok(());
        }
        // Populate any newly needed assets into the running local HTTP server first.
        load_model_files(&self.dir, next_model, &self.files)?;
        let req = match self.pending.take() {
            Some(req) => req,
            None => self.next(15)?,
        };
        let nav = serde_json::json!({ "navigate": query_for_model(next_model) }).to_string();
        req.respond(Response::from_string(nav))
            .map_err(|e| e.to_string())?;
        // Wait for the reloaded page inside the SAME warm Chrome + GPU process to check in.
        let handshake = self.next(90)?;
        if handshake.body_length().unwrap_or(0) > 0 {
            return Err("切换奶猫模型初始化失败".into());
        }
        self.pending = Some(handshake);
        self.model = next_model.to_string();
        self.last = Instant::now();
        Ok(())
    }
    fn next(&mut self, timeout: u64) -> Result<Request, String> {
        let start = Instant::now();
        loop {
            match self.requests.recv_timeout(Duration::from_millis(250)) {
                Ok(req) => return Ok(req),
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err("渲染服务已停止".into()),
                Err(_) => {
                    if self.child.try_wait().ok().flatten().is_some() {
                        return Err("Chrome 已退出".into());
                    }
                    if start.elapsed() > Duration::from_secs(timeout) {
                        return Err("奶猫渲染超时".into());
                    }
                }
            }
        }
    }
    fn frame(&mut self, input: String) -> Result<Vec<u8>, String> {
        let req = self.pending.take().ok_or("奶猫渲染队列已关闭")?;
        req.respond(Response::from_string(input))
            .map_err(|e| e.to_string())?;
        let mut response = self.next(30)?;
        let mut data = Vec::new();
        response
            .as_reader()
            .take(4_000_000)
            .read_to_end(&mut data)
            .map_err(|e| e.to_string())?;
        let is_png = data.starts_with(b"\x89PNG\r\n\x1a\n");
        let is_webp = data.len() >= 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP";
        if (!is_png && !is_webp) || data.len() >= 4_000_000 {
            return Err(format!(
                "奶猫渲染失败 {}",
                String::from_utf8_lossy(&data[..data.len().min(180)])
            ));
        }
        self.pending = Some(response);
        self.last = Instant::now();
        Ok(data)
    }
}
type Slot = Arc<Mutex<Option<Session>>>;
#[derive(Default)]
pub struct Runtime {
    desktop: Slot,
    preview: Slot,
}
impl Runtime {
    pub fn close(&self) {
        for slot in [&self.desktop, &self.preview] {
            if let Ok(mut state) = slot.lock() {
                state.take();
            }
        }
    }
}
#[tauri::command]
pub async fn stop_kitten(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Runtime>,
) -> Result<(), String> {
    let session = if window.label() == "management" {
        &state.preview
    } else {
        &state.desktop
    }
    .clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(mut slot) = session.lock() {
            slot.take();
        }
    })
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn kitten_frame(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, Runtime>,
    input: serde_json::Value,
) -> Result<tauri::ipc::Response, String> {
    let dir = root(&app).ok_or("未安装奶猫模型包")?;
    let wanted_model = normalize_model(input.get("model").and_then(|v| v.as_str()));
    let preview = window.label() == "management";
    let profile_dir = app.path().app_cache_dir().ok().map(|d| {
        d.join(if preview {
            "kitten-chrome-preview"
        } else {
            "kitten-chrome-desktop"
        })
    });
    let current = if preview {
        &state.preview
    } else {
        &state.desktop
    }
    .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut slot = current.lock().map_err(|_| "渲染服务不可用".to_string())?;
        let mut need_start = slot.is_none();
        if let Some(session) = slot.as_mut() {
            if session.model != wanted_model {
                // Fast in-place tab navigation inside the warm Chrome + GPU process;
                // fall back to full restart only if the tab died.
                if session.switch_model(wanted_model).is_err() {
                    slot.take();
                    need_start = true;
                }
            }
        }
        if need_start {
            *slot = Some(Session::start(dir, wanted_model, profile_dir)?);
            let weak = Arc::downgrade(&current);
            let pid = slot.as_ref().unwrap().child.id();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_secs(5));
                let Some(arc) = weak.upgrade() else {
                    break;
                };
                let Ok(mut guard) = arc.lock() else {
                    break;
                };
                let Some(s) = guard.as_ref() else {
                    break;
                };
                if s.child.id() != pid {
                    break;
                }
                if s.last.elapsed() > Duration::from_secs(if preview { 90 } else { 150 }) {
                    guard.take();
                    break;
                }
            });
        }
        let result = slot.as_mut().unwrap().frame(input.to_string());
        if result.is_err() {
            slot.take();
        }
        result.map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn model_normalization_and_asset_filtering() {
        assert_eq!(normalize_model(None), "lingxi");
        assert_eq!(normalize_model(Some("a")), "a");
        assert_eq!(normalize_model(Some("b")), "b");
        assert_eq!(normalize_model(Some("c")), "c");
        assert_eq!(normalize_model(Some("e")), "e");
        assert_eq!(normalize_model(Some("unknown")), "lingxi");
        assert!(needed_for_model("assets/cat.bin", "a"));
        assert!(!needed_for_model("assets/cat.bin", "lingxi"));
        assert!(!needed_for_model("assets/cat.bin", "e"));
        assert!(needed_for_model("catb/assets/cat.bin", "lingxi"));
        assert!(needed_for_model("catb/assets/cat.bin", "b"));
        assert!(needed_for_model("catb/assets/cat.bin", "c"));
        assert!(!needed_for_model("catb/assets/cat.bin", "a"));
        assert!(!needed_for_model("catb/assets/cat.bin", "e"));
        assert!(needed_for_model("catc/assets/color.avif", "c"));
        assert!(!needed_for_model("catc/assets/color.avif", "b"));
        assert!(needed_for_model("cate/assets/cat.bin", "e"));
        assert!(!needed_for_model("cate/assets/cat.bin", "c"));
        assert!(needed_for_model("breeds.json", "a"));
    }
    #[test]
    fn legacy_manifest_parses_and_blocks_model_e() {
        let legacy: BTreeMap<String, String> =
            serde_json::from_str(INDEX_LEGACY).expect("legacy manifest parses");
        assert!(legacy.contains_key("catb/assets/cat.json"));
        assert!(!legacy.contains_key("cate/assets/cat.json"));
        let err = pick_manifest(Path::new("/nonexistent-kitten-pack"), "e").unwrap_err();
        assert!(err.contains("模型 E"));
    }
    #[test]
    #[ignore = "requires local pack and Chrome with WebGPU"]
    fn render_local_kitten() {
        let path = std::env::var("LINGXI_WARDROBE").unwrap();
        let mut desktop = Session::start(path.clone().into(), "lingxi", None).unwrap();
        let mut preview = Session::start(path.into(), "lingxi", None).unwrap();
        for i in 0..3 {
            for (session, is_preview, width) in
                [(&mut desktop, false, 576), (&mut preview, true, 1296)]
            {
                let frame = session
                    .frame(
                        serde_json::json!({
                            "x": 0.5, "y": 0.44, "dt": 0.08, "model": "lingxi", "coat": "lingxi",
                            "preview": is_preview, "renderW": width, "renderH": width * 2 / 3,
                            "walk": if is_preview { 0 } else { i }
                        })
                        .to_string(),
                    )
                    .unwrap();
                let actual_width = if frame.starts_with(b"RIFF") {
                    assert_eq!(&frame[12..16], b"VP8X");
                    u32::from_le_bytes([frame[24], frame[25], frame[26], 0]) + 1
                } else {
                    u32::from_be_bytes(frame[16..20].try_into().unwrap())
                };
                assert_eq!(actual_width, width);
            }
        }
    }
}
