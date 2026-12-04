use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::win_window::WindowMetrics;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastPosition {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub active_pack: String,
    pub pet_scale: f64,
    pub gravity_enabled: bool,
    pub docking_enabled: bool,
    pub action_overrides: HashMap<String, HashMap<String, bool>>,
    pub custom_packs_dir: Option<String>,
    pub last_position: Option<LastPosition>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            active_pack: "dev_mochi".to_string(),
            pet_scale: 1.0,
            gravity_enabled: true,
            docking_enabled: true,
            action_overrides: HashMap::new(),
            custom_packs_dir: None,
            last_position: None,
        }
    }
}

pub struct ConfigState(pub Mutex<AppConfig>);

impl ConfigState {
    pub fn new(config: AppConfig) -> Self {
        Self(Mutex::new(config))
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct PackSummary {
    pub id: String,
    pub name: String,
    pub author: String,
    pub version: String,
    pub preview_action: String,
    pub action_count: usize,
    pub builtin: bool,
}

pub fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("app_config_dir failed: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create config dir failed: {e}"))?;
    Ok(dir.join("config.json"))
}

fn clamp_scale(value: f64) -> f64 {
    (value.clamp(0.6, 1.5) * 100.0).round() / 100.0
}

pub fn sanitize(mut config: AppConfig) -> AppConfig {
    config.pet_scale = clamp_scale(config.pet_scale);
    config
}

pub fn load_config(app: &AppHandle) -> AppConfig {
    let Ok(path) = config_path(app) else {
        return AppConfig::default();
    };
    let Ok(text) = fs::read_to_string(&path) else {
        return AppConfig::default();
    };
    let parsed = serde_json::from_str::<AppConfig>(&text);
    match parsed {
        Ok(config) => sanitize(config),
        Err(error) => {
            eprintln!("[nibble] config.json invalid, using defaults: {error}");
            AppConfig::default()
        }
    }
}

pub fn save_config(app: &AppHandle, config: &AppConfig) -> Result<(), String> {
    let path = config_path(app)?;
    let text = serde_json::to_string_pretty(config)
        .map_err(|e| format!("serialize config failed: {e}"))?;
    fs::write(&path, text + "\n").map_err(|e| format!("write config failed: {e}"))
}

pub fn custom_packs_dir(app: &AppHandle) -> PathBuf {
    let state = app.state::<ConfigState>();
    let configured = state
        .0
        .lock()
        .ok()
        .and_then(|config| config.custom_packs_dir.clone());
    if let Some(dir) = configured {
        return PathBuf::from(dir);
    }
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("packs")
}

pub fn packs_dirs(app: &AppHandle) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(resource) = app.path().resource_dir() {
        dirs.push(resource.join("assets").join("packs"));
    }

    let mut starts: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        starts.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            starts.push(parent.to_path_buf());
        }
    }
    for start in starts {
        for ancestor in start.ancestors().take(8) {
            dirs.push(ancestor.join("assets").join("packs"));
        }
    }
    dirs.push(custom_packs_dir(app));

    let mut unique: Vec<PathBuf> = Vec::new();
    for dir in dirs {
        if dir.is_dir() && !unique.contains(&dir) {
            unique.push(dir);
        }
    }
    unique
}

pub fn find_pack_dir(app: &AppHandle, pack_name: &str) -> Option<PathBuf> {
    packs_dirs(app)
        .into_iter()
        .map(|root| root.join(pack_name))
        .find(|dir| dir.join("pack.json").is_file())
}

fn read_pack_summary(pack_dir: &Path, builtin: bool) -> Option<PackSummary> {
    let text = fs::read_to_string(pack_dir.join("pack.json")).ok()?;
    let pack: Value = serde_json::from_str(&text).ok()?;
    let id = pack.get("id")?.as_str()?.to_string();
    let actions_dir = pack
        .get("actions_dir")
        .and_then(Value::as_str)
        .unwrap_or("actions");
    let actions_path = pack_dir.join(actions_dir);
    let action_count = fs::read_dir(&actions_path)
        .ok()?
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false)
                && entry.path().join("manifest.json").is_file()
        })
        .count();
    Some(PackSummary {
        id,
        name: pack
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("未命名动作包")
            .to_string(),
        author: pack
            .get("author")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        version: pack
            .get("version")
            .and_then(Value::as_str)
            .unwrap_or("0.1.0")
            .to_string(),
        preview_action: pack
            .get("preview_action")
            .and_then(Value::as_str)
            .unwrap_or("idle_stand")
            .to_string(),
        action_count,
        builtin,
    })
}

pub fn list_packs(app: &AppHandle) -> Vec<PackSummary> {
    let custom_root = custom_packs_dir(app);
    let mut seen = std::collections::HashSet::new();
    let mut packs = Vec::new();
    for root in packs_dirs(app) {
        let builtin = root != custom_root;
        let Ok(entries) = fs::read_dir(&root) else {
            continue;
        };
        for entry in entries.filter_map(|entry| entry.ok()) {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            let Some(summary) = read_pack_summary(&dir, builtin) else {
                continue;
            };
            if seen.insert(summary.id.clone()) {
                packs.push(summary);
            }
        }
    }
    packs.sort_by(|a, b| {
        b.builtin
            .cmp(&a.builtin)
            .then_with(|| a.name.cmp(&b.name))
            .then_with(|| a.id.cmp(&b.id))
    });
    packs
}

fn merge_json(base: Value, patch: Value) -> Value {
    match (base, patch) {
        (Value::Object(mut base), Value::Object(patch)) => {
            for (key, value) in patch {
                let merged = match base.remove(&key) {
                    Some(existing) => merge_json(existing, value),
                    None => value,
                };
                base.insert(key, merged);
            }
            Value::Object(base)
        }
        (_, patch) => patch,
    }
}

fn apply_patch(app: &AppHandle, patch: Value) -> Result<AppConfig, String> {
    let state = app.state::<ConfigState>();
    let current = state
        .0
        .lock()
        .map_err(|_| "config state poisoned".to_string())?
        .clone();
    let base = serde_json::to_value(current).map_err(|e| e.to_string())?;
    let merged = merge_json(base, patch);
    let mut next: AppConfig =
        serde_json::from_value(merged).map_err(|e| format!("invalid config patch: {e}"))?;
    next = sanitize(next);

    if !next.active_pack.is_empty() && find_pack_dir(app, &next.active_pack).is_none() {
        return Err(format!("action pack not found: {}", next.active_pack));
    }
    if let Some(dir) = &next.custom_packs_dir {
        if dir.trim().is_empty() {
            next.custom_packs_dir = None;
        }
    }

    save_config(app, &next)?;
    {
        let mut guard = state
            .0
            .lock()
            .map_err(|_| "config state poisoned".to_string())?;
        *guard = next.clone();
    }
    let _ = app.emit("config-updated", &next);
    Ok(next)
}

pub fn set_flag(app: &AppHandle, key: &str, value: bool) -> Result<AppConfig, String> {
    let mut patch = serde_json::Map::new();
    patch.insert(key.to_string(), Value::Bool(value));
    apply_patch(app, Value::Object(patch))
}

pub fn snapshot(app: &AppHandle) -> AppConfig {
    app.state::<ConfigState>()
        .0
        .lock()
        .map(|config| config.clone())
        .unwrap_or_default()
}

pub fn toggle_flag(app: &AppHandle, key: &str) -> Result<AppConfig, String> {
    let value = match key {
        "gravity_enabled" => !snapshot(app).gravity_enabled,
        "docking_enabled" => !snapshot(app).docking_enabled,
        _ => return Err(format!("unknown config flag: {key}")),
    };
    set_flag(app, key, value)
}

#[tauri::command]
pub fn get_config(state: State<'_, ConfigState>) -> Result<AppConfig, String> {
    state
        .0
        .lock()
        .map(|config| config.clone())
        .map_err(|_| "config state poisoned".to_string())
}

#[tauri::command]
pub fn update_config(app: AppHandle, patch: Value) -> Result<AppConfig, String> {
    apply_patch(&app, patch)
}

#[tauri::command]
pub fn remember_position(
    app: AppHandle,
    state: State<'_, ConfigState>,
    x: i32,
    y: i32,
) -> Result<(), String> {
    let next = {
        let mut config = state
            .0
            .lock()
            .map_err(|_| "config state poisoned".to_string())?;
        config.last_position = Some(LastPosition { x, y });
        config.clone()
    };
    save_config(&app, &next)
}

#[tauri::command]
pub fn list_action_packs(app: AppHandle) -> Vec<PackSummary> {
    list_packs(&app)
}

#[tauri::command]
pub fn open_packs_dir(app: AppHandle) -> Result<(), String> {
    let dir = custom_packs_dir(&app);
    fs::create_dir_all(&dir).map_err(|e| format!("create packs dir failed: {e}"))?;
    Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("open explorer failed: {e}"))
}

fn copy_dir_all(from: &Path, to: &Path) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|e| format!("create {} failed: {e}", to.display()))?;
    for entry in fs::read_dir(from).map_err(|e| format!("read {} failed: {e}", from.display()))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let target = to.join(entry.file_name());
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target)
                .map_err(|e| format!("copy {} failed: {e}", entry.path().display()))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn import_action_pack(app: AppHandle, source_dir: String) -> Result<PackSummary, String> {
    let source = PathBuf::from(source_dir);
    let pack_json = source.join("pack.json");
    if !pack_json.is_file() {
        return Err("所选目录不是有效的动作包（缺少 pack.json）".to_string());
    }
    let pack: Value = serde_json::from_str(
        &fs::read_to_string(&pack_json).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("pack.json 无效: {e}"))?;
    let id = pack
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| "pack.json 缺少 id".to_string())?;
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("动作包 id 只能包含字母、数字、_ 和 -".to_string());
    }

    let target = custom_packs_dir(&app).join(id);
    if target.exists() {
        return Err(format!("动作包已存在：{}", target.display()));
    }
    copy_dir_all(&source, &target)?;
    read_pack_summary(&target, false).ok_or_else(|| "导入后的动作包无效".to_string())
}

pub fn open_settings(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }

    let window = WebviewWindowBuilder::new(
        app,
        "settings",
        WebviewUrl::App("index.html".into()),
    )
    .title("nibble 设置")
    .inner_size(760.0, 560.0)
    .resizable(true)
    .center()
    .build()
    .map_err(|e| format!("open settings failed: {e}"))?;
    let _ = window.eval(
        "try { history.replaceState(null, '', '?window=settings'); } catch (e) {}",
    );
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
pub fn open_settings_window(app: AppHandle) -> Result<(), String> {
    open_settings(&app)
}

pub fn reset_pet(app: &AppHandle) -> Result<WindowMetrics, String> {
    let window = app
        .get_webview_window("pet-stage")
        .ok_or_else(|| "pet-stage window not found".to_string())?;
    let passthrough = app.state::<crate::win_passthrough::PassthroughState>();
    crate::win_passthrough::clear_dock(&passthrough);
    let metrics = crate::win_window::reset_to_primary(&window)?;
    let config_state = app.state::<ConfigState>();
    if let Ok(mut config) = config_state.0.lock() {
        config.last_position = Some(LastPosition {
            x: metrics.x,
            y: metrics.y,
        });
        let _ = save_config(app, &config);
    }
    let _ = app.emit("pet-reset", ());
    Ok(metrics)
}

#[tauri::command]
pub fn reset_pet_position(app: AppHandle) -> Result<WindowMetrics, String> {
    reset_pet(&app)
}
