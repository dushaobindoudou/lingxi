// Background incremental model synchronizer + `lingxi-models://` local asset protocol.
//
// Hosted model packs live under https://lingxi.vyagent.com/models/<pack>/ (manifest.json +
// static assets). On app launch (and on demand via `sync_models_now`), this module compares
// remote SHA-256 digests against local files in `app_config_dir/<pack>/` (and `resource_dir`
// for bundled kitten-v2), downloads only missing or changed files with atomic rename, and
// emits `models-synced` events so both desktop and management webviews pick up new models
// without restarting.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, Runtime, UriSchemeContext};

pub const DEFAULT_MODELS_BASE_URL: &str = "https://lingxi.vyagent.com/models";
const PACKS_ORDER: [&str; 3] = ["human-models", "kitten-v2", "kitten-coats"];
const ALLOWED_PROTOCOL_PACKS: [&str; 3] = ["human-models", "kitten-v2", "kitten-coats"];
const MAX_MANIFEST_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSyncStatus {
    pub available: bool,
    pub synced_files: usize,
    pub total_files: usize,
    pub downloaded_files: usize,
    pub local_files: Vec<String>,
    pub version: Option<String>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSyncStatus {
    pub state: String, // "idle" | "syncing" | "ready" | "error" | "disabled"
    pub base_url: String,
    pub last_sync_at: Option<u64>,
    pub synced_files: usize,
    pub total_files: usize,
    pub downloaded_files: usize,
    pub packs: BTreeMap<String, PackSyncStatus>,
    pub error: Option<String>,
}

impl Default for ModelSyncStatus {
    fn default() -> Self {
        Self {
            state: "idle".to_string(),
            base_url: models_base_url(),
            last_sync_at: None,
            synced_files: 0,
            total_files: 0,
            downloaded_files: 0,
            packs: BTreeMap::new(),
            error: None,
        }
    }
}

pub struct ModelSyncState {
    status: Mutex<ModelSyncStatus>,
    syncing: AtomicBool,
}

impl Default for ModelSyncState {
    fn default() -> Self {
        Self {
            status: Mutex::new(ModelSyncStatus::default()),
            syncing: AtomicBool::new(false),
        }
    }
}

impl ModelSyncState {
    pub fn snapshot(&self) -> ModelSyncStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn scan_local(&self, config_dir: &Path) {
        let mut status = self.status.lock().unwrap();
        for pack in PACKS_ORDER {
            let local_files = list_local_pack_files(&config_dir.join(pack));
            let count = local_files.len();
            let entry = status.packs.entry(pack.to_string()).or_default();
            entry.local_files = local_files;
            if entry.synced_files < count {
                entry.synced_files = count;
            }
            if entry.total_files < count {
                entry.total_files = count;
            }
            if count > 0 {
                entry.available = true;
            }
        }
        recompute_totals(&mut status);
    }
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum ManifestFileEntry {
    Hash(String),
    Detailed {
        sha256: String,
        #[serde(default)]
        bytes: Option<u64>,
    },
}

impl ManifestFileEntry {
    fn sha256(&self) -> &str {
        match self {
            ManifestFileEntry::Hash(h) => h.as_str(),
            ManifestFileEntry::Detailed { sha256, .. } => sha256.as_str(),
        }
    }

    fn bytes(&self) -> Option<u64> {
        match self {
            ManifestFileEntry::Hash(_) => None,
            ManifestFileEntry::Detailed { bytes, .. } => *bytes,
        }
    }
}

#[derive(Debug, Deserialize)]
struct RemoteManifest {
    #[serde(default)]
    version: Option<String>,
    files: BTreeMap<String, ManifestFileEntry>,
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn models_base_url() -> String {
    std::env::var("LINGXI_MODELS_BASE_URL")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| DEFAULT_MODELS_BASE_URL.to_string())
}

fn sync_enabled() -> bool {
    !matches!(
        std::env::var("LINGXI_MODEL_SYNC").ok().as_deref(),
        Some("0" | "false" | "FALSE" | "off" | "OFF")
    )
}

fn validate_relative_path(rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty() || rel.starts_with('/') || rel.contains('\\') || rel.contains('\0') {
        return Err(format!("unsafe relative path: {rel}"));
    }
    let mut clean = PathBuf::new();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            _ => return Err(format!("unsafe path component in: {rel}")),
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("empty relative path".to_string());
    }
    Ok(clean)
}

fn sha256_file(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    Some(format!("{:x}", Sha256::digest(&bytes)))
}

fn list_local_pack_files(pack_dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    if !pack_dir.is_dir() {
        return out;
    }
    fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            // Never expose atomic staging files or hidden dotfiles to the frontend.
            if name_str.starts_with('.') || name_str.contains(".part.") || name_str == "manifest.json" {
                continue;
            }
            if path.is_dir() {
                walk(root, &path, out);
            } else if path.is_file() {
                if let Ok(rel) = path.strip_prefix(root) {
                    let normalized = rel
                        .components()
                        .filter_map(|c| match c {
                            Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
                            _ => None,
                        })
                        .collect::<Vec<_>>()
                        .join("/");
                    if !normalized.is_empty() {
                        out.push(normalized);
                    }
                }
            }
        }
    }
    walk(pack_dir, pack_dir, &mut out);
    out.sort();
    out
}

fn encode_url_path(rel: &str) -> String {
    rel.split('/')
        .map(|seg| {
            let mut encoded = String::with_capacity(seg.len());
            for byte in seg.bytes() {
                if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
                    encoded.push(byte as char);
                } else {
                    encoded.push_str(&format!("%{byte:02X}"));
                }
            }
            encoded
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
            let val = u8::from_str_radix(hex, 16).ok()?;
            out.push(val);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("glb") => "model/gltf-binary",
        Some("gltf") => "model/gltf+json",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("svg") => "image/svg+xml",
        Some("wav") => "audio/wav",
        Some("ogg") => "audio/ogg",
        Some("mp3") => "audio/mpeg",
        Some("json") => "application/json",
        Some("js" | "mjs") => "application/javascript",
        Some("html") => "text/html; charset=utf-8",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

pub fn resolve_protocol_file(config_dir: &Path, uri_path: &str) -> Option<(PathBuf, &'static str)> {
    let decoded = percent_decode(uri_path)?;
    let trimmed = decoded.trim_start_matches('/');
    let (pack, rel) = trimmed.split_once('/')?;
    if !ALLOWED_PROTOCOL_PACKS.contains(&pack) {
        return None;
    }
    let clean_rel = validate_relative_path(rel).ok()?;
    let full = config_dir.join(pack).join(&clean_rel);
    if !full.is_file() {
        return None;
    }
    let mime = mime_for_path(&full);
    Some((full, mime))
}

pub fn handle_protocol_request<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    if request.method() == tauri::http::Method::OPTIONS {
        return tauri::http::Response::builder()
            .status(204)
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            .header("Access-Control-Allow-Headers", "*")
            .body(Vec::new())
            .unwrap();
    }
    let Ok(config_dir) = ctx.app_handle().path().app_config_dir() else {
        return tauri::http::Response::builder()
            .status(500)
            .header("Access-Control-Allow-Origin", "*")
            .body(b"config dir unavailable".to_vec())
            .unwrap();
    };
    let uri_path = request.uri().path();
    let Some((file_path, mime)) = resolve_protocol_file(&config_dir, uri_path) else {
        return tauri::http::Response::builder()
            .status(404)
            .header("Access-Control-Allow-Origin", "*")
            .body(b"not found".to_vec())
            .unwrap();
    };
    let Ok(bytes) = fs::read(&file_path) else {
        return tauri::http::Response::builder()
            .status(404)
            .header("Access-Control-Allow-Origin", "*")
            .body(b"read failed".to_vec())
            .unwrap();
    };
    let body = if request.method() == tauri::http::Method::HEAD {
        Vec::new()
    } else {
        bytes
    };
    tauri::http::Response::builder()
        .status(200)
        .header("Content-Type", mime)
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "no-cache")
        .body(body)
        .unwrap()
}

fn curl_binary() -> &'static str {
    if Path::new("/usr/bin/curl").is_file() {
        "/usr/bin/curl"
    } else {
        "curl"
    }
}

enum FetchError {
    NotFound,
    Other(String),
}

fn curl_download_to_file(url: &str, dest: &Path, max_time_secs: u64) -> Result<(), FetchError> {
    let run = |extra: &[&str]| -> Result<u16, String> {
        let mut cmd = Command::new(curl_binary());
        cmd.args([
            "--location",
            "--silent",
            "--show-error",
            "--retry",
            "2",
            "--retry-delay",
            "1",
            "--connect-timeout",
            "15",
            "--max-time",
            &max_time_secs.to_string(),
            "--write-out",
            "%{http_code}",
            "--output",
        ])
        .arg(dest)
        .args(extra)
        .arg(url)
        .stdin(Stdio::null());
        let output = cmd.output().map_err(|e| format!("failed to run curl: {e}"))?;
        let code_str = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let code = code_str.parse::<u16>().unwrap_or(0);
        if output.status.success() && (200..300).contains(&code) {
            Ok(code)
        } else if code == 404 {
            Ok(404)
        } else {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            Err(if err.is_empty() {
                format!("HTTP {code} for {url}")
            } else {
                format!("HTTP {code} for {url}: {err}")
            })
        }
    };

    match run(&[]) {
        Ok(404) => {
            let _ = fs::remove_file(dest);
            Err(FetchError::NotFound)
        }
        Ok(_) => Ok(()),
        Err(first_err) => {
            let _ = fs::remove_file(dest);
            match run(&["--http1.1"]) {
                Ok(404) => {
                    let _ = fs::remove_file(dest);
                    Err(FetchError::NotFound)
                }
                Ok(_) => Ok(()),
                Err(_) => {
                    let _ = fs::remove_file(dest);
                    Err(FetchError::Other(first_err))
                }
            }
        }
    }
}

fn fetch_manifest(base_url: &str, pack: &str, scratch_dir: &Path) -> Result<RemoteManifest, FetchError> {
    let url = format!("{base_url}/{pack}/manifest.json");
    let tmp = scratch_dir.join(format!("{pack}-manifest.{}.tmp", std::process::id()));
    curl_download_to_file(&url, &tmp, 30)?;
    let bytes = fs::read(&tmp).map_err(|e| FetchError::Other(e.to_string()))?;
    let _ = fs::remove_file(&tmp);
    if bytes.len() > MAX_MANIFEST_BYTES {
        return Err(FetchError::Other(format!("manifest too large: {} bytes", bytes.len())));
    }
    serde_json::from_slice::<RemoteManifest>(&bytes)
        .map_err(|e| FetchError::Other(format!("invalid manifest JSON for {pack}: {e}")))
}

/// Prioritize lightweight UI assets (avatars, textures, sfx, clouds) before large GLB files,
/// and prioritize the default companion (`keqing.glb`) first among GLBs so the UI lights up
/// within a second on a fresh slim install.
fn prioritize_pack_files<'a>(
    pack: &str,
    files: &'a BTreeMap<String, ManifestFileEntry>,
) -> Vec<(&'a String, &'a ManifestFileEntry)> {
    let mut items: Vec<_> = files.iter().collect();
    if pack == "human-models" {
        items.sort_by(|(a_rel, a_ent), (b_rel, b_ent)| {
            let rank = |rel: &str| -> u8 {
                if rel.starts_with("avatars/") || rel.starts_with("clouds/") {
                    0
                } else if !rel.ends_with(".glb") {
                    1
                } else if rel == "keqing.glb" {
                    2
                } else {
                    3
                }
            };
            rank(a_rel)
                .cmp(&rank(b_rel))
                .then_with(|| a_ent.bytes().unwrap_or(0).cmp(&b_ent.bytes().unwrap_or(0)))
                .then_with(|| a_rel.cmp(b_rel))
        });
    }
    items
}

fn recompute_totals(status: &mut ModelSyncStatus) {
    status.synced_files = status.packs.values().map(|p| p.synced_files).sum();
    status.total_files = status.packs.values().map(|p| p.total_files).sum();
    status.downloaded_files = status.packs.values().map(|p| p.downloaded_files).sum();
}

fn emit_status(app: &AppHandle, state: &ModelSyncState) {
    let snap = state.snapshot();
    let _ = app.emit("models-synced", &snap);
}

fn update_pack_progress(
    app: &AppHandle,
    state: &ModelSyncState,
    pack: &str,
    pack_dir: &Path,
    synced: usize,
    total: usize,
    downloaded: usize,
    version: Option<String>,
    available: bool,
    error: Option<String>,
) {
    {
        let mut status = state.status.lock().unwrap();
        let entry = status.packs.entry(pack.to_string()).or_default();
        entry.available = available;
        entry.synced_files = synced;
        entry.total_files = total;
        entry.downloaded_files = downloaded;
        entry.local_files = list_local_pack_files(pack_dir);
        entry.version = version;
        entry.error = error;
        recompute_totals(&mut status);
    }
    emit_status(app, state);
}

/// Sync `human-models` or `kitten-coats` file-by-file with atomic rename per file, emitting
/// progress after lightweight assets finish and after each GLB completes so the UI updates live.
fn sync_incremental_pack(
    app: &AppHandle,
    state: &ModelSyncState,
    base_url: &str,
    config_dir: &Path,
    pack: &str,
    manifest: RemoteManifest,
) -> Result<(), String> {
    let pack_dir = config_dir.join(pack);
    fs::create_dir_all(&pack_dir).map_err(|e| format!("create {} failed: {e}", pack_dir.display()))?;

    let ordered = prioritize_pack_files(pack, &manifest.files);
    let total = ordered.len();
    let mut synced = 0usize;
    let mut downloaded = 0usize;
    let mut emitted_non_glb_batch = false;

    for (rel, entry) in &ordered {
        let is_glb = rel.ends_with(".glb");
        if is_glb && !emitted_non_glb_batch && downloaded > 0 {
            emitted_non_glb_batch = true;
            update_pack_progress(
                app,
                state,
                pack,
                &pack_dir,
                synced,
                total,
                downloaded,
                manifest.version.clone(),
                true,
                None,
            );
        }

        let clean_rel = validate_relative_path(rel)?;
        let dest = pack_dir.join(&clean_rel);
        let expected = entry.sha256();
        let already_ok = !expected.is_empty()
            && dest.is_file()
            && sha256_file(&dest).as_deref() == Some(expected);

        if already_ok {
            synced += 1;
            continue;
        }

        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("mkdir failed for {rel}: {e}"))?;
        }
        let tmp = dest.with_file_name(format!(
            "{}.part.{}",
            dest.file_name().unwrap_or_default().to_string_lossy(),
            std::process::id()
        ));
        let url = format!("{base_url}/{pack}/{}", encode_url_path(rel));
        if let Err(err) = curl_download_to_file(&url, &tmp, 300) {
            let _ = fs::remove_file(&tmp);
            let msg = match err {
                FetchError::NotFound => format!("remote file missing (404): {pack}/{rel}"),
                FetchError::Other(e) => e,
            };
            return Err(msg);
        }
        if !expected.is_empty() && sha256_file(&tmp).as_deref() != Some(expected) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("SHA-256 mismatch for {pack}/{rel}"));
        }
        fs::rename(&tmp, &dest).map_err(|e| format!("atomic install failed for {rel}: {e}"))?;
        synced += 1;
        downloaded += 1;

        if is_glb {
            emitted_non_glb_batch = true;
            update_pack_progress(
                app,
                state,
                pack,
                &pack_dir,
                synced,
                total,
                downloaded,
                manifest.version.clone(),
                true,
                None,
            );
        }
    }

    // Remove stale local files that are no longer listed in the remote manifest.
    let valid_set: BTreeSet<&str> = manifest.files.keys().map(|s| s.as_str()).collect();
    for existing in list_local_pack_files(&pack_dir) {
        if !valid_set.contains(existing.as_str()) {
            if let Ok(clean) = validate_relative_path(&existing) {
                let _ = fs::remove_file(pack_dir.join(clean));
            }
        }
    }

    update_pack_progress(
        app,
        state,
        pack,
        &pack_dir,
        synced,
        total,
        downloaded,
        manifest.version,
        synced > 0,
        None,
    );
    Ok(())
}

/// Sync `kitten-v2` atomically as a complete directory so `kitten::root()` never reads a
/// half-written WebGPU pack. If the bundled `resource_dir/kitten-v2` already matches every
/// SHA-256 in the remote manifest, skip downloading completely (zero duplicate disk space).
fn sync_kitten_pack(
    app: &AppHandle,
    state: &ModelSyncState,
    base_url: &str,
    config_dir: &Path,
    resource_dir: Option<&Path>,
    manifest: RemoteManifest,
) -> Result<(), String> {
    let pack = "kitten-v2";
    let pack_dir = config_dir.join(pack);
    let bundled_dir = resource_dir.map(|d| d.join(pack));
    let total = manifest.files.len();

    let dir_matches_all = |dir: &Path| -> bool {
        dir.is_dir()
            && manifest.files.iter().all(|(rel, entry)| {
                let Ok(clean) = validate_relative_path(rel) else { return false };
                let path = dir.join(clean);
                path.is_file() && sha256_file(&path).as_deref() == Some(entry.sha256())
            })
    };

    if dir_matches_all(&pack_dir) {
        update_pack_progress(
            app,
            state,
            pack,
            &pack_dir,
            total,
            total,
            0,
            manifest.version,
            true,
            None,
        );
        return Ok(());
    }
    if bundled_dir.as_deref().is_some_and(dir_matches_all) {
        update_pack_progress(
            app,
            state,
            pack,
            &pack_dir,
            total,
            total,
            0,
            manifest.version,
            true,
            None,
        );
        return Ok(());
    }

    let stage_dir = config_dir.join(format!("{pack}.stage.{}", std::process::id()));
    let _ = fs::remove_dir_all(&stage_dir);
    fs::create_dir_all(&stage_dir).map_err(|e| format!("create stage failed: {e}"))?;

    let mut downloaded = 0usize;
    let res: Result<(), String> = (|| {
        for (rel, entry) in &manifest.files {
            let clean_rel = validate_relative_path(rel)?;
            let out = stage_dir.join(&clean_rel);
            if let Some(parent) = out.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("mkdir failed for {rel}: {e}"))?;
            }
            let expected = entry.sha256();
            let reused = [&pack_dir, bundled_dir.as_deref().unwrap_or(Path::new(""))]
                .into_iter()
                .filter(|d| !d.as_os_str().is_empty())
                .find_map(|candidate_root| {
                    let src = candidate_root.join(&clean_rel);
                    if src.is_file() && sha256_file(&src).as_deref() == Some(expected) {
                        Some(src)
                    } else {
                        None
                    }
                });
            if let Some(src) = reused {
                fs::copy(&src, &out).map_err(|e| format!("reuse copy failed for {rel}: {e}"))?;
                continue;
            }
            let url = format!("{base_url}/{pack}/{}", encode_url_path(rel));
            curl_download_to_file(&url, &out, 300).map_err(|err| match err {
                FetchError::NotFound => format!("remote file missing (404): {pack}/{rel}"),
                FetchError::Other(e) => e,
            })?;
            if !expected.is_empty() && sha256_file(&out).as_deref() != Some(expected) {
                return Err(format!("SHA-256 mismatch for {pack}/{rel}"));
            }
            downloaded += 1;
        }
        Ok(())
    })();

    if let Err(err) = res {
        let _ = fs::remove_dir_all(&stage_dir);
        return Err(err);
    }

    let backup = config_dir.join(format!("{pack}.prev.{}", std::process::id()));
    let _ = fs::remove_dir_all(&backup);
    if pack_dir.exists() {
        fs::rename(&pack_dir, &backup).map_err(|e| format!("backup rename failed: {e}"))?;
    }
    if let Err(err) = fs::rename(&stage_dir, &pack_dir) {
        if backup.exists() && !pack_dir.exists() {
            let _ = fs::rename(&backup, &pack_dir);
        }
        let _ = fs::remove_dir_all(&stage_dir);
        return Err(format!("install kitten-v2 failed: {err}"));
    }
    let _ = fs::remove_dir_all(&backup);

    update_pack_progress(
        app,
        state,
        pack,
        &pack_dir,
        total,
        total,
        downloaded,
        manifest.version,
        true,
        None,
    );
    Ok(())
}

fn run_sync_blocking(app: &AppHandle) -> ModelSyncStatus {
    let state = app.state::<ModelSyncState>();
    let Ok(config_dir) = app.path().app_config_dir() else {
        return state.snapshot();
    };
    let _ = fs::create_dir_all(&config_dir);
    state.scan_local(&config_dir);

    if !sync_enabled() {
        let mut status = state.status.lock().unwrap();
        status.state = "disabled".to_string();
        return status.clone();
    }

    if state
        .syncing
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return state.snapshot();
    }

    let base_url = models_base_url();
    {
        let mut status = state.status.lock().unwrap();
        status.state = "syncing".to_string();
        status.base_url = base_url.clone();
        status.error = None;
    }
    emit_status(app, &state);

    let resource_dir = app.path().resource_dir().ok();
    let scratch_dir = config_dir.join(".model-sync-tmp");
    let _ = fs::create_dir_all(&scratch_dir);
    let mut errors: Vec<String> = Vec::new();

    for pack in PACKS_ORDER {
        match fetch_manifest(&base_url, pack, &scratch_dir) {
            Ok(manifest) => {
                let result = if pack == "kitten-v2" {
                    sync_kitten_pack(
                        app,
                        &state,
                        &base_url,
                        &config_dir,
                        resource_dir.as_deref(),
                        manifest,
                    )
                } else {
                    sync_incremental_pack(app, &state, &base_url, &config_dir, pack, manifest)
                };
                if let Err(err) = result {
                    eprintln!("[lingxi-model-sync] {pack} sync failed: {err}");
                    let mut status = state.status.lock().unwrap();
                    let entry = status.packs.entry(pack.to_string()).or_default();
                    entry.error = Some(err.clone());
                    errors.push(format!("{pack}: {err}"));
                }
            }
            Err(FetchError::NotFound) => {
                // Optional packs (e.g., kitten-coats before upload) returning 404 are silently skipped.
                if pack != "kitten-coats" {
                    eprintln!("[lingxi-model-sync] remote manifest not published yet for {pack} (404)");
                }
            }
            Err(FetchError::Other(err)) => {
                eprintln!("[lingxi-model-sync] failed to fetch manifest for {pack}: {err}");
                let mut status = state.status.lock().unwrap();
                let entry = status.packs.entry(pack.to_string()).or_default();
                entry.error = Some(err.clone());
                errors.push(format!("{pack}: {err}"));
            }
        }
    }

    let _ = fs::remove_dir_all(&scratch_dir);

    let final_snap = {
        let mut status = state.status.lock().unwrap();
        status.last_sync_at = Some(now_millis());
        recompute_totals(&mut status);
        if errors.is_empty() {
            status.state = "ready".to_string();
            status.error = None;
        } else {
            status.state = if status.synced_files > 0 { "ready" } else { "error" }.to_string();
            status.error = Some(errors.join("; "));
        }
        status.clone()
    };

    state.syncing.store(false, Ordering::SeqCst);
    let _ = app.emit("models-synced", &final_snap);
    final_snap
}

/// Kick off non-blocking startup model sync after a brief delay so cold boot stays instant.
pub fn spawn_startup_sync(app: AppHandle) {
    if let Ok(config_dir) = app.path().app_config_dir() {
        app.state::<ModelSyncState>().scan_local(&config_dir);
    }
    if !sync_enabled() {
        let state = app.state::<ModelSyncState>();
        let mut status = state.status.lock().unwrap();
        status.state = "disabled".to_string();
        return;
    }
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(2));
        let snap = run_sync_blocking(&app);
        eprintln!(
            "[lingxi-model-sync] startup sync finished: state={} synced={}/{} downloaded={}",
            snap.state, snap.synced_files, snap.total_files, snap.downloaded_files
        );
    });
}

#[tauri::command]
pub fn get_model_sync_status(app: AppHandle) -> ModelSyncStatus {
    let state = app.state::<ModelSyncState>();
    if let Ok(config_dir) = app.path().app_config_dir() {
        if !state.syncing.load(Ordering::Relaxed) {
            state.scan_local(&config_dir);
        }
    }
    state.snapshot()
}

#[tauri::command]
pub fn sync_models_now(app: AppHandle) -> ModelSyncStatus {
    let handle = app.clone();
    thread::spawn(move || {
        let _ = run_sync_blocking(&handle);
    });
    app.state::<ModelSyncState>().snapshot()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_both_legacy_hash_and_detailed_manifests() {
        let legacy = r#"{"version":"legacy","files":{"catb/assets/cat.bin":"abc123"}}"#;
        let parsed: RemoteManifest = serde_json::from_str(legacy).unwrap();
        assert_eq!(parsed.files["catb/assets/cat.bin"].sha256(), "abc123");
        assert_eq!(parsed.files["catb/assets/cat.bin"].bytes(), None);

        let detailed = r#"{"version":"2026-12-31","files":{"keqing.glb":{"sha256":"def456","bytes":18530160}}}"#;
        let parsed2: RemoteManifest = serde_json::from_str(detailed).unwrap();
        assert_eq!(parsed2.files["keqing.glb"].sha256(), "def456");
        assert_eq!(parsed2.files["keqing.glb"].bytes(), Some(18530160));
    }

    #[test]
    fn rejects_path_traversal_and_unsafe_paths() {
        assert!(validate_relative_path("../secret.txt").is_err());
        assert!(validate_relative_path("avatars/../../etc/passwd").is_err());
        assert!(validate_relative_path("/abs/path.glb").is_err());
        assert!(validate_relative_path("win\\path.glb").is_err());
        assert!(validate_relative_path("").is_err());
        assert_eq!(
            validate_relative_path("avatars/keqing.png").unwrap(),
            PathBuf::from("avatars/keqing.png")
        );
    }

    #[test]
    fn prioritizes_avatars_and_lightweight_assets_before_glbs() {
        let mut files = BTreeMap::new();
        files.insert(
            "yaemiko.glb".to_string(),
            ManifestFileEntry::Detailed { sha256: "a".into(), bytes: Some(13_900_000) },
        );
        files.insert(
            "keqing.glb".to_string(),
            ManifestFileEntry::Detailed { sha256: "b".into(), bytes: Some(18_500_000) },
        );
        files.insert(
            "fiber.png".to_string(),
            ManifestFileEntry::Detailed { sha256: "c".into(), bytes: Some(180_000) },
        );
        files.insert(
            "avatars/keqing.png".to_string(),
            ManifestFileEntry::Detailed { sha256: "d".into(), bytes: Some(40_000) },
        );
        let ordered = prioritize_pack_files("human-models", &files);
        let names: Vec<&str> = ordered.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(names, vec!["avatars/keqing.png", "fiber.png", "keqing.glb", "yaemiko.glb"]);
    }

    #[test]
    fn resolves_protocol_files_only_within_allowed_packs() {
        let temp = std::env::temp_dir().join(format!("lingxi-model-sync-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&temp);
        fs::create_dir_all(temp.join("human-models/avatars")).unwrap();
        fs::write(temp.join("human-models/avatars/keqing.png"), b"png").unwrap();
        fs::write(temp.join("settings.json"), b"{}").unwrap();

        let ok = resolve_protocol_file(&temp, "/human-models/avatars/keqing.png");
        assert!(ok.is_some());
        assert_eq!(ok.unwrap().1, "image/png");

        // Disallowed pack / traversal must be rejected.
        assert!(resolve_protocol_file(&temp, "/settings.json").is_none());
        assert!(resolve_protocol_file(&temp, "/human-models/../settings.json").is_none());
        assert!(resolve_protocol_file(&temp, "/human-models/%2e%2e/settings.json").is_none());

        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn list_local_pack_files_ignores_part_and_manifest_files() {
        let temp = std::env::temp_dir().join(format!("lingxi-model-list-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&temp);
        fs::create_dir_all(temp.join("avatars")).unwrap();
        fs::write(temp.join("keqing.glb"), b"glb").unwrap();
        fs::write(temp.join("furina.glb.part.123"), b"partial").unwrap();
        fs::write(temp.join("manifest.json"), b"{}").unwrap();
        fs::write(temp.join("avatars/keqing.png"), b"png").unwrap();

        let listed = list_local_pack_files(&temp);
        assert_eq!(listed, vec!["avatars/keqing.png", "keqing.glb"]);

        let _ = fs::remove_dir_all(&temp);
    }
}
