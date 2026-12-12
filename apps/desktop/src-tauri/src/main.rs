// Release builds on Windows would otherwise open a console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(bridge::Bridge::default())
        .invoke_handler(tauri::generate_handler![
            bridge::subscribe,
            bridge::daemon_request,
            bridge::send_input,
            bridge::restart_daemon
        ])
        .run(tauri::generate_context!())
        .expect("error while running AgentsHub");
}
