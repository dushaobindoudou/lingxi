//! 声音: the cat reading its speech bubbles aloud, and its sound settings.
//!
//! Synthesis runs the user's own `edge-tts` command (the Python package: `pipx install edge-tts`), which reads text with
//! Microsoft Edge's online voices - the cute zh-CN-YunxiaNeural by default. It is run, not reimplemented: the service
//! only answers clients carrying a rotating token, and edge-tts is where that is kept up to date - when it changes,
//! `pipx upgrade edge-tts` brings the voice back without a new 灵犀. Nothing here is required: with no edge-tts, or
//! offline, or on any failure, the companion falls back to the system voice (voice.ts).
//!
//! Every line is cached by its text and voice, so the cat's stock lines (greetings, petting) are fetched once.
//!
//! A line took ~1.7 s, a third of it Python starting and importing edge-tts for every line. So edge-tts runs as one
//! long-lived worker (its own interpreter, WORKER_PY) fed a request a line: ~1.25 s, nearly all of it the service.
//! The command line is the fallback when the worker cannot run.

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

pub const DEFAULT_VOICE: &str = "zh-CN-YunxiaNeural";
/// The voices offered in 设置 / 声音 (cute, cartoon-styled Chinese voices).
pub const KNOWN_VOICES: [&str; 2] = ["zh-CN-YunxiaNeural", "zh-CN-XiaoyiNeural"];
/// One synthesis may take this long before the companion gives up and uses the system voice.
const SYNTH_TIMEOUT: Duration = Duration::from_secs(12);
/// Longest line read aloud (characters); voice.ts trims to a sentence well before this.
const MAX_CHARS: usize = 160;
/// Cached lines kept; the oldest go first.
const CACHE_LIMIT: usize = 400;
/// How long a failed lookup for edge-tts is trusted before looking again (it may have just been installed).
const LOOKUP_RETRY: Duration = Duration::from_secs(30);

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VoiceSettings {
    /// Speech bubbles read aloud. Off until asked for: the cat shares a screen with someone working.
    #[serde(default)]
    pub enabled: bool,
    /// Meows, purring and the toy sounds.
    #[serde(default)]
    pub sfx: bool,
    /// 0..1, for speech and sounds alike.
    #[serde(default = "default_volume")]
    pub volume: f64,
    #[serde(default = "default_voice")]
    pub voice: String,
}

fn default_volume() -> f64 { 0.7 }
fn default_voice() -> String { DEFAULT_VOICE.to_string() }

impl Default for VoiceSettings {
    fn default() -> Self {
        Self { enabled: false, sfx: false, volume: default_volume(), voice: default_voice() }
    }
}

impl VoiceSettings {
    pub fn sanitized(self) -> Self {
        Self {
            enabled: self.enabled,
            sfx: self.sfx,
            volume: if self.volume.is_finite() { self.volume.clamp(0.0, 1.0) } else { default_volume() },
            voice: if KNOWN_VOICES.contains(&self.voice.as_str()) { self.voice } else { default_voice() },
        }
    }
}

/// Where edge-tts is, looked up lazily and remembered; a miss is looked up again after LOOKUP_RETRY.
static EDGE_TTS: Mutex<Option<(Option<PathBuf>, Instant)>> = Mutex::new(None);

/// The edge-tts command. An app opened from Finder does not get the shell's PATH, so the usual install places are
/// tried first (pipx / uv / pip --user / Homebrew), then the login shell is asked.
pub fn edge_tts() -> Option<PathBuf> {
    let mut cached = EDGE_TTS.lock().unwrap();
    if let Some((found, at)) = cached.as_ref() {
        if found.is_some() || at.elapsed() < LOOKUP_RETRY { return found.clone(); }
    }
    let found = locate_edge_tts();
    *cached = Some((found.clone(), Instant::now()));
    found
}

fn locate_edge_tts() -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os("LINGXI_EDGE_TTS").map(PathBuf::from) {
        return explicit.is_file().then_some(explicit);
    }
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(home) = &home {
        candidates.push(home.join(".local/bin/edge-tts"));
        if let Ok(entries) = std::fs::read_dir(home.join("Library/Python")) {
            for entry in entries.flatten() { candidates.push(entry.path().join("bin/edge-tts")); }
        }
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/edge-tts"));
    candidates.push(PathBuf::from("/usr/local/bin/edge-tts"));
    if let Some(hit) = candidates.into_iter().find(|p| p.is_file()) { return Some(hit); }
    let output = Command::new("/bin/zsh").args(["-lc", "command -v edge-tts"]).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    let path = PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    (output.status.success() && path.is_absolute() && path.is_file()).then_some(path)
}

/// The worker: one line of JSON in ({text, voice, rate, pitch, out}), one out ({ok, error}). It ends with its stdin,
/// so it goes when 灵犀 does.
const WORKER_PY: &str = r#"
import sys, json, asyncio
import edge_tts
print("ready", flush=True)
for line in sys.stdin:
    try:
        r = json.loads(line)
        asyncio.run(edge_tts.Communicate(r["text"], r["voice"], rate=r["rate"], pitch=r["pitch"]).save(r["out"]))
        reply = {"ok": True}
    except Exception as e:
        reply = {"ok": False, "error": (type(e).__name__ + ": " + str(e))[:300]}
    print(json.dumps(reply), flush=True)
"#;

struct Worker {
    child: Child,
    stdin: ChildStdin,
    replies: mpsc::Receiver<String>,
}

static WORKER: Mutex<Option<Worker>> = Mutex::new(None);

/// The Python that edge-tts runs on, from its script's `#!` line (pipx, uv and pip all write an absolute one).
fn interpreter(script: &Path) -> Option<PathBuf> {
    let real = std::fs::canonicalize(script).ok()?;
    let head = std::fs::read(&real).ok()?;
    let first = String::from_utf8_lossy(&head[..head.len().min(512)]).lines().next()?.to_string();
    let path = first.strip_prefix("#!")?.trim();
    // `/usr/bin/env python3` and the like: no telling which Python has edge-tts, so leave it to the command line
    if path.contains(char::is_whitespace) { return None; }
    let path = PathBuf::from(path);
    path.is_file().then_some(path)
}

fn spawn_worker() -> Option<Worker> {
    let python = interpreter(&edge_tts()?)?;
    let mut child = Command::new(python).args(["-u", "-c", WORKER_PY])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().ok()?;
    let stdin = child.stdin.take()?;
    let stdout = child.stdout.take()?;
    let (send, replies) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if send.send(line).is_err() { break; }
        }
    });
    if replies.recv_timeout(Duration::from_secs(5)).ok().as_deref() != Some("ready") {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }
    Some(Worker { child, stdin, replies })
}

/// Start the worker ahead of the first line (speech just turned on, or 灵犀 started with it on): the start is the slow
/// part of a first line.
pub fn warm() {
    let mut slot = WORKER.lock().unwrap();
    if slot.is_none() { *slot = spawn_worker(); }
}

/// Stop the worker (sound turned off); the next line starts it again.
pub fn shutdown() {
    if let Some(mut worker) = WORKER.lock().unwrap().take() {
        let _ = worker.child.kill();
        let _ = worker.child.wait();
    }
}

enum WorkerError {
    /// No worker could run, or it died: try the command line.
    Unavailable,
    /// The service said no; the command line would only hear the same.
    Failed(String),
}

fn via_worker(text: &str, voice: &str, rate: i32, pitch: i32, out: &Path) -> Result<(), WorkerError> {
    let mut slot = WORKER.lock().unwrap();
    if slot.is_none() { *slot = spawn_worker(); }
    let Some(worker) = slot.as_mut() else { return Err(WorkerError::Unavailable) };
    let request = serde_json::json!({
        "text": text, "voice": voice, "rate": format!("{rate:+}%"), "pitch": format!("{pitch:+}Hz"), "out": out,
    });
    let reply = writeln!(worker.stdin, "{request}").and_then(|_| worker.stdin.flush()).ok()
        .and_then(|_| worker.replies.recv_timeout(SYNTH_TIMEOUT).ok());
    let Some(reply) = reply else {
        // dead, or stuck on the network: started afresh for the next line
        if let Some(mut dead) = slot.take() { let _ = dead.child.kill(); let _ = dead.child.wait(); }
        return Err(WorkerError::Unavailable);
    };
    let reply: serde_json::Value = serde_json::from_str(&reply).map_err(|_| WorkerError::Unavailable)?;
    if reply["ok"].as_bool() == Some(true) { Ok(()) }
    else { Err(WorkerError::Failed(format!("edge-tts failed: {}", reply["error"].as_str().unwrap_or("")))) }
}

/// A stable name for a line's cache file (FNV-1a: the same text gives the same file across runs and versions).
fn cache_key(voice: &str, rate: i32, pitch: i32, text: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in format!("{voice}|{rate}|{pitch}|{text}").bytes() {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

/// Keep the cache to CACHE_LIMIT files, dropping the least recently written.
fn prune(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries.flatten()
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    if files.len() <= CACHE_LIMIT { return; }
    files.sort();
    for (_, path) in files.iter().take(files.len() - CACHE_LIMIT) { let _ = std::fs::remove_file(path); }
}

/// The line as MP3 (base64), from the cache or from edge-tts. `rate` is a percentage and `pitch` Hz, each -50..50.
pub fn synthesize(cache_dir: &Path, text: &str, voice: &str, rate: i32, pitch: i32) -> Result<String, String> {
    let text: String = text.trim().chars().take(MAX_CHARS).collect();
    if text.is_empty() { return Err("nothing to say".into()); }
    let voice = if KNOWN_VOICES.contains(&voice) { voice } else { DEFAULT_VOICE };
    let (rate, pitch) = (rate.clamp(-50, 50), pitch.clamp(-50, 50));
    let file = cache_dir.join(format!("{}.mp3", cache_key(voice, rate, pitch, &text)));
    if let Ok(bytes) = std::fs::read(&file) {
        if !bytes.is_empty() { return Ok(base64::engine::general_purpose::STANDARD.encode(bytes)); }
    }
    let command = edge_tts().ok_or("edge-tts is not installed (uv tool install edge-tts)")?;
    std::fs::create_dir_all(cache_dir).map_err(|e| e.to_string())?;
    let partial = file.with_extension("part.mp3");
    match via_worker(&text, voice, rate, pitch, &partial) {
        Ok(()) => return finish(cache_dir, &file, &partial),
        Err(WorkerError::Failed(why)) => { let _ = std::fs::remove_file(&partial); return Err(why); }
        Err(WorkerError::Unavailable) => {}
    }
    // Arguments, never a shell: the text is whatever an agent asked the cat to say.
    let mut child = Command::new(&command)
        .arg("--voice").arg(voice)
        .arg(format!("--rate={rate:+}%"))
        .arg(format!("--pitch={pitch:+}Hz"))
        .arg("--text").arg(&text)
        .arg("--write-media").arg(&partial)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped())
        .spawn().map_err(|e| format!("edge-tts did not start: {e}"))?;
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? { break status; }
        if started.elapsed() > SYNTH_TIMEOUT {
            let _ = child.kill();
            let _ = child.wait();
            let _ = std::fs::remove_file(&partial);
            return Err("edge-tts timed out".into());
        }
        std::thread::sleep(Duration::from_millis(40));
    };
    if !status.success() {
        let mut detail = String::new();
        if let Some(mut stderr) = child.stderr.take() { let _ = std::io::Read::read_to_string(&mut stderr, &mut detail); }
        let _ = std::fs::remove_file(&partial);
        let last = detail.lines().filter(|l| !l.trim().is_empty()).last().unwrap_or("").chars().take(200).collect::<String>();
        return Err(format!("edge-tts failed: {last}"));
    }
    finish(cache_dir, &file, &partial)
}

/// A line written to `partial`: kept in the cache, and returned.
fn finish(cache_dir: &Path, file: &Path, partial: &Path) -> Result<String, String> {
    let bytes = std::fs::read(partial).map_err(|e| e.to_string())?;
    if bytes.is_empty() { let _ = std::fs::remove_file(partial); return Err("edge-tts produced no audio".into()); }
    let _ = std::fs::rename(partial, file);
    prune(cache_dir);
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_from_an_older_file_or_a_bad_edit_fall_back_per_field() {
        let old: VoiceSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(old, VoiceSettings::default());
        assert!(!old.enabled && !old.sfx, "sound stays off until asked for");
        let bad = VoiceSettings { enabled: true, sfx: true, volume: 7.0, voice: "en-US-Nobody".into() }.sanitized();
        assert_eq!(bad.volume, 1.0);
        assert_eq!(bad.voice, DEFAULT_VOICE);
        assert!(VoiceSettings { volume: f64::NAN, ..VoiceSettings::default() }.sanitized().volume.is_finite());
    }

    #[test]
    fn a_line_has_one_cache_file_for_its_voice_and_delivery() {
        let a = cache_key("v", 0, 10, "喵～");
        assert_eq!(a, cache_key("v", 0, 10, "喵～"));
        assert_ne!(a, cache_key("v", 0, 11, "喵～"));
        assert_ne!(a, cache_key("w", 0, 10, "喵～"));
        assert_eq!(a.len(), 16);
    }

    /// Online, and needs edge-tts installed: `cargo test -- --ignored worker --nocapture`.
    #[test]
    #[ignore]
    fn the_worker_reads_lines_aloud_and_stays_up_between_them() {
        let dir = std::env::temp_dir().join(format!("lingxi-voice-worker-{}", std::process::id()));
        let started = Instant::now();
        warm();
        eprintln!("worker up: {:.2}s", started.elapsed().as_secs_f64());
        for (i, line) in ["这一轮搞定啦！", "测试全部通过啦～", "有个权限要你点一下哦。"].iter().enumerate() {
            let started = Instant::now();
            let audio = synthesize(&dir, line, DEFAULT_VOICE, 5, 8).expect("edge-tts reads the line");
            eprintln!("line {i}: {:.2}s, {} bytes (base64)", started.elapsed().as_secs_f64(), audio.len());
            assert!(audio.len() > 1000);
        }
        assert!(WORKER.lock().unwrap().is_some(), "the worker is kept between lines");
        shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_cached_line_is_served_without_running_anything() {
        let dir = std::env::temp_dir().join(format!("lingxi-voice-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{}.mp3", cache_key(DEFAULT_VOICE, 0, 0, "你好"))), b"ID3").unwrap();
        assert_eq!(synthesize(&dir, " 你好 ", DEFAULT_VOICE, 0, 0).unwrap(), "SUQz");
        assert!(synthesize(&dir, "   ", DEFAULT_VOICE, 0, 0).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
