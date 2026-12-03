use std::fs;
use std::path::{Component, Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize)]
pub struct ActionAsset {
    pub manifest: Value,
    pub sprite_data_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PackResponse {
    pub pack: Value,
    pub actions: Vec<ActionAsset>,
}

fn read_json(path: &Path) -> Result<Value, String> {
    let text = fs::read_to_string(path)
        .map_err(|e| format!("failed to read {}: {e}", path.display()))?;
    serde_json::from_str(&text)
        .map_err(|e| format!("invalid JSON in {}: {e}", path.display()))
}

fn safe_pack_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn safe_relative_dir(value: &str) -> bool {
    let path = Path::new(value);
    !path.is_absolute()
        && path
            .components()
            .all(|part| matches!(part, Component::Normal(_) | Component::CurDir))
}

fn locate_packs_root(app: &AppHandle, pack_name: &str) -> Option<PathBuf> {
    if let Ok(resource_dir) = app.path().resource_dir() {
        let candidate = resource_dir.join("assets").join("packs");
        if candidate.join(pack_name).join("pack.json").is_file() {
            return Some(candidate);
        }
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
            let candidate = ancestor.join("assets").join("packs");
            if candidate.join(pack_name).join("pack.json").is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

#[tauri::command]
pub fn load_action_pack(app: AppHandle, pack_name: String) -> Result<PackResponse, String> {
    if !safe_pack_name(&pack_name) {
        return Err(format!("invalid pack name: {pack_name}"));
    }

    let packs_root = locate_packs_root(&app, &pack_name)
        .ok_or_else(|| format!("asset pack not found: {pack_name}"))?;
    let pack_dir = packs_root.join(&pack_name);
    let pack = read_json(&pack_dir.join("pack.json"))?;

    let actions_dir_name = pack
        .get("actions_dir")
        .and_then(Value::as_str)
        .unwrap_or("actions");
    if !safe_relative_dir(actions_dir_name) {
        return Err(format!("invalid actions_dir: {actions_dir_name}"));
    }
    let actions_dir = pack_dir.join(actions_dir_name);

    let mut action_dirs: Vec<PathBuf> = fs::read_dir(&actions_dir)
        .map_err(|e| format!("failed to read {}: {e}", actions_dir.display()))?
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false))
        .map(|entry| entry.path())
        .collect();
    action_dirs.sort();

    let mut actions = Vec::with_capacity(action_dirs.len());
    for dir in action_dirs {
        let manifest = read_json(&dir.join("manifest.json"))?;
        let sprite_bytes = fs::read(dir.join("sprite.webp"))
            .map_err(|e| format!("failed to read sprite in {}: {e}", dir.display()))?;
        let sprite_data_url = format!(
            "data:image/webp;base64,{}",
            STANDARD.encode(sprite_bytes)
        );
        actions.push(ActionAsset {
            manifest,
            sprite_data_url,
        });
    }

    if actions.is_empty() {
        return Err(format!("pack has no actions: {}", pack_dir.display()));
    }

    Ok(PackResponse { pack, actions })
}
