mod asset_loader;
mod tray;
mod win_passthrough;
mod win_window;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(win_passthrough::PassthroughState::default())
        .invoke_handler(tauri::generate_handler![
            asset_loader::load_action_pack,
            win_window::get_window_metrics,
            win_window::move_window_physical,
            win_window::set_focusable,
            win_window::reset_pet_to_primary,
            win_passthrough::set_interactive_regions,
            win_passthrough::begin_drag,
        ])
        .setup(|app| {
            let window = app
                .get_webview_window("pet-stage")
                .ok_or_else(|| "pet-stage window not found".to_string())?;

            win_window::setup_pet_window(&window)?;
            win_passthrough::spawn(app.handle().clone(), window.clone());
            tray::setup(app)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running nibble");
}
