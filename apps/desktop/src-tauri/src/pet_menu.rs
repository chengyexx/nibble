use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, WebviewWindow, Wry};

use crate::config;

pub fn show_menu(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    let config = config::snapshot(app);

    let settings = MenuItem::with_id(
        app,
        "pet_settings",
        "设置与动作包...",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let gravity = CheckMenuItem::with_id(
        app,
        "pet_gravity",
        "重力下落",
        true,
        config.gravity_enabled,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let docking = CheckMenuItem::with_id(
        app,
        "pet_docking",
        "窗口顶边吸附",
        true,
        config.docking_enabled,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let hud = MenuItem::with_id(
        app,
        "pet_hud",
        "显示 / 隐藏 Debug HUD (Ctrl+Shift+D)",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let reset = MenuItem::with_id(
        app,
        "pet_reset",
        "重置到主屏右下角",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let quit = MenuItem::with_id(app, "pet_quit", "退出 nibble", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let separator = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;

    let items: Vec<&dyn IsMenuItem<Wry>> = vec![
        &settings,
        &gravity,
        &docking,
        &hud,
        &reset,
        &separator,
        &quit,
    ];
    let menu = Menu::with_items(app, items.as_slice()).map_err(|e| e.to_string())?;
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn show_pet_menu(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    show_menu(&app, &window)
}
