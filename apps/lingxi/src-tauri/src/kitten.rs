// Separate, opt-in local model pack. A stock WKWebView can composite the frames
// even when it has no WebGPU. No Node runtime, dev server or debugging port.
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;
use tiny_http::{Header, Method, Request, Response, Server};

const CHROME: &str = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PACK: &str = "kitten-v2";
const INDEX: &str = include_str!("kitten-pack.json");
const PLAYER: &str = include_str!("kitten-player.js");

fn root(app: &tauri::AppHandle) -> Option<PathBuf> {
    let local = app.path().app_config_dir().ok()?.join(PACK);
    if local.join("index.html").is_file() {
        return Some(local);
    }
    let bundled = app.path().resource_dir().ok()?.join(PACK);
    bundled.join("index.html").is_file().then_some(bundled)
}
pub fn availability(app: &tauri::AppHandle) -> &'static str {
    if root(app).is_none() {
        "missing-pack"
    } else if !std::path::Path::new(CHROME).is_file() {
        "missing-chrome"
    } else {
        "available"
    }
}
fn load_pack(dir: &std::path::Path) -> Result<BTreeMap<String, Vec<u8>>, String> {
    let manifest: BTreeMap<String, String> =
        serde_json::from_str(INDEX).map_err(|e| e.to_string())?;
    let mut files = BTreeMap::new();
    for (name, hash) in manifest {
        let data = fs::read(dir.join(&name)).map_err(|_| format!("缺少奶猫资源 {name}"))?;
        if format!("{:x}", Sha256::digest(&data)) != hash {
            return Err(format!("奶猫资源版本不匹配 {name}"));
        }
        files.insert(name, data);
    }
    files
        .get_mut("index.html")
        .ok_or("缺少入口")?
        .extend_from_slice(br#"<script type="module" src="./lingxi-player.js"></script>"#);
    files.insert("lingxi-player.js".into(), PLAYER.as_bytes().to_vec());
    Ok(files)
}

struct Session {
    child: Child,
    profile: PathBuf,
    server: Arc<Server>,
    requests: mpsc::Receiver<Request>,
    pending: Option<Request>,
    last: Instant,
}
impl Drop for Session {
    fn drop(&mut self) {
        self.server.unblock();
        if let Some(r) = self.pending.take() {
            let _ = r.respond(Response::empty(410));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.profile);
    }
}
impl Session {
    fn start(dir: PathBuf) -> Result<Self, String> {
        let mut files = load_pack(&dir)?;
        let server = Arc::new(Server::http(("127.0.0.1", 0)).map_err(|e| e.to_string())?);
        let host = server.server_addr().to_string();
        let key = super::mint_token();
        let prefix = format!("/{key}/");
        let profile = std::env::temp_dir().join(format!("lingxi-render-{}", super::mint_token()));
        fs::create_dir(&profile).map_err(|e| e.to_string())?;
        let child = Command::new(CHROME)
            .args([
                "--headless=new",
                "--disable-background-networking",
                "--no-first-run",
                "--no-default-browser-check",
                "--mute-audio",
                "--window-size=576,384",
                "--force-device-scale-factor=1",
            ])
            .arg(format!("--user-data-dir={}", profile.display()))
            .arg(format!(
                "http://{host}{prefix}?cat=lingxi&pose=full&desktop=1&paused=1"
            ))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| {
                let _ = fs::remove_dir_all(&profile);
                format!("启动 Chrome 失败 {e}")
            })?;
        let (tx, requests) = mpsc::sync_channel(1);
        let http = server.clone();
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
                let Some(data) = files.get(name) else {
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
                let response=Response::from_data(data.clone())
                  .with_header(Header::from_bytes("Content-Type",mime).unwrap())
                  .with_header(Header::from_bytes("Referrer-Policy","no-referrer").unwrap())
                  .with_header(Header::from_bytes("Content-Security-Policy","default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self'").unwrap());
                // The authenticated document loads this binary once.
                if name.ends_with(".bin") {
                    files.remove(name);
                }
                let _ = req.respond(response);
            }
        });
        Ok(Self {
            child,
            profile,
            server,
            requests,
            pending: None,
            last: Instant::now(),
        })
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
        let first = self.pending.is_none();
        let req = match self.pending.take() {
            Some(req) => req,
            None => self.next(90)?,
        };
        if first && req.body_length().unwrap_or(0) > 0 {
            return Err("Chrome 无法初始化 WebGPU 奶猫".into());
        }
        req.respond(Response::from_string(input))
            .map_err(|e| e.to_string())?;
        let mut response = self.next(if first { 30 } else { 10 })?;
        let mut data = Vec::new();
        response
            .as_reader()
            .take(2_000_000)
            .read_to_end(&mut data)
            .map_err(|e| e.to_string())?;
        if !data.starts_with(b"\x89PNG\r\n\x1a\n") || data.len() >= 2_000_000 {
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
#[derive(Default)]
pub struct Runtime(Arc<Mutex<Option<Session>>>);
impl Runtime {
    pub fn close(&self) {
        if let Ok(mut state) = self.0.lock() {
            state.take();
        }
    }
}
#[tauri::command]
pub async fn stop_kitten(state: tauri::State<'_, Runtime>) -> Result<(), String> {
    let session = state.0.clone();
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
    app: tauri::AppHandle,
    state: tauri::State<'_, Runtime>,
    input: serde_json::Value,
) -> Result<tauri::ipc::Response, String> {
    let dir = root(&app).ok_or("未安装奶猫模型包")?;
    let current = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut slot = current.lock().map_err(|_| "渲染服务不可用".to_string())?;
        if slot.is_none() {
            *slot = Some(Session::start(dir)?);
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
                if s.last.elapsed() > Duration::from_secs(15) {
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
    #[ignore = "requires local pack and Chrome with WebGPU"]
    fn render_local_kitten() {
        let path = std::env::var("LINGXI_WARDROBE").unwrap();
        let mut session = Session::start(path.into()).unwrap();
        for i in 0..3 {
            let frame=session.frame(serde_json::json!({"x":-1,"y":-1,"dt":0.08,"coat":"lingxi","offsets":{"pose.sit":i as f32*0.5}}).to_string()).unwrap();
            assert!(frame.len() > 10000);
            fs::write(std::env::temp_dir().join(format!("lx-test-{i}.png")), frame).unwrap();
        }
    }
}
