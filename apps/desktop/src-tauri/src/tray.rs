use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Wry};

pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    let open_settings = MenuItem::with_id(
        app,
        "open_settings",
        "设置与动作包...",
        true,
        None::<&str>,
    )?;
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
        &open_settings,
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
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::DoubleClick { .. } = event {
                let _ = crate::config::open_settings(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open_settings" => {
                let _ = crate::config::open_settings(app);
            }
            "toggle_hud" => {
                let _ = app.emit("toggle-hud", ());
            }
            "reset_position" => {
                let _ = crate::config::reset_pet(app);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;

    Ok(())
}
