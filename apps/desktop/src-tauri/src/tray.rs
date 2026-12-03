use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Emitter, Manager, Wry};

pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    let toggle_hud = MenuItem::with_id(
        app,
        "toggle_hud",
        "显示 / 隐藏调试浮层 (Debug HUD)",
        true,
        None::<&str>,
    )?;
    let reset_position = MenuItem::with_id(
        app,
        "reset_position",
        "重置桌宠到主屏右下角",
        true,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;

    let items: Vec<&dyn IsMenuItem<Wry>> = vec![
        &toggle_hud,
        &reset_position,
        &separator,
        &quit,
    ];
    let menu = Menu::with_items(app, items.as_slice())?;

    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?;

    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("nibble")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle_hud" => {
                let _ = app.emit("toggle-hud", ());
            }
            "reset_position" => {
                if let Some(window) = app.get_webview_window("pet-stage") {
                    let _ = crate::win_window::reset_to_primary(&window);
                }
                let _ = app.emit("pet-reset", ());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;

    Ok(())
}
