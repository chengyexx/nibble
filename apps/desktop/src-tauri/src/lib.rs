mod asset_loader;
mod config;
mod pet_menu;
mod tray;
mod win_docking;
mod win_passthrough;
mod win_window;

use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(win_passthrough::PassthroughState::default())
        .invoke_handler(tauri::generate_handler![
            asset_loader::load_action_pack,
            config::get_config,
            config::update_config,
            config::remember_position,
            config::list_action_packs,
            config::import_action_pack,
            config::open_packs_dir,
            config::open_settings_window,
            config::reset_pet_position,
            pet_menu::show_pet_menu,
            win_window::get_window_metrics,
            win_window::move_window_physical,
            win_window::set_focusable,
            win_window::reset_pet_to_primary,
            win_passthrough::set_interactive_regions,
            win_passthrough::begin_drag,
        ])
        .on_menu_event(|app, event| match event.id().as_ref() {
            "pet_settings" => {
                let _ = config::open_settings(app);
            }
            "pet_gravity" => {
                let _ = config::toggle_flag(app, "gravity_enabled");
            }
            "pet_docking" => {
                let _ = config::toggle_flag(app, "docking_enabled");
            }
            "pet_hud" => {
                let _ = app.emit("toggle-hud", ());
            }
            "pet_reset" => {
                let _ = config::reset_pet(app);
            }
            "pet_quit" => app.exit(0),
            _ => {}
        })
        .setup(|app| {
            let config = config::load_config(app.handle());
            app.manage(config::ConfigState::new(config));

            let window = app
                .get_webview_window("pet-stage")
                .ok_or_else(|| "pet-stage window not found".to_string())?;

            win_window::setup_pet_window(&window)?;
            win_window::register_hotkey(&window, app.handle())?;
            win_passthrough::spawn(app.handle().clone(), window.clone());
            tray::setup(app)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running nibble");
}
