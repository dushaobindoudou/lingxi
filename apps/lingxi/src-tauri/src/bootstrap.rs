// Automatic startup bootstrap:
// 1. Extract the self-contained zero-dependency MCP server + launcher into app_config_dir
//    so standalone .app installs never depend on a git checkout.
// 2. Check and auto-install global skills (~/.agents/skills plus every detected AI host's
//    global skills directory) without overwriting user-edited skills or live git symlinks.
// 3. Safely configure MCP (and non-conflicting hooks) for every detected AI host so at least
//    one user agent is ready to invoke Lingxi immediately.
// 4. Spawn the bundled MCP server for a real JSON-RPC initialize + tools/list + live bridge
//    round-trip self-check, and expose the report to the management UI & HTTP bridge.

use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

const SKILL_STAMP: &str = ".lingxi-installed";

// --- Embedded MCP server modules (zero runtime dependencies beyond node >= 22) ---
const MCP_FILES: [(&str, &str); 6] = [
    ("index.mjs", include_str!("../../../../packages/mcp-server/src/index.mjs")),
    ("tools.mjs", include_str!("../../../../packages/mcp-server/src/tools.mjs")),
    ("bridge.mjs", include_str!("../../../../packages/mcp-server/src/bridge.mjs")),
    ("launch.mjs", include_str!("../../../../packages/mcp-server/src/launch.mjs")),
    ("version.mjs", include_str!("../../../../packages/mcp-server/src/version.mjs")),
    ("catalogue.mjs", include_str!("../../../../packages/mcp-server/src/catalogue.mjs")),
];

// --- Embedded shared skills ---
const SKILL_LINGXI: &str = include_str!("../../../../integrations/skills/lingxi/SKILL.md");
const SKILL_HEALTH: &str = include_str!("../../../../integrations/skills/lingxi-health/SKILL.md");
const SKILL_HEALTH_PLAN: &str = include_str!("../../../../integrations/skills/lingxi-health/assets/plan.json");
const SKILL_HEALTH_GUIDE: &str = include_str!("../../../../integrations/skills/lingxi-health/references/planning-guide.md");
const SKILL_AUTHORING: &str = include_str!("../../../../integrations/skills/lingxi-authoring/SKILL.md");
const SKILL_LINES: &str = include_str!("../../../../integrations/skills/lingxi-lines/SKILL.md");
const SKILL_LINES_DEFAULTS: &str = include_str!("../../../../integrations/skills/lingxi-lines/assets/lines.json");
const SKILL_DANCE: &str = include_str!("../../../../integrations/skills/lingxi-dance/SKILL.md");
const SKILL_DANCE_AGENT: &str = include_str!("../../../../integrations/skills/lingxi-dance/agents/openai.yaml");

// --- Embedded host-layer skills ---
const SKILL_CLAUDE: &str = include_str!("../../../../integrations/hosts/claude/skills/lingxi-claude/SKILL.md");
const SKILL_CODEX: &str = include_str!("../../../../integrations/hosts/codex/skills/lingxi-codex/SKILL.md");
const SKILL_WORKBUDDY: &str = include_str!("../../../../integrations/hosts/workbuddy/skills/lingxi-workbuddy/SKILL.md");
const SKILL_AGY: &str = include_str!("../../../../integrations/hosts/agy/plugin/skills/lingxi-agy/SKILL.md");
const SKILL_DOUBAO: &str = include_str!("../../../../integrations/hosts/doubao/skills/lingxi-doubao/SKILL.md");
const SKILL_HERMES: &str = include_str!("../../../../integrations/hosts/hermes/skills/lingxi-hermes/SKILL.md");
const SKILL_DSH: &str = include_str!("../../../../integrations/hosts/dsh/skills/lingxi-dsh/SKILL.md");

// --- Embedded host plugins (standalone .app init never depends on a repo checkout) ---
const HERMES_PLUGIN_FILES: [(&str, &str); 3] = [
    ("plugin.yaml", include_str!("../../../../integrations/hosts/hermes/plugin/plugin.yaml")),
    ("__init__.py", include_str!("../../../../integrations/hosts/hermes/plugin/__init__.py")),
    ("tools.py", include_str!("../../../../integrations/hosts/hermes/plugin/tools.py")),
];
const DSH_PLUGIN_FILES: [(&str, &str); 5] = [
    ("package.json", include_str!("../../../../integrations/hosts/dsh/plugin/package.json")),
    ("cordis.patch.yml", include_str!("../../../../integrations/hosts/dsh/plugin/cordis.patch.yml")),
    ("lib/index.js", include_str!("../../../../integrations/hosts/dsh/plugin/lib/index.js")),
    ("scripts/install-app.sh", include_str!("../../../../integrations/hosts/dsh/plugin/scripts/install-app.sh")),
    ("scripts/lib.sh", include_str!("../../../../integrations/hosts/dsh/plugin/scripts/lib.sh")),
];
const CURSOR_PLUGIN_FILES: [(&str, &str); 23] = [
    (".cursor-plugin/plugin.json", include_str!("../../../../integrations/hosts/cursor/plugin/.cursor-plugin/plugin.json")),
    ("rules/lingxi.mdc", include_str!("../../../../integrations/hosts/cursor/plugin/rules/lingxi.mdc")),
    ("hooks/hooks.json", include_str!("../../../../integrations/hosts/cursor/plugin/hooks/hooks.json")),
    ("hooks/lingxi-cursor.sh", include_str!("../../../../integrations/hosts/cursor/plugin/hooks/lingxi-cursor.sh")),
    ("mcp.json", include_str!("../../../../integrations/hosts/cursor/plugin/mcp.json")),
    ("bin/lingxi-emit.mjs", include_str!("../../../../integrations/hosts/cursor/plugin/bin/lingxi-emit.mjs")),
    ("assets/cursor-mark.svg", include_str!("../../../../integrations/hosts/cursor/plugin/assets/cursor-mark.svg")),
    ("mcp/index.mjs", include_str!("../../../../integrations/hosts/cursor/plugin/mcp/index.mjs")),
    ("mcp/tools.mjs", include_str!("../../../../integrations/hosts/cursor/plugin/mcp/tools.mjs")),
    ("mcp/bridge.mjs", include_str!("../../../../integrations/hosts/cursor/plugin/mcp/bridge.mjs")),
    ("mcp/launch.mjs", include_str!("../../../../integrations/hosts/cursor/plugin/mcp/launch.mjs")),
    ("mcp/version.mjs", include_str!("../../../../integrations/hosts/cursor/plugin/mcp/version.mjs")),
    ("mcp/catalogue.mjs", include_str!("../../../../integrations/hosts/cursor/plugin/mcp/catalogue.mjs")),
    ("skills/lingxi/SKILL.md", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi/SKILL.md")),
    ("skills/lingxi-authoring/SKILL.md", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi-authoring/SKILL.md")),
    ("skills/lingxi-health/SKILL.md", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi-health/SKILL.md")),
    ("skills/lingxi-health/assets/plan.json", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi-health/assets/plan.json")),
    ("skills/lingxi-health/references/planning-guide.md", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi-health/references/planning-guide.md")),
    ("skills/lingxi-lines/SKILL.md", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi-lines/SKILL.md")),
    ("skills/lingxi-lines/assets/lines.json", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi-lines/assets/lines.json")),
    ("skills/lingxi-dance/SKILL.md", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi-dance/SKILL.md")),
    ("skills/lingxi-dance/agents/openai.yaml", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi-dance/agents/openai.yaml")),
    ("skills/lingxi-cursor/SKILL.md", include_str!("../../../../integrations/hosts/cursor/plugin/skills/lingxi-cursor/SKILL.md")),
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostBootstrapReport {
    pub id: String,
    pub name: String,
    pub detected: bool,
    pub skills_installed: bool,
    pub skills_installed_now: Vec<String>,
    pub mcp_configured: bool,
    pub mcp_configured_now: bool,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapReport {
    pub checked_at: u64,
    pub global_skills_dir: String,
    pub global_skills_installed: Vec<String>,
    pub cli_path: Option<String>,
    pub mcp_script_path: Option<String>,
    pub mcp_launcher_path: Option<String>,
    pub node_path: Option<String>,
    pub mcp_ready: bool,
    pub mcp_bridge_verified: bool,
    pub mcp_tool_count: usize,
    pub mcp_error: Option<String>,
    pub hosts: Vec<HostBootstrapReport>,
    pub detected_host_count: usize,
    pub configured_host_count: usize,
    pub at_least_one_agent_ready: bool,
    pub complete: bool,
    pub missing_hosts: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Default)]
pub struct BootstrapState {
    pub latest: Mutex<BootstrapReport>,
}

#[cfg(unix)]
fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755));
}

#[cfg(not(unix))]
fn make_executable(_path: &Path) {}

/// Find a usable Node.js binary even when launched from Finder/LaunchServices (where PATH lacks Homebrew/nvm).
pub fn find_node_binary() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            candidates.push(dir.join("node"));
        }
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/node"));
    candidates.push(PathBuf::from("/usr/local/bin/node"));
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        candidates.push(home.join(".volta/bin/node"));
        candidates.push(home.join(".asdf/shims/node"));
        candidates.push(home.join(".local/bin/node"));
        // Pick the newest installed nvm node version if present.
        let nvm_dir = home.join(".nvm/versions/node");
        if let Ok(entries) = std::fs::read_dir(&nvm_dir) {
            let mut versions: Vec<PathBuf> = entries
                .filter_map(|e| e.ok())
                .map(|e| e.path().join("bin/node"))
                .filter(|p| p.is_file())
                .collect();
            versions.sort();
            versions.reverse();
            candidates.extend(versions);
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn has_host_footprint(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|e| {
        let name = e.file_name();
        let s = name.to_string_lossy();
        s != "skills" && s != ".DS_Store"
    })
}

fn find_command_in_common_paths(name: &str, home: &Path) -> bool {
    if let Ok(path_var) = std::env::var("PATH") {
        if std::env::split_paths(&path_var).any(|d| d.join(name).is_file()) {
            return true;
        }
    }
    [
        PathBuf::from("/opt/homebrew/bin").join(name),
        PathBuf::from("/usr/local/bin").join(name),
        home.join(".local/bin").join(name),
        home.join(".npm-global/bin").join(name),
    ]
    .iter()
    .any(|p| p.is_file())
}

/// Write a single managed file using `.lingxi-installed` stamp semantics so user edits and live symlinks are preserved.
/// Returns `Ok(true)` if the file was created/upgraded, `Ok(false)` if already up-to-date or symlinked.
fn install_managed_file(target: &Path, stamp: &Path, content: &str) -> Result<bool, String> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建 {}：{e}", parent.display()))?;
    }
    if target.exists() {
        let current = std::fs::read_to_string(target)
            .map_err(|e| format!("无法读取 {}：{e}", target.display()))?;
        if current == content {
            if !stamp.exists() {
                let _ = std::fs::write(stamp, content);
            }
            return Ok(false);
        }
        let ours = std::fs::read_to_string(stamp).is_ok_and(|written| written == current);
        if !ours {
            return Err(format!("{} 包含自定义改动，已保留原文件", target.display()));
        }
    }
    std::fs::write(target, content).map_err(|e| format!("无法写入 {}：{e}", target.display()))?;
    let _ = std::fs::write(stamp, content);
    Ok(true)
}

/// Install a skill directory (SKILL.md plus optional auxiliary files) non-destructively.
fn install_skill_bundle(
    root: &Path,
    skill_name: &str,
    skill_md: &str,
    extras: &[(&str, &str)],
) -> Result<bool, String> {
    let dir = root.join(skill_name);
    if dir.is_symlink() {
        if dir.join("SKILL.md").is_file() {
            // Live symlink (e.g. git checkout install-skills.sh) — keep as-is.
            return Ok(false);
        }
        std::fs::remove_file(&dir).map_err(|e| format!("无法移除失效链接 {}：{e}", dir.display()))?;
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建 {}：{e}", dir.display()))?;
    let mut changed = install_managed_file(&dir.join("SKILL.md"), &dir.join(SKILL_STAMP), skill_md)?;
    for (rel, body) in extras {
        let file = dir.join(rel);
        let stamp = dir.join(format!(".lingxi-installed-{}", rel.replace('/', "_")));
        if install_managed_file(&file, &stamp, body)? {
            changed = true;
        }
    }
    Ok(changed)
}

fn install_core_skills_into(skills_root: &Path, host_layer: Option<(&str, &str)>) -> (Vec<String>, Vec<String>) {
    let mut installed_now = Vec::new();
    let mut warnings = Vec::new();

    let bundles: Vec<(&str, &str, Vec<(&str, &str)>)> = vec![
        ("lingxi", SKILL_LINGXI, vec![]),
        (
            "lingxi-health",
            SKILL_HEALTH,
            vec![
                ("assets/plan.json", SKILL_HEALTH_PLAN),
                ("references/planning-guide.md", SKILL_HEALTH_GUIDE),
            ],
        ),
        ("lingxi-authoring", SKILL_AUTHORING, vec![]),
        ("lingxi-lines", SKILL_LINES, vec![("assets/lines.json", SKILL_LINES_DEFAULTS)]),
        ("lingxi-dance", SKILL_DANCE, vec![("agents/openai.yaml", SKILL_DANCE_AGENT)]),
    ];

    for (name, md, extras) in bundles {
        match install_skill_bundle(skills_root, name, md, &extras) {
            Ok(true) => installed_now.push(name.to_string()),
            Ok(false) => {}
            Err(err) => warnings.push(err),
        }
    }
    if let Some((name, md)) = host_layer {
        match install_skill_bundle(skills_root, name, md, &[]) {
            Ok(true) => installed_now.push(name.to_string()),
            Ok(false) => {}
            Err(err) => warnings.push(err),
        }
    }
    (installed_now, warnings)
}

fn skills_present_in(skills_root: &Path, names: &[&str]) -> bool {
    names.iter().all(|name| skills_root.join(name).join("SKILL.md").is_file())
}

/// Write bundled MCP server JS modules + a PATH-resilient `bin/lingxi-mcp` launcher script.
pub fn extract_bundled_mcp(app_config_dir: &Path, node_hint: Option<&Path>) -> Result<(PathBuf, PathBuf), String> {
    let mcp_dir = app_config_dir.join("mcp");
    std::fs::create_dir_all(&mcp_dir).map_err(|e| format!("无法创建 {}：{e}", mcp_dir.display()))?;
    for (name, content) in MCP_FILES {
        let target = mcp_dir.join(name);
        let needs_write = std::fs::read_to_string(&target).map(|cur| cur != content).unwrap_or(true);
        if needs_write {
            std::fs::write(&target, content)
                .map_err(|e| format!("无法写入 {}：{e}", target.display()))?;
        }
    }
    let index_path = mcp_dir.join("index.mjs");
    make_executable(&index_path);

    let bin_dir = app_config_dir.join("bin");
    std::fs::create_dir_all(&bin_dir).map_err(|e| format!("无法创建 {}：{e}", bin_dir.display()))?;
    let launcher_path = bin_dir.join("lingxi-mcp");
    let node_hint_str = node_hint
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    let launcher_script = format!(
        "#!/usr/bin/env bash\n\
         # Auto-generated by 灵犀 desktop app. Runs the bundled zero-dependency MCP server.\n\
         set -euo pipefail\n\
         SCRIPT=\"{script}\"\n\
         find_node() {{\n\
           if [ -n \"${{LINGXI_NODE:-}}\" ] && [ -x \"${{LINGXI_NODE}}\" ]; then printf '%s' \"$LINGXI_NODE\"; return 0; fi\n\
           if command -v node >/dev/null 2>&1; then command -v node; return 0; fi\n\
           for cand in \"{hint}\" /opt/homebrew/bin/node /usr/local/bin/node \"$HOME/.volta/bin/node\" \"$HOME/.asdf/shims/node\"; do\n\
             [ -n \"$cand\" ] && [ -x \"$cand\" ] && {{ printf '%s' \"$cand\"; return 0; }}\n\
           done\n\
           if [ -d \"$HOME/.nvm/versions/node\" ]; then\n\
             local nvm_node\n\
             nvm_node=\"$(ls -1d \"$HOME/.nvm/versions/node\"/*/bin/node 2>/dev/null | sort -V | tail -n 1 || true)\"\n\
             [ -n \"$nvm_node\" ] && [ -x \"$nvm_node\" ] && {{ printf '%s' \"$nvm_node\"; return 0; }}\n\
           fi\n\
           return 1\n\
         }}\n\
         NODE_BIN=\"$(find_node || true)\"\n\
         if [ -z \"$NODE_BIN\" ]; then\n\
           echo 'lingxi-mcp: Node.js (>=22) not found in PATH, Homebrew, or nvm.' >&2\n\
           exit 127\n\
         fi\n\
         exec \"$NODE_BIN\" \"$SCRIPT\" \"$@\"\n",
        script = index_path.display().to_string().replace('"', "\\\""),
        hint = node_hint_str.replace('"', "\\\""),
    );
    let needs_launcher = std::fs::read_to_string(&launcher_path)
        .map(|cur| cur != launcher_script)
        .unwrap_or(true);
    if needs_launcher {
        std::fs::write(&launcher_path, launcher_script)
            .map_err(|e| format!("无法写入 {}：{e}", launcher_path.display()))?;
    }
    make_executable(&launcher_path);
    Ok((index_path, launcher_path))
}

/// Safely add a symlink in `~/.local/bin/<name>` if missing or already pointing into our app config dir.
#[cfg(unix)]
fn ensure_local_bin_link(home: &Path, name: &str, target: &Path, app_config_dir: &Path) {
    if !target.is_file() {
        return;
    }
    let bin_dir = home.join(".local/bin");
    if std::fs::create_dir_all(&bin_dir).is_err() {
        return;
    }
    let link = bin_dir.join(name);
    if link.is_symlink() {
        if let Ok(existing) = std::fs::read_link(&link) {
            if existing == target {
                return;
            }
            if existing.starts_with(app_config_dir) || !existing.exists() {
                let _ = std::fs::remove_file(&link);
            } else {
                return;
            }
        }
    } else if link.exists() {
        return;
    }
    let _ = std::os::unix::fs::symlink(target, &link);
}

#[cfg(not(unix))]
fn ensure_local_bin_link(_home: &Path, _name: &str, _target: &Path, _app_config_dir: &Path) {}

/// Merge `mcpServers.lingxi` into a JSON config file without clobbering existing servers or keys.
/// Returns `Ok(true)` if newly added, `Ok(false)` if `lingxi` was already present.
fn ensure_json_mcp_entry(
    path: &Path,
    launcher: &Path,
    env_pairs: Option<&[(&str, &str)]>,
) -> Result<bool, String> {
    let mut root = if path.exists() {
        let body = std::fs::read_to_string(path)
            .map_err(|e| format!("读取 {} 失败：{e}", path.display()))?;
        if body.trim().is_empty() {
            serde_json::json!({})
        } else {
            serde_json::from_str::<serde_json::Value>(&body)
                .map_err(|e| format!("{} 不是合法 JSON：{e}", path.display()))?
        }
    } else {
        serde_json::json!({})
    };

    let obj = root
        .as_object_mut()
        .ok_or_else(|| format!("{} 顶层不是 JSON 对象", path.display()))?;
    let servers = obj
        .entry("mcpServers")
        .or_insert_with(|| serde_json::json!({}));
    let servers_obj = servers
        .as_object_mut()
        .ok_or_else(|| format!("{} 中 mcpServers 不是对象", path.display()))?;

    if servers_obj.contains_key("lingxi") {
        return Ok(false);
    }

    let mut entry = serde_json::json!({
        "command": launcher.display().to_string(),
        "args": [],
    });
    if let Some(pairs) = env_pairs {
        let mut env_map = serde_json::Map::new();
        for (k, v) in pairs {
            env_map.insert((*k).to_string(), serde_json::Value::String((*v).to_string()));
        }
        entry["env"] = serde_json::Value::Object(env_map);
    }
    servers_obj.insert("lingxi".to_string(), entry);

    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建 {}：{e}", parent.display()))?;
    }
    if path.exists() {
        let _ = std::fs::copy(path, path.with_extension("json.lingxi-backup"));
    }
    let serialized = serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.lingxi-tmp");
    std::fs::write(&tmp, format!("{serialized}\n"))
        .map_err(|e| format!("写入 {} 失败：{e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("替换 {} 失败：{e}", path.display()))?;
    Ok(true)
}

fn cursor_plugin_ready(plugin_dir: &Path) -> bool {
    plugin_dir.join(".cursor-plugin/plugin.json").is_file()
        && plugin_dir.join("rules/lingxi.mdc").is_file()
        && plugin_dir.join("hooks/hooks.json").is_file()
        && plugin_dir.join("hooks/lingxi-cursor.sh").is_file()
        && plugin_dir.join("mcp.json").is_file()
        && plugin_dir.join("bin/lingxi-emit.mjs").is_file()
        && skills_present_in(
            &plugin_dir.join("skills"),
            &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-cursor"],
        )
}

/// Install the native Cursor plugin into `~/.cursor/plugins/local/lingxi/`.
/// Returns `(ready, changed)`. Cursor loads rules, skills, hooks and MCP from here.
fn install_cursor_plugin(home: &Path) -> Result<(bool, bool), String> {
    let plugin_dir = home.join(".cursor/plugins/local/lingxi");
    let changed = write_embedded_plugin(&plugin_dir, &CURSOR_PLUGIN_FILES)?;
    Ok((cursor_plugin_ready(&plugin_dir), changed))
}

/// Drop the old loose Cursor integration (skills under `~/.cursor/skills`, `mcpServers.lingxi`
/// in `~/.cursor/mcp.json`, the old hook link). Anything the user edited or another tool owns
/// stays. The native plugin replaces all of it.
fn cleanup_legacy_cursor_loose(home: &Path) {
    let mcp_path = home.join(".cursor/mcp.json");
    if let Ok(body) = std::fs::read_to_string(&mcp_path) {
        if let Ok(mut root) = serde_json::from_str::<serde_json::Value>(&body) {
            let ours = root
                .pointer("/mcpServers/lingxi")
                .map(|entry| {
                    let args = entry.get("args").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                    let old_args = args.iter().any(|a| {
                        a.as_str().is_some_and(|s| s.contains("mcp-server") || s.contains("lingxi-mcp"))
                    });
                    let old_cmd = entry
                        .get("command")
                        .and_then(|v| v.as_str())
                        .is_some_and(|s| s.contains("lingxi-mcp"));
                    let cursor_env = entry.pointer("/env/LINGXI_AGENT").and_then(|v| v.as_str()) == Some("cursor");
                    old_args || old_cmd || cursor_env
                })
                .unwrap_or(false);
            if ours {
                if let Some(obj) = root.as_object_mut() {
                    if let Some(servers) = obj.get_mut("mcpServers").and_then(|v| v.as_object_mut()) {
                        servers.remove("lingxi");
                        if servers.is_empty() {
                            obj.remove("mcpServers");
                        }
                    }
                    if let Ok(serialized) = serde_json::to_string_pretty(&root) {
                        let _ = std::fs::write(&mcp_path, format!("{serialized}\n"));
                    }
                }
            }
        }
    }

    let skills_dir = home.join(".cursor/skills");
    for name in ["lingxi", "lingxi-authoring", "lingxi-health", "lingxi-lines", "lingxi-dance", "lingxi-cursor"] {
        let dir = skills_dir.join(name);
        if dir.is_symlink() {
            let _ = std::fs::remove_file(&dir);
        } else if dir.is_dir() {
            let stamp = std::fs::read_to_string(dir.join(SKILL_STAMP));
            let md = std::fs::read_to_string(dir.join("SKILL.md"));
            if stamp.ok().zip(md.ok()).is_some_and(|(a, b)| a == b) {
                let _ = std::fs::remove_dir_all(&dir);
            }
        }
    }

    let hook = home.join(".cursor/hooks/lingxi-cursor.sh");
    let legacy_hook = hook.is_symlink()
        || (hook.is_file()
            && std::fs::read_to_string(&hook)
                .map(|s| s.contains("lingxi-emit") || s.contains("LINGXI_AGENT"))
                .unwrap_or(false));
    if legacy_hook {
        let _ = std::fs::remove_file(&hook);
    }
}

/// Merge `[mcp_servers.lingxi]` into `~/.codex/config.toml` using `toml_edit` so user comments survive.
fn ensure_codex_mcp_entry(path: &Path, launcher: &Path) -> Result<bool, String> {
    let text = if path.exists() {
        std::fs::read_to_string(path).map_err(|e| format!("读取 {} 失败：{e}", path.display()))?
    } else {
        String::new()
    };
    let mut doc = text
        .parse::<toml_edit::DocumentMut>()
        .map_err(|e| format!("{} 不是合法 TOML：{e}", path.display()))?;

    let already = doc
        .get("mcp_servers")
        .and_then(|t| t.as_table_like())
        .is_some_and(|t| t.contains_key("lingxi"));
    if already {
        return Ok(false);
    }

    if doc.get("mcp_servers").is_none() {
        let mut servers = toml_edit::Table::new();
        servers.set_implicit(true);
        doc["mcp_servers"] = toml_edit::Item::Table(servers);
    }
    let servers_tbl = doc
        .get_mut("mcp_servers")
        .and_then(|t| t.as_table_mut())
        .ok_or_else(|| "mcp_servers 不是 TOML 表".to_string())?;

    let mut lingxi_tbl = toml_edit::Table::new();
    lingxi_tbl["command"] = toml_edit::value(launcher.display().to_string());
    lingxi_tbl["args"] = toml_edit::Item::Value(toml_edit::Value::Array(toml_edit::Array::new()));
    let mut env_tbl = toml_edit::InlineTable::new();
    env_tbl.insert("LINGXI_AGENT", toml_edit::Value::from("codex"));
    env_tbl.insert("LINGXI_AGENT_NAME", toml_edit::Value::from("Codex"));
    lingxi_tbl["env"] = toml_edit::Item::Value(toml_edit::Value::InlineTable(env_tbl));
    servers_tbl.insert("lingxi", toml_edit::Item::Table(lingxi_tbl));

    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建 {}：{e}", parent.display()))?;
    }
    if path.exists() {
        let _ = std::fs::copy(path, path.with_extension("toml.lingxi-backup"));
    }
    std::fs::write(path, doc.to_string()).map_err(|e| format!("写入 {} 失败：{e}", path.display()))?;
    Ok(true)
}

/// Write universal `~/.lingxi/mcp-config.json` & `~/.lingxi/paths.json` for any third-party MCP client.
fn write_universal_lingxi_files(
    home: &Path,
    cli_path: Option<&Path>,
    mcp_script: &Path,
    mcp_launcher: &Path,
    node_path: Option<&Path>,
) {
    let dir = home.join(".lingxi");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let paths_doc = serde_json::json!({
        "cli": cli_path.map(|p| p.display().to_string()),
        "mcpScript": mcp_script.display().to_string(),
        "mcpLauncher": mcp_launcher.display().to_string(),
        "node": node_path.map(|p| p.display().to_string()),
    });
    let _ = std::fs::write(
        dir.join("paths.json"),
        format!("{}\n", serde_json::to_string_pretty(&paths_doc).unwrap_or_default()),
    );
    let mcp_snippet = serde_json::json!({
        "mcpServers": {
            "lingxi": {
                "command": mcp_launcher.display().to_string(),
                "args": []
            }
        }
    });
    let _ = std::fs::write(
        dir.join("mcp-config.json"),
        format!("{}\n", serde_json::to_string_pretty(&mcp_snippet).unwrap_or_default()),
    );
    // Ensure a default ~/.lingxi/agent.json exists if missing so hash-gated hosts (WorkBuddy) have a clean identity.
    let agent_file = dir.join("agent.json");
    if !agent_file.exists() {
        let default_agent = serde_json::json!({
            "id": "lingxi-agent",
            "name": "AI Agent",
            "badge": "AI",
            "color": "#5B7CFA"
        });
        let _ = std::fs::write(
            agent_file,
            format!("{}\n", serde_json::to_string_pretty(&default_agent).unwrap_or_default()),
        );
    }
}

/// Spawn the bundled MCP server and run a real JSON-RPC initialize + tools/list + live bridge call
/// to guarantee the MCP server actually boots and can reach the running Lingxi bridge.
pub fn verify_mcp_server(
    launcher: &Path,
    node_hint: Option<&Path>,
    verify_live_bridge: bool,
) -> (bool, bool, usize, Option<String>) {
    let mut cmd = Command::new(launcher);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("LINGXI_AUTOSTART", "0")
        .env("LINGXI_MCP_LOG", "0")
        .env("LINGXI_AGENT", "lingxi-selfcheck");
    if let Some(node) = node_hint {
        cmd.env("LINGXI_NODE", node);
    }

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => return (false, false, 0, Some(format!("无法启动 MCP 服务：{err}"))),
    };

    if let Some(mut stdin) = child.stdin.take() {
        let mut frames = String::from(
            "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"lingxi-startup-check\",\"version\":\"2.1.0\"}}}\n\
             {\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}\n",
        );
        if verify_live_bridge {
            frames.push_str(
                "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"lingxi_wellness\",\"arguments\":{}}}\n",
            );
        }
        let _ = stdin.write_all(frames.as_bytes());
        drop(stdin);
    }

    let output = match child.wait_with_output() {
        Ok(out) => out,
        Err(err) => return (false, false, 0, Some(format!("等待 MCP 自检失败：{err}"))),
    };

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    let mut init_ok = false;
    let mut tool_count = 0usize;
    let mut bridge_ok = false;

    for line in stdout.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let Ok(frame) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        match frame.get("id").and_then(|v| v.as_i64()) {
            Some(1) => {
                init_ok = frame
                    .pointer("/result/serverInfo/name")
                    .and_then(|v| v.as_str())
                    == Some("lingxi");
            }
            Some(2) => {
                tool_count = frame
                    .pointer("/result/tools")
                    .and_then(|v| v.as_array())
                    .map(|a| a.len())
                    .unwrap_or(0);
            }
            Some(3) => {
                bridge_ok = frame.get("result").is_some()
                    && frame.pointer("/result/isError").and_then(|v| v.as_bool()) != Some(true);
            }
            _ => {}
        }
    }

    let mcp_ready = init_ok && tool_count > 0;
    let err = if mcp_ready {
        if verify_live_bridge && !bridge_ok {
            Some("MCP 握手成功，但桥接试调尚未连通".to_string())
        } else {
            None
        }
    } else if !stderr.is_empty() {
        Some(stderr)
    } else {
        Some("MCP 服务未返回有效的 initialize/tools/list 响应".to_string())
    };
    (mcp_ready, bridge_ok, tool_count, err)
}

fn write_embedded_plugin(root: &Path, files: &[(&str, &str)]) -> Result<bool, String> {
    let mut changed = false;
    for (rel, body) in files {
        let target = root.join(rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("无法创建 {}：{e}", parent.display()))?;
        }
        let same = target.is_file()
            && std::fs::read_to_string(&target).map(|cur| cur == *body).unwrap_or(false);
        if !same {
            std::fs::write(&target, body)
                .map_err(|e| format!("无法写入 {}：{e}", target.display()))?;
            changed = true;
        }
        if rel.ends_with(".sh") {
            make_executable(&target);
        }
    }
    Ok(changed)
}

fn replace_with_symlink(target: &Path, source: &Path) -> Result<bool, String> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("无法创建 {}：{e}", parent.display()))?;
    }
    if target.is_symlink() {
        if std::fs::read_link(target).ok().as_deref() == Some(source) && source.exists() {
            return Ok(false);
        }
        std::fs::remove_file(target).map_err(|e| format!("无法更新链接 {}：{e}", target.display()))?;
    } else if target.exists() {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let backup = target.with_file_name(format!(
            "{}.bak-lingxi-bootstrap-{ts}",
            target.file_name().and_then(|n| n.to_str()).unwrap_or("old")
        ));
        std::fs::rename(target, &backup)
            .map_err(|e| format!("无法备份 {}：{e}", target.display()))?;
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(source, target)
        .map_err(|e| format!("无法创建链接 {}：{e}", target.display()))?;
    Ok(true)
}

fn enable_hermes_plugin_in_config(config_path: &Path) -> Result<bool, String> {
    let text = match std::fs::read_to_string(config_path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if let Some(parent) = config_path.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|err| format!("无法创建 {}：{err}", parent.display()))?;
            }
            std::fs::write(config_path, "plugins:\n  enabled:\n  - lingxi\n")
                .map_err(|err| format!("无法写入 {}：{err}", config_path.display()))?;
            return Ok(true);
        }
        Err(_) => return Ok(false),
    };
    if text.lines().any(|l| l.trim() == "- lingxi") {
        return Ok(false);
    }
    let mut lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    let trailing_newline = text.ends_with('\n');
    let changed;
    if let Some(pi) = lines.iter().position(|l| l.trim() == "plugins:") {
        let block_end = (pi + 1..lines.len())
            .find(|&i| !lines[i].trim().is_empty() && !lines[i].starts_with(' ') && !lines[i].starts_with('\t'))
            .unwrap_or(lines.len());
        if let Some(ei) = (pi + 1..block_end).find(|&i| lines[i].trim() == "enabled:") {
            let indent = lines[ei].len() - lines[ei].trim_start().len();
            let item_indent = " ".repeat(indent.max(2));
            lines.insert(ei + 1, format!("{item_indent}- lingxi"));
            changed = true;
        } else if let Some(ei) = (pi + 1..block_end).find(|&i| lines[i].trim_start().starts_with("enabled:")) {
            let cur = lines[ei].trim().trim_start_matches("enabled:").trim().to_string();
            let indent = lines[ei].len() - lines[ei].trim_start().len();
            if cur.is_empty() {
                lines.insert(ei + 1, format!("{}- lingxi", " ".repeat(indent)));
                changed = true;
            } else if cur == "[]" {
                lines[ei] = format!("{}enabled:", " ".repeat(indent));
                lines.insert(ei + 1, format!("{}- lingxi", " ".repeat(indent)));
                changed = true;
            } else if cur.starts_with('[') && cur.ends_with(']') {
                let inner = cur.trim_matches(&['[', ']'][..]).trim();
                let joined = if inner.is_empty() {
                    "lingxi".to_string()
                } else {
                    format!("{inner}, lingxi")
                };
                lines[ei] = format!("{}enabled: [{joined}]", " ".repeat(indent));
                changed = true;
            } else {
                changed = false;
            }
        } else {
            lines.insert(pi + 1, "  enabled:".into());
            lines.insert(pi + 2, "  - lingxi".into());
            changed = true;
        }
    } else {
        if trailing_newline || lines.is_empty() {
            lines.push(String::new());
        }
        lines.push("plugins:".into());
        lines.push("  enabled:".into());
        lines.push("  - lingxi".into());
        changed = true;
    }
    if changed {
        let backup = config_path.with_extension("yaml.bak-lingxi-bootstrap");
        if !backup.exists() {
            let _ = std::fs::copy(config_path, &backup);
        }
        let body = lines.join("\n") + "\n";
        std::fs::write(config_path, body)
            .map_err(|e| format!("无法写入 {}：{e}", config_path.display()))?;
    }
    Ok(changed)
}

fn provision_hermes_plugin(home: &Path, app_config_dir: &Path) -> Result<(bool, String), String> {
    let bundled_dir = app_config_dir.join("hosts/hermes/plugin");
    write_embedded_plugin(&bundled_dir, &HERMES_PLUGIN_FILES)?;
    let plugin_link = home.join(".hermes/plugins/lingxi");
    let link_changed = if let Ok(target) = std::fs::read_link(&plugin_link) {
        if target.join("plugin.yaml").is_file() {
            false
        } else {
            replace_with_symlink(&plugin_link, &bundled_dir)?
        }
    } else if plugin_link.join("plugin.yaml").is_file() {
        // Existing real directory already has the plugin (e.g. local checkout) — keep it.
        false
    } else {
        replace_with_symlink(&plugin_link, &bundled_dir)?
    };
    let config_changed = enable_hermes_plugin_in_config(&home.join(".hermes/config.yaml")).unwrap_or(false);

    let wrapper = home.join(".local/bin/lingxi-hermes");
    let wrapper_body = r#"#!/usr/bin/env bash
# 灵犀 · Hermes 专用 CLI 包装：始终以 hermes 身份说话。
BASE_CLI="${HOME}/.local/bin/lingxi"
[ -x "${BASE_CLI}" ] || BASE_CLI="${HOME}/Library/Application Support/com.dushaobin.lingxi-desktop/bin/lingxi"
export LINGXI_AGENT=hermes
export LINGXI_AGENT_NAME="${LINGXI_AGENT_NAME:-Hermes}"
export LINGXI_AGENT_BADGE="${LINGXI_AGENT_BADGE:-⚡}"
export LINGXI_AGENT_COLOR="${LINGXI_AGENT_COLOR:-#7C5CFF}"
exec "${BASE_CLI}" "$@"
"#;
    let wrapper_changed = !wrapper.is_file()
        || std::fs::read_to_string(&wrapper).map(|c| c != wrapper_body).unwrap_or(true);
    if wrapper_changed {
        if let Some(parent) = wrapper.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("无法创建 {}：{e}", parent.display()))?;
        }
        std::fs::write(&wrapper, wrapper_body).map_err(|e| format!("无法写入 {}：{e}", wrapper.display()))?;
        make_executable(&wrapper);
    }
    Ok((link_changed || config_changed || wrapper_changed, "已自动安装原生插件（18 工具 + hooks）".into()))
}

fn provision_dsh_plugin(home: &Path, app_config_dir: &Path) -> Result<(bool, bool, String), String> {
    let bundled_dir = app_config_dir.join("hosts/dsh/plugin");
    write_embedded_plugin(&bundled_dir, &DSH_PLUGIN_FILES)?;
    let profiles_dir = home.join(".dsh/profiles");
    let Ok(entries) = std::fs::read_dir(&profiles_dir) else {
        return Ok((false, false, "未找到 DSH profile".into()));
    };
    let mut ready_any = false;
    let mut changed_any = false;
    for entry in entries.flatten() {
        let profile = entry.path();
        let pkg_path = profile.join("package.json");
        let Ok(text) = std::fs::read_to_string(&pkg_path) else { continue };
        let Ok(mut pkg) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
        let existing_link = pkg
            .pointer("/dependencies/dsh-lingxi")
            .and_then(|v| v.as_str())
            .and_then(|s| s.strip_prefix("link:"))
            .map(PathBuf::from)
            .filter(|p| p.join("package.json").is_file());
        let target_dir = existing_link.unwrap_or_else(|| bundled_dir.clone());
        let wanted = format!("link:{}", target_dir.display());
        let mut changed = false;
        if !pkg.get("dependencies").map(|v| v.is_object()).unwrap_or(false) {
            pkg["dependencies"] = serde_json::json!({});
        }
        if pkg.pointer("/dependencies/dsh-lingxi").and_then(|v| v.as_str()) != Some(wanted.as_str()) {
            pkg["dependencies"]["dsh-lingxi"] = serde_json::Value::String(wanted.clone());
            changed = true;
        }
        let mut bundles_ok = pkg
            .pointer("/dsh/profile/bundles")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().any(|x| x.as_str() == Some("dsh-lingxi")))
            .unwrap_or(false);
        if !bundles_ok {
            if !pkg.pointer("/dsh").map(|v| v.is_object()).unwrap_or(false) {
                pkg["dsh"] = serde_json::json!({});
            }
            if !pkg.pointer("/dsh/profile").map(|v| v.is_object()).unwrap_or(false) {
                pkg["dsh"]["profile"] = serde_json::json!({});
            }
            if !pkg.pointer("/dsh/profile/bundles").map(|v| v.is_array()).unwrap_or(false) {
                pkg["dsh"]["profile"]["bundles"] = serde_json::json!([]);
            }
            if let Some(arr) = pkg.pointer_mut("/dsh/profile/bundles").and_then(|v| v.as_array_mut()) {
                arr.push(serde_json::Value::String("dsh-lingxi".into()));
                bundles_ok = true;
                changed = true;
            }
        }
        let _ = bundles_ok;
        if changed {
            let backup = profile.join("package.json.bak-lingxi-bootstrap");
            if !backup.exists() {
                let _ = std::fs::copy(&pkg_path, &backup);
            }
            let body = serde_json::to_string_pretty(&pkg).map_err(|e| e.to_string())? + "\n";
            std::fs::write(&pkg_path, body).map_err(|e| format!("无法写入 {}：{e}", pkg_path.display()))?;
            changed_any = true;
        }
        let nm_link = profile.join("node_modules/dsh-lingxi");
        let need_link = match std::fs::read_link(&nm_link) {
            Ok(t) => t != target_dir || !target_dir.exists(),
            Err(_) => true,
        };
        if need_link {
            if replace_with_symlink(&nm_link, &target_dir)? {
                changed_any = true;
            }
        }
        if target_dir.join("package.json").is_file() && nm_link.join("package.json").is_file() {
            ready_any = true;
        }
    }
    Ok((ready_any, changed_any, if ready_any {
        "已自动安装本地 18 工具插件（含健康提醒 nudge）".into()
    } else {
        "未找到可接管的 DSH profile".into()
    }))
}

/// Core pure-filesystem bootstrap routine, testable against a temporary HOME & config directory.
pub fn run_bootstrap_for_home(
    home: &Path,
    app_config_dir: &Path,
    cli_path: Option<&Path>,
    verify_live_bridge: bool,
) -> BootstrapReport {
    let mut warnings = Vec::new();
    let node_path = find_node_binary();

    // 1. Extract bundled MCP server & PATH-safe launcher
    let (mcp_script_path, mcp_launcher_path) = match extract_bundled_mcp(app_config_dir, node_path.as_deref()) {
        Ok((script, launcher)) => {
            ensure_local_bin_link(home, "lingxi-mcp", &launcher, app_config_dir);
            if let Some(cli) = cli_path {
                ensure_local_bin_link(home, "lingxi", cli, app_config_dir);
            }
            write_universal_lingxi_files(home, cli_path, &script, &launcher, node_path.as_deref());
            (Some(script), Some(launcher))
        }
        Err(err) => {
            warnings.push(err);
            (None, None)
        }
    };

    // 2. Always install global skills into every known global skills directory
    //    (~/.agents/skills, ~/.claude/skills, ~/.codex/skills, ~/.gemini/skills)
    //    so Claude Code, Codex, Antigravity and cross-agent hosts discover Lingxi immediately
    //    even if installed AFTER Lingxi.
    //    Detect existing host directories BEFORE creating skills subdirectories so we never
    //    falsely mark an uninstalled host as detected or create empty MCP configs for it.
    let claude_dir = home.join(".claude");
    let claude_detected = has_host_footprint(&claude_dir)
        || home.join(".claude.json").is_file()
        || Path::new("/Applications/Claude.app").exists()
        || find_command_in_common_paths("claude", home);
    let codex_dir = home.join(".codex");
    let codex_detected = has_host_footprint(&codex_dir) || find_command_in_common_paths("codex", home);
    let gemini_dir = home.join(".gemini");
    let agy_detected = has_host_footprint(&gemini_dir)
        || gemini_dir.join("antigravity-cli").is_dir()
        || Path::new("/Applications/Antigravity.app").exists()
        || find_command_in_common_paths("agy", home);

    let global_skills_dir = home.join(".agents").join("skills");
    let (global_installed_now, global_warnings) = install_core_skills_into(&global_skills_dir, None);
    warnings.extend(global_warnings);

    // Pre-populate known global skill directories unconditionally (non-destructive, stamp-guarded).
    let (claude_skills_now, claude_skill_warnings) =
        install_core_skills_into(&claude_dir.join("skills"), Some(("lingxi-claude", SKILL_CLAUDE)));
    warnings.extend(claude_skill_warnings);
    let (codex_skills_now, codex_skill_warnings) =
        install_core_skills_into(&codex_dir.join("skills"), Some(("lingxi-codex", SKILL_CODEX)));
    warnings.extend(codex_skill_warnings);
    let (agy_skills_now, agy_skill_warnings) =
        install_core_skills_into(&gemini_dir.join("skills"), Some(("lingxi-agy", SKILL_AGY)));
    warnings.extend(agy_skill_warnings);

    // 3. Detect every supported AI agent host, install missing skills & safely configure MCP
    let mut hosts = Vec::new();

    // --- Claude Code ---
    let claude_plugin_installed = std::fs::read_to_string(claude_dir.join("plugins/installed_plugins.json"))
        .ok()
        .is_some_and(|s| s.contains("\"lingxi@"));
    {
        let skills_root = claude_dir.join("skills");
        let skills_ok = skills_present_in(&skills_root, &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-claude"]);
        if claude_detected {
            let (mcp_ok, mcp_now, mcp_detail) = if claude_plugin_installed {
                (true, false, "已由 Claude 插件接管 MCP 与 hooks".to_string())
            } else if let Some(ref launcher) = mcp_launcher_path {
                match ensure_json_mcp_entry(
                    &home.join(".claude.json"),
                    launcher,
                    Some(&[("LINGXI_AGENT", "claude"), ("LINGXI_AGENT_NAME", "Claude Code")]),
                ) {
                    Ok(added) => (
                        true,
                        added,
                        if added {
                            "已自动写入 ~/.claude.json 的 MCP 配置并补全全局 skill".to_string()
                        } else {
                            "~/.claude.json 已存在 lingxi MCP 配置，skill 已就绪".to_string()
                        },
                    ),
                    Err(err) => {
                        warnings.push(format!("Claude MCP 自动配置跳过：{err}"));
                        (false, false, format!("skill 已就绪，MCP 配置跳过：{err}"))
                    }
                }
            } else {
                (false, false, "MCP 启动器未生成".to_string())
            };
            hosts.push(HostBootstrapReport {
                id: "claude".into(),
                name: "Claude Code".into(),
                detected: true,
                skills_installed: skills_ok,
                skills_installed_now: claude_skills_now,
                mcp_configured: mcp_ok,
                mcp_configured_now: mcp_now,
                detail: mcp_detail,
            });
        } else {
            hosts.push(HostBootstrapReport {
                id: "claude".into(),
                name: "Claude Code".into(),
                detected: false,
                skills_installed: skills_ok,
                skills_installed_now: claude_skills_now,
                mcp_configured: false,
                mcp_configured_now: false,
                detail: "已预装全局 ~/.claude/skills；未检测到宿主安装".into(),
            });
        }
    }

    // --- Codex ---
    {
        let skills_root = codex_dir.join("skills");
        let skills_ok = skills_present_in(&skills_root, &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-codex"]);
        if codex_detected {
            let (mcp_ok, mcp_now, mcp_detail) = if let Some(ref launcher) = mcp_launcher_path {
                match ensure_codex_mcp_entry(&codex_dir.join("config.toml"), launcher) {
                    Ok(added) => (
                        true,
                        added,
                        if added {
                            "已自动写入 ~/.codex/config.toml 的 [mcp_servers.lingxi] 与全局 skill".to_string()
                        } else {
                            "~/.codex/config.toml 已配置 lingxi MCP，skill 已就绪".to_string()
                        },
                    ),
                    Err(err) => {
                        warnings.push(format!("Codex MCP 自动配置跳过：{err}"));
                        (false, false, format!("skill 已就绪，MCP 配置跳过：{err}"))
                    }
                }
            } else {
                (false, false, "MCP 启动器未生成".to_string())
            };
            hosts.push(HostBootstrapReport {
                id: "codex".into(),
                name: "Codex".into(),
                detected: true,
                skills_installed: skills_ok,
                skills_installed_now: codex_skills_now,
                mcp_configured: mcp_ok,
                mcp_configured_now: mcp_now,
                detail: mcp_detail,
            });
        } else {
            hosts.push(HostBootstrapReport {
                id: "codex".into(),
                name: "Codex".into(),
                detected: false,
                skills_installed: skills_ok,
                skills_installed_now: codex_skills_now,
                mcp_configured: false,
                mcp_configured_now: false,
                detail: "已预装全局 ~/.codex/skills；未检测到宿主安装".into(),
            });
        }
    }

    // --- Cursor ---
    let cursor_dir = home.join(".cursor");
    let cursor_detected = cursor_dir.is_dir() || Path::new("/Applications/Cursor.app").exists();
    if cursor_detected {
        let (plugin_ok, plugin_changed) = match install_cursor_plugin(home) {
            Ok((ready, changed)) => (ready, changed),
            Err(err) => {
                warnings.push(format!("Cursor 插件安装跳过：{err}"));
                (false, false)
            }
        };
        cleanup_legacy_cursor_loose(home);
        hosts.push(HostBootstrapReport {
            id: "cursor".into(),
            name: "Cursor".into(),
            detected: true,
            skills_installed: plugin_ok,
            skills_installed_now: if plugin_changed { vec!["cursor-plugin".into()] } else { vec![] },
            mcp_configured: plugin_ok,
            mcp_configured_now: plugin_changed,
            detail: if plugin_changed {
                "已安装 Cursor 本地插件（rules + skills + hooks + MCP）".to_string()
            } else if plugin_ok {
                "Cursor 本地插件已就绪（rules + skills + hooks + MCP）".to_string()
            } else {
                "Cursor 本地插件未能写入".to_string()
            },
        });
    } else {
        hosts.push(HostBootstrapReport {
            id: "cursor".into(),
            name: "Cursor".into(),
            detected: false,
            skills_installed: false,
            skills_installed_now: vec![],
            mcp_configured: false,
            mcp_configured_now: false,
            detail: "未检测到安装".into(),
        });
    }

    // --- Antigravity (agy / Gemini) ---
    let agy_plugin_installed = gemini_dir.join("config/plugins/lingxi/mcp_config.json").is_file();
    {
        let skills_root = gemini_dir.join("skills");
        let skills_ok = skills_present_in(&skills_root, &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-agy"]);
        if agy_detected {
            // Antigravity reads its global MCP servers from ~/.gemini/config/mcp_config.json.
            // The plugin's own mcp_config.json is only loaded when the plugin is active and the
            // session is signed in, so always ensure the global entry as well.
            let (mcp_ok, mcp_now, mcp_detail) = if let Some(ref launcher) = mcp_launcher_path {
                match ensure_json_mcp_entry(
                    &gemini_dir.join("config/mcp_config.json"),
                    launcher,
                    Some(&[("LINGXI_AGENT", "agy"), ("LINGXI_AGENT_NAME", "Antigravity")]),
                ) {
                    Ok(added) => (
                        true,
                        added,
                        if added {
                            "已自动写入 ~/.gemini/config/mcp_config.json 并补全全局 skill".to_string()
                        } else if agy_plugin_installed {
                            "Antigravity 全局 MCP、原生插件与全局 skill 均已就绪".to_string()
                        } else {
                            "Antigravity MCP 与全局 skill 均已就绪".to_string()
                        },
                    ),
                    Err(err) => {
                        warnings.push(format!("Antigravity MCP 自动配置跳过：{err}"));
                        if agy_plugin_installed {
                            (true, false, format!("原生插件已安装，全局 MCP 配置跳过：{err}"))
                        } else {
                            (false, false, format!("skill 已就绪，MCP 配置跳过：{err}"))
                        }
                    }
                }
            } else {
                (false, false, "MCP 启动器未生成".to_string())
            };
            hosts.push(HostBootstrapReport {
                id: "agy".into(),
                name: "Antigravity".into(),
                detected: true,
                skills_installed: skills_ok,
                skills_installed_now: agy_skills_now,
                mcp_configured: mcp_ok,
                mcp_configured_now: mcp_now,
                detail: mcp_detail,
            });
        } else {
            hosts.push(HostBootstrapReport {
                id: "agy".into(),
                name: "Antigravity".into(),
                detected: false,
                skills_installed: skills_ok,
                skills_installed_now: agy_skills_now,
                mcp_configured: false,
                mcp_configured_now: false,
                detail: "已预装全局 ~/.gemini/skills；未检测到宿主安装".into(),
            });
        }
    }

    // --- WorkBuddy / CodeBuddy ---
    let wb_dir = home.join(".workbuddy");
    let wb_detected = wb_dir.is_dir() || Path::new("/Applications/WorkBuddy.app").exists();
    if wb_detected {
        let skills_root = wb_dir.join("skills");
        let (now_skills, w) = install_core_skills_into(&skills_root, Some(("lingxi-workbuddy", SKILL_WORKBUDDY)));
        warnings.extend(w);
        let skills_ok = skills_present_in(&skills_root, &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-workbuddy"]);
        // WorkBuddy gates MCP servers by config-hash (including env keys), so NEVER add an env block!
        let (mcp_ok, mcp_now, mcp_detail) = if let Some(ref launcher) = mcp_launcher_path {
            match ensure_json_mcp_entry(&wb_dir.join("mcp.json"), launcher, None) {
                Ok(added) => (
                    true,
                    added,
                    if added {
                        "已写入 ~/.workbuddy/mcp.json（无 env 保持哈希稳定）与全局 skill，请在连接器管理点击信任".to_string()
                    } else {
                        "~/.workbuddy/mcp.json 已存在 lingxi MCP，skill 已就绪".to_string()
                    },
                ),
                Err(err) => {
                    warnings.push(format!("WorkBuddy MCP 自动配置跳过：{err}"));
                    (false, false, format!("skill 已就绪，MCP 配置跳过：{err}"))
                }
            }
        } else {
            (false, false, "MCP 启动器未生成".to_string())
        };
        hosts.push(HostBootstrapReport {
            id: "workbuddy".into(),
            name: "WorkBuddy".into(),
            detected: true,
            skills_installed: skills_ok,
            skills_installed_now: now_skills,
            mcp_configured: mcp_ok,
            mcp_configured_now: mcp_now,
            detail: mcp_detail,
        });
    } else {
        hosts.push(HostBootstrapReport {
            id: "workbuddy".into(),
            name: "WorkBuddy".into(),
            detected: false,
            skills_installed: false,
            skills_installed_now: vec![],
            mcp_configured: false,
            mcp_configured_now: false,
            detail: "未检测到安装".into(),
        });
    }

    // --- Doubao ---
    let doubao_dir = home.join("Library/Application Support/Doubao");
    let doubao_detected = doubao_dir.is_dir() || Path::new("/Applications/Doubao.app").exists();
    if doubao_detected {
        let (now_skills, w) = install_core_skills_into(&global_skills_dir, Some(("lingxi-doubao", SKILL_DOUBAO)));
        warnings.extend(w);
        hosts.push(HostBootstrapReport {
            id: "doubao".into(),
            name: "豆包".into(),
            detected: true,
            skills_installed: skills_present_in(&global_skills_dir, &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-doubao"]),
            skills_installed_now: now_skills,
            mcp_configured: false,
            mcp_configured_now: false,
            detail: "全局 skill 已补齐；豆包桌面端可通过插件或 CLI 接入".into(),
        });
    } else {
        hosts.push(HostBootstrapReport {
            id: "doubao".into(),
            name: "豆包".into(),
            detected: false,
            skills_installed: false,
            skills_installed_now: vec![],
            mcp_configured: false,
            mcp_configured_now: false,
            detail: "未检测到安装".into(),
        });
    }

    // --- Hermes Agent ---
    let hermes_dir = home.join(".hermes");
    let hermes_detected = hermes_dir.is_dir() || find_command_in_common_paths("hermes", home);
    if hermes_detected {
        let skills_root = hermes_dir.join("skills");
        let (now_skills, w) = install_core_skills_into(&skills_root, Some(("lingxi-hermes", SKILL_HERMES)));
        warnings.extend(w);
        let (plugin_changed, plugin_detail) = match provision_hermes_plugin(home, app_config_dir) {
            Ok(v) => v,
            Err(err) => {
                warnings.push(format!("Hermes 插件自动安装跳过：{err}"));
                (false, format!("skill 已补齐，插件安装跳过：{err}"))
            }
        };
        let plugin_installed = hermes_dir.join("plugins/lingxi/plugin.yaml").is_file();
        let hermes_config = std::fs::read_to_string(hermes_dir.join("config.yaml")).unwrap_or_default();
        let plugin_enabled = hermes_config.lines().any(|line| line.trim() == "- lingxi");
        let hermes_ready = plugin_installed && plugin_enabled;
        let mut skill_now = now_skills;
        if plugin_changed {
            skill_now.push("hermes-plugin".into());
        }
        hosts.push(HostBootstrapReport {
            id: "hermes".into(),
            name: "Hermes Agent".into(),
            detected: true,
            skills_installed: skills_present_in(&skills_root, &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-hermes"]),
            skills_installed_now: skill_now,
            mcp_configured: hermes_ready,
            mcp_configured_now: plugin_changed,
            detail: if hermes_ready {
                plugin_detail
            } else {
                "skill 已补齐；请确认 Hermes 插件目录可写后重启应用".into()
            },
        });
    } else {
        hosts.push(HostBootstrapReport {
            id: "hermes".into(),
            name: "Hermes Agent".into(),
            detected: false,
            skills_installed: false,
            skills_installed_now: vec![],
            mcp_configured: false,
            mcp_configured_now: false,
            detail: "未检测到安装".into(),
        });
    }

    // --- DSH (DeepSeek Harness) ---
    let dsh_dir = home.join(".dsh");
    let dsh_detected = dsh_dir.is_dir() || find_command_in_common_paths("dsh", home);
    if dsh_detected {
        let skills_root = dsh_dir.join("skills");
        let (mut now_skills, w) = install_core_skills_into(&skills_root, Some(("lingxi-dsh", SKILL_DSH)));
        warnings.extend(w);
        let dsh_skills_ok = skills_present_in(
            &skills_root,
            &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-dsh"],
        );
        let (dsh_ready, dsh_changed, dsh_detail) = match provision_dsh_plugin(home, app_config_dir) {
            Ok(v) => v,
            Err(err) => {
                warnings.push(format!("DSH 插件自动安装跳过：{err}"));
                (false, false, format!("skill 已补齐，DSH 插件安装跳过：{err}"))
            }
        };
        if dsh_changed {
            now_skills.push("dsh-lingxi".into());
        }
        let has_dsh_profiles = std::fs::read_dir(dsh_dir.join("profiles"))
            .ok()
            .is_some_and(|mut it| it.any(|e| e.ok().is_some_and(|p| p.path().join("package.json").is_file())));
        hosts.push(HostBootstrapReport {
            id: "dsh".into(),
            name: "DSH".into(),
            detected: true,
            skills_installed: dsh_skills_ok,
            skills_installed_now: now_skills,
            mcp_configured: dsh_ready || !has_dsh_profiles,
            mcp_configured_now: dsh_changed,
            detail: if !has_dsh_profiles && dsh_skills_ok {
                "全局 skill 已补齐；尚无 DSH profile，创建后自动接入插件".into()
            } else {
                dsh_detail
            },
        });
    } else {
        hosts.push(HostBootstrapReport {
            id: "dsh".into(),
            name: "DSH".into(),
            detected: false,
            skills_installed: false,
            skills_installed_now: vec![],
            mcp_configured: false,
            mcp_configured_now: false,
            detail: "未检测到安装".into(),
        });
    }

    // 4. Verify the bundled MCP server actually starts and speaks JSON-RPC (+ bridge when running)
    let (mcp_ready, mcp_bridge_verified, mcp_tool_count, mcp_error) = match (&mcp_launcher_path, &node_path) {
        (Some(launcher), Some(_)) => verify_mcp_server(launcher, node_path.as_deref(), verify_live_bridge),
        (Some(_), None) => (
            false,
            false,
            0,
            Some("未找到 Node.js（>=22）。安装 Node.js 后即可自动启用 MCP 工具；CLI 技能仍可直接工作。".into()),
        ),
        _ => (false, false, 0, Some("未能写出内置 MCP 启动器".into())),
    };

    let detected_host_count = hosts.iter().filter(|h| h.detected).count();
    let configured_host_count = hosts
        .iter()
        .filter(|h| h.detected && h.skills_installed && (h.mcp_configured || h.id == "doubao"))
        .count();
    let at_least_one_agent_ready = configured_host_count > 0;
    let global_skills_ok = skills_present_in(
        &global_skills_dir,
        &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance"],
    ) && skills_present_in(
        &claude_dir.join("skills"),
        &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-claude"],
    ) && skills_present_in(
        &codex_dir.join("skills"),
        &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-codex"],
    ) && skills_present_in(
        &gemini_dir.join("skills"),
        &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-agy"],
    );
    let missing_hosts: Vec<String> = hosts
        .iter()
        .filter(|h| h.detected && !(h.skills_installed && (h.mcp_configured || h.id == "doubao")))
        .map(|h| h.id.clone())
        .collect();
    let complete = global_skills_ok
        && mcp_launcher_path.is_some()
        && missing_hosts.is_empty();

    if !at_least_one_agent_ready {
        warnings.push(
            "尚未检测到已安装的 AI Agent 宿主；已安装全局 ~/.agents/skills 并生成 ~/.lingxi/mcp-config.json，安装任意支持 MCP/Skills 的 Agent 后即可接入。".into(),
        );
    }

    BootstrapReport {
        checked_at: super::now_millis(),
        global_skills_dir: global_skills_dir.display().to_string(),
        global_skills_installed: if global_installed_now.is_empty() {
            vec!["lingxi".into(), "lingxi-health".into(), "lingxi-lines".into(), "lingxi-authoring".into(), "lingxi-dance".into()]
        } else {
            global_installed_now
        },
        cli_path: cli_path.map(|p| p.display().to_string()),
        mcp_script_path: mcp_script_path.map(|p| p.display().to_string()),
        mcp_launcher_path: mcp_launcher_path.map(|p| p.display().to_string()),
        node_path: node_path.map(|p| p.display().to_string()),
        mcp_ready,
        mcp_bridge_verified,
        mcp_tool_count,
        mcp_error,
        hosts,
        detected_host_count,
        configured_host_count,
        at_least_one_agent_ready,
        complete,
        missing_hosts,
        warnings,
    }
}

/// Fast, read-only completeness scan used by `GET /bootstrap` (and CLI/MCP skill triggers)
/// to detect any missing core skill, missing launcher, or newly installed unsupported host
/// without touching disk or spawning Node. Returns a list of missing items (empty == complete).
pub fn needs_bootstrap_repair(home: &Path, app_config_dir: &Path) -> Vec<String> {
    let mut missing = Vec::new();
    let core = ["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance"];
    let global_skills_dir = home.join(".agents").join("skills");
    if !skills_present_in(&global_skills_dir, &core) {
        missing.push("global-skills".into());
    }
    if !skills_present_in(&home.join(".claude/skills"), &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-claude"]) {
        missing.push("claude-skills".into());
    }
    if !skills_present_in(&home.join(".codex/skills"), &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-codex"]) {
        missing.push("codex-skills".into());
    }
    if !skills_present_in(&home.join(".gemini/skills"), &["lingxi", "lingxi-health", "lingxi-authoring", "lingxi-lines", "lingxi-dance", "lingxi-agy"]) {
        missing.push("agy-skills".into());
    }
    if !app_config_dir.join("bin/lingxi-mcp").is_file() || !home.join(".lingxi/mcp-config.json").is_file() {
        missing.push("mcp-launcher".into());
    }

    let check_host = |missing: &mut Vec<String>, id: &str, skills_dir: &Path, host_skill: &str, extra_ok: bool| {
        let mut required = core.to_vec();
        required.push(host_skill);
        if !skills_present_in(skills_dir, &required) || !extra_ok {
            missing.push(id.to_string());
        }
    };

    // Claude Code
    let claude_dir = home.join(".claude");
    if has_host_footprint(&claude_dir)
        || home.join(".claude.json").is_file()
        || Path::new("/Applications/Claude.app").exists()
        || find_command_in_common_paths("claude", home)
    {
        let plugin_ok = std::fs::read_to_string(claude_dir.join("plugins/installed_plugins.json"))
            .ok()
            .is_some_and(|s| s.contains("\"lingxi@"));
        let mcp_ok = plugin_ok
            || std::fs::read_to_string(home.join(".claude.json"))
                .ok()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                .is_some_and(|v| v.pointer("/mcpServers/lingxi").is_some());
        check_host(&mut missing, "claude", &claude_dir.join("skills"), "lingxi-claude", mcp_ok);
    }

    // Codex
    let codex_dir = home.join(".codex");
    if has_host_footprint(&codex_dir) || find_command_in_common_paths("codex", home) {
        let mcp_ok = std::fs::read_to_string(codex_dir.join("config.toml"))
            .ok()
            .and_then(|s| s.parse::<toml_edit::DocumentMut>().ok())
            .is_some_and(|doc| {
                doc.get("mcp_servers")
                    .and_then(|t| t.as_table_like())
                    .is_some_and(|t| t.contains_key("lingxi"))
            });
        check_host(&mut missing, "codex", &codex_dir.join("skills"), "lingxi-codex", mcp_ok);
    }

    // Cursor
    let cursor_dir = home.join(".cursor");
    if cursor_dir.is_dir() || Path::new("/Applications/Cursor.app").exists() {
        let plugin_dir = cursor_dir.join("plugins/local/lingxi");
        if !cursor_plugin_ready(&plugin_dir) {
            missing.push("cursor".to_string());
        }
    }

    // Antigravity
    let gemini_dir = home.join(".gemini");
    if has_host_footprint(&gemini_dir)
        || gemini_dir.join("antigravity-cli").is_dir()
        || Path::new("/Applications/Antigravity.app").exists()
        || find_command_in_common_paths("agy", home)
    {
        let mcp_ok = gemini_dir.join("config/plugins/lingxi/mcp_config.json").is_file()
            || std::fs::read_to_string(gemini_dir.join("config/mcp_config.json"))
                .ok()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                .is_some_and(|v| v.pointer("/mcpServers/lingxi").is_some());
        check_host(&mut missing, "agy", &gemini_dir.join("skills"), "lingxi-agy", mcp_ok);
    }

    // WorkBuddy
    let wb_dir = home.join(".workbuddy");
    if wb_dir.is_dir() || Path::new("/Applications/WorkBuddy.app").exists() {
        let mcp_ok = std::fs::read_to_string(wb_dir.join("mcp.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .is_some_and(|v| v.pointer("/mcpServers/lingxi").is_some());
        check_host(&mut missing, "workbuddy", &wb_dir.join("skills"), "lingxi-workbuddy", mcp_ok);
    }

    // Doubao
    if home.join("Library/Application Support/Doubao").is_dir() || Path::new("/Applications/Doubao.app").exists() {
        check_host(&mut missing, "doubao", &global_skills_dir, "lingxi-doubao", true);
    }

    // Hermes
    let hermes_dir = home.join(".hermes");
    if hermes_dir.is_dir() || find_command_in_common_paths("hermes", home) {
        let plugin_ok = hermes_dir.join("plugins/lingxi/plugin.yaml").is_file()
            && std::fs::read_to_string(hermes_dir.join("config.yaml"))
                .ok()
                .is_some_and(|s| s.lines().any(|l| l.trim() == "- lingxi"));
        check_host(&mut missing, "hermes", &hermes_dir.join("skills"), "lingxi-hermes", plugin_ok);
    }

    // DSH
    let dsh_dir = home.join(".dsh");
    if dsh_dir.is_dir() || find_command_in_common_paths("dsh", home) {
        let has_profiles = std::fs::read_dir(dsh_dir.join("profiles"))
            .ok()
            .is_some_and(|mut it| it.any(|e| e.ok().is_some_and(|p| p.path().join("package.json").is_file())));
        let plugin_ok = !has_profiles
            || std::fs::read_dir(dsh_dir.join("profiles"))
                .ok()
                .is_some_and(|it| {
                    it.flatten().any(|e| {
                        let p = e.path();
                        p.join("node_modules/dsh-lingxi/package.json").is_file()
                            && std::fs::read_to_string(p.join("package.json"))
                                .ok()
                                .is_some_and(|s| s.contains("\"dsh-lingxi\""))
                    })
                });
        check_host(&mut missing, "dsh", &dsh_dir.join("skills"), "lingxi-dsh", plugin_ok);
    }

    missing
}

pub fn run_bootstrap_for_app(app: &tauri::AppHandle) -> Result<BootstrapReport, String> {
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "找不到 HOME 目录".to_string())?;
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法获取配置目录：{e}"))?;
    let cli_path = config_dir.join("bin/lingxi");
    let report = run_bootstrap_for_home(
        &home,
        &config_dir,
        cli_path.is_file().then_some(cli_path.as_path()),
        true,
    );
    *app.state::<BootstrapState>().latest.lock().unwrap() = report.clone();
    let _ = app.emit("bootstrap-status", &report);
    Ok(report)
}

pub fn status_json_for_app(app: &tauri::AppHandle) -> serde_json::Value {
    let report = app.state::<BootstrapState>().latest.lock().unwrap().clone();
    let needs_repair = match (
        std::env::var_os("HOME").map(PathBuf::from),
        app.path().app_config_dir().ok(),
    ) {
        (Some(home), Some(cfg)) => needs_bootstrap_repair(&home, &cfg),
        _ => Vec::new(),
    };
    let complete = needs_repair.is_empty() && report.checked_at > 0;
    let mut val = serde_json::to_value(&report).unwrap_or_else(|_| serde_json::json!({}));
    if let Some(obj) = val.as_object_mut() {
        obj.insert("complete".into(), serde_json::json!(complete));
        obj.insert("needsRepair".into(), serde_json::json!(needs_repair));
    }
    val
}

/// Spawn startup auto-bootstrap off the main thread once the HTTP bridge is up.
pub fn spawn_startup_bootstrap(app: tauri::AppHandle, cli_path: Option<PathBuf>) {
    std::thread::spawn(move || {
        // Brief pause so tiny_http binds 127.0.0.1:47811 before the live MCP round-trip probe.
        std::thread::sleep(std::time::Duration::from_millis(450));
        let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
            return;
        };
        let Ok(config_dir) = app.path().app_config_dir() else {
            return;
        };
        let report = run_bootstrap_for_home(&home, &config_dir, cli_path.as_deref(), true);
        eprintln!(
            "[lingxi-desktop] bootstrap: global skills={}, mcp_ready={} (tools={}, bridge={}), hosts={}/{}",
            report.global_skills_dir,
            report.mcp_ready,
            report.mcp_tool_count,
            report.mcp_bridge_verified,
            report.configured_host_count,
            report.detected_host_count,
        );
        for w in &report.warnings {
            eprintln!("[lingxi-desktop] bootstrap note: {w}");
        }
        *app.state::<BootstrapState>().latest.lock().unwrap() = report.clone();
        let _ = app.emit("bootstrap-status", &report);
    });
}

#[tauri::command]
pub fn get_bootstrap_status(state: State<'_, BootstrapState>) -> BootstrapReport {
    state.latest.lock().unwrap().clone()
}

#[tauri::command]
pub fn run_auto_bootstrap(app: tauri::AppHandle, _state: State<'_, BootstrapState>) -> Result<BootstrapReport, String> {
    run_bootstrap_for_app(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bootstrap_installs_global_skills_extracts_mcp_and_configures_hosts_safely() {
        let root = std::env::temp_dir().join(format!("lingxi-bootstrap-test-{}", std::process::id()));
        // 6. Even on a brand-new empty HOME with no pre-installed hosts, all 4 known global
        //    skills directories (~/.agents, ~/.claude, ~/.codex, ~/.gemini) are populated.
        let empty_home = root.join("empty-home");
        let empty_cfg = root.join("empty-cfg");
        std::fs::create_dir_all(&empty_home).unwrap();
        let empty_report = run_bootstrap_for_home(&empty_home, &empty_cfg, None, false);
        assert!(empty_home.join(".agents/skills/lingxi/SKILL.md").is_file());
        assert!(empty_home.join(".claude/skills/lingxi-claude/SKILL.md").is_file());
        assert!(empty_home.join(".codex/skills/lingxi-codex/SKILL.md").is_file());
        assert!(empty_home.join(".gemini/skills/lingxi-agy/SKILL.md").is_file());
        assert!(empty_report.complete, "empty_report missing_hosts={:?}", empty_report.missing_hosts);
        assert!(needs_bootstrap_repair(&empty_home, &empty_cfg).is_empty());

        let _ = std::fs::remove_dir_all(&root);
        let home = root.join("home");
        let cfg = root.join("app-config");
        std::fs::create_dir_all(home.join(".claude")).unwrap();
        std::fs::create_dir_all(home.join(".codex")).unwrap();
        std::fs::create_dir_all(home.join(".cursor")).unwrap();
        std::fs::create_dir_all(home.join(".gemini")).unwrap();
        // A native plugin may already be installed; global MCP still has to be written because
        // Antigravity only loads plugin MCP servers in a signed-in session.
        std::fs::create_dir_all(home.join(".gemini/config/plugins/lingxi")).unwrap();
        std::fs::write(home.join(".gemini/config/plugins/lingxi/mcp_config.json"), "{}").unwrap();
        std::fs::create_dir_all(home.join(".workbuddy")).unwrap();
        std::fs::create_dir_all(home.join(".hermes")).unwrap();
        std::fs::write(
            home.join(".hermes/config.yaml"),
            "model: keep-me\nplugins:\n  enabled: []\n",
        )
        .unwrap();
        std::fs::create_dir_all(home.join(".dsh/profiles/web")).unwrap();
        std::fs::write(
            home.join(".dsh/profiles/web/package.json"),
            r#"{"name":"dsh-web-profile","dependencies":{},"dsh":{"profile":{"bundles":[]}}}"#,
        )
        .unwrap();

        // Pre-populate user files to confirm we preserve existing config & comments.
        std::fs::write(
            home.join(".cursor/mcp.json"),
            r#"{"mcpServers":{"other":{"command":"echo"},"lingxi":{"command":"/old/lingxi-mcp","args":[]}}}"#,
        )
        .unwrap();
        std::fs::create_dir_all(home.join(".cursor/skills/lingxi")).unwrap();
        std::fs::write(home.join(".cursor/skills/lingxi/SKILL.md"), "old copy").unwrap();
        std::fs::write(home.join(".cursor/skills/lingxi/.lingxi-installed"), "old copy").unwrap();
        std::fs::write(
            home.join(".codex/config.toml"),
            "# keep my comment\nmodel = \"gpt-5\"\n",
        )
        .unwrap();

        let report = run_bootstrap_for_home(&home, &cfg, None, false);

        // 1. Global ~/.agents/skills has lingxi + lingxi-health (with assets/references) + lingxi-authoring
        assert!(home.join(".agents/skills/lingxi/SKILL.md").is_file());
        assert!(home.join(".agents/skills/lingxi-health/SKILL.md").is_file());
        assert!(home.join(".agents/skills/lingxi-health/assets/plan.json").is_file());
        assert!(home.join(".agents/skills/lingxi-health/references/planning-guide.md").is_file());
        assert!(home.join(".agents/skills/lingxi-authoring/SKILL.md").is_file());
        assert!(home.join(".agents/skills/lingxi-lines/SKILL.md").is_file());
        assert!(home.join(".agents/skills/lingxi-lines/assets/lines.json").is_file());
        assert!(home.join(".agents/skills/lingxi-dance/SKILL.md").is_file());

        // 2. Host global skills installed
        assert!(home.join(".claude/skills/lingxi-claude/SKILL.md").is_file());
        assert!(home.join(".codex/skills/lingxi-codex/SKILL.md").is_file());
        // Cursor is a native local plugin, not loose skills / mcp.json entries.
        assert!(home.join(".cursor/plugins/local/lingxi/.cursor-plugin/plugin.json").is_file());
        assert!(home.join(".cursor/plugins/local/lingxi/rules/lingxi.mdc").is_file());
        assert!(home.join(".cursor/plugins/local/lingxi/hooks/hooks.json").is_file());
        assert!(home.join(".cursor/plugins/local/lingxi/hooks/lingxi-cursor.sh").is_file());
        assert!(home.join(".cursor/plugins/local/lingxi/mcp.json").is_file());
        assert!(home.join(".cursor/plugins/local/lingxi/mcp/index.mjs").is_file());
        assert!(home.join(".cursor/plugins/local/lingxi/skills/lingxi-cursor/SKILL.md").is_file());
        assert!(home.join(".cursor/plugins/local/lingxi/skills/lingxi/SKILL.md").is_file());
        assert!(!home.join(".cursor/skills/lingxi/SKILL.md").exists(), "legacy loose skill must be cleaned");
        assert!(home.join(".gemini/skills/lingxi-agy/SKILL.md").is_file());
        assert!(home.join(".workbuddy/skills/lingxi-workbuddy/SKILL.md").is_file());
        assert!(home.join(".hermes/skills/lingxi-hermes/SKILL.md").is_file());
        assert!(home.join(".dsh/skills/lingxi/SKILL.md").is_file());
        assert!(home.join(".dsh/skills/lingxi-dsh/SKILL.md").is_file());
        assert!(home.join(".hermes/plugins/lingxi/plugin.yaml").is_file());
        assert!(home.join(".hermes/plugins/lingxi/tools.py").is_file());
        let hermes_cfg = std::fs::read_to_string(home.join(".hermes/config.yaml")).unwrap();
        assert!(hermes_cfg.contains("model: keep-me"));
        assert!(hermes_cfg.lines().any(|l| l.trim() == "- lingxi"));
        assert!(home.join(".local/bin/lingxi-hermes").is_file());
        let dsh_pkg: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(home.join(".dsh/profiles/web/package.json")).unwrap()).unwrap();
        assert!(dsh_pkg.pointer("/dependencies/dsh-lingxi").and_then(|v| v.as_str()).is_some_and(|s| s.starts_with("link:")));
        assert!(dsh_pkg.pointer("/dsh/profile/bundles/0").and_then(|v| v.as_str()) == Some("dsh-lingxi"));
        assert!(home.join(".dsh/profiles/web/node_modules/dsh-lingxi/package.json").is_file());
        assert!(cfg.join("hosts/dsh/plugin/lib/index.js").is_file());
        assert!(cfg.join("hosts/hermes/plugin/tools.py").is_file());
        let report_hosts: Vec<_> = report.hosts.iter().map(|h| h.id.as_str()).collect();
        assert!(report_hosts.contains(&"hermes"));
        assert!(report_hosts.contains(&"dsh"));
        assert!(report.hosts.iter().find(|h| h.id == "hermes").unwrap().mcp_configured);
        assert!(report.hosts.iter().find(|h| h.id == "dsh").unwrap().mcp_configured);

        // 3. MCP entries written cleanly without clobbering existing entries/comments
        let cursor_json: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(home.join(".cursor/mcp.json")).unwrap()).unwrap();
        assert!(cursor_json.pointer("/mcpServers/other/command").is_some());
        assert!(cursor_json.pointer("/mcpServers/lingxi").is_none(), "legacy loose Cursor MCP entry must be removed");

        let codex_toml = std::fs::read_to_string(home.join(".codex/config.toml")).unwrap();
        assert!(codex_toml.contains("# keep my comment"));
        assert!(codex_toml.contains("[mcp_servers.lingxi]"));

        // WorkBuddy entry must NOT contain env (preserves approval hash)
        let wb_json: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(home.join(".workbuddy/mcp.json")).unwrap()).unwrap();
        assert!(wb_json.pointer("/mcpServers/lingxi/command").is_some());
        assert!(wb_json.pointer("/mcpServers/lingxi/env").is_none());

        // Antigravity global MCP lives in ~/.gemini/config/mcp_config.json, even with a plugin installed.
        let agy_json: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(home.join(".gemini/config/mcp_config.json")).unwrap()).unwrap();
        assert!(agy_json.pointer("/mcpServers/lingxi/command").is_some());
        assert_eq!(
            agy_json.pointer("/mcpServers/lingxi/env/LINGXI_AGENT").and_then(|v| v.as_str()),
            Some("agy")
        );
        assert!(!home.join(".gemini/antigravity/mcp_config.json").exists());
        assert!(report.hosts.iter().find(|h| h.id == "agy").unwrap().mcp_configured);

        // 4. Universal config & MCP self-check passed (on machines with Node >= 22)
        assert!(home.join(".lingxi/mcp-config.json").is_file());
        assert!(report.configured_host_count >= 5);
        assert!(report.at_least_one_agent_ready);
        assert!(report.complete, "missing_hosts={:?}", report.missing_hosts);
        assert!(needs_bootstrap_repair(&home, &cfg).is_empty());

        // 4b. Removing a plugin file or adding a new host triggers needs_bootstrap_repair
        // immediately, and re-running bootstrap repairs it cleanly.
        std::fs::remove_file(home.join(".cursor/plugins/local/lingxi/rules/lingxi.mdc")).unwrap();
        let repair = needs_bootstrap_repair(&home, &cfg);
        assert!(repair.contains(&"cursor".to_string()), "repair={repair:?}");
        let repaired = run_bootstrap_for_home(&home, &cfg, None, false);
        assert!(repaired.complete);
        assert!(home.join(".cursor/plugins/local/lingxi/rules/lingxi.mdc").is_file());
        assert!(needs_bootstrap_repair(&home, &cfg).is_empty());
        if report.node_path.is_some() {
            assert!(report.mcp_ready, "mcp_error={:?}", report.mcp_error);
            assert!(report.mcp_tool_count >= 16);
        }

        // 5. Idempotent second run respects custom edits
        std::fs::write(home.join(".agents/skills/lingxi/SKILL.md"), "user custom edit").unwrap();
        let second = run_bootstrap_for_home(&home, &cfg, None, false);
        assert_eq!(
            std::fs::read_to_string(home.join(".agents/skills/lingxi/SKILL.md")).unwrap(),
            "user custom edit"
        );
        assert!(second.warnings.iter().any(|w| w.contains("自定义改动")));

        // 6. Even on a brand-new empty HOME with no pre-installed hosts, all 4 known global
        //    skills directories (~/.agents, ~/.claude, ~/.codex, ~/.gemini) are populated.
        let empty_home = root.join("empty-home");
        let empty_cfg = root.join("empty-cfg");
        std::fs::create_dir_all(&empty_home).unwrap();
        let empty_report = run_bootstrap_for_home(&empty_home, &empty_cfg, None, false);
        assert!(empty_home.join(".agents/skills/lingxi/SKILL.md").is_file());
        assert!(empty_home.join(".claude/skills/lingxi-claude/SKILL.md").is_file());
        assert!(empty_home.join(".codex/skills/lingxi-codex/SKILL.md").is_file());
        assert!(empty_home.join(".gemini/skills/lingxi-agy/SKILL.md").is_file());
        assert!(empty_report.complete, "empty_report missing_hosts={:?}", empty_report.missing_hosts);
        assert!(needs_bootstrap_repair(&empty_home, &empty_cfg).is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }
}
