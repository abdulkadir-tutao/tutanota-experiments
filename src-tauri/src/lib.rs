pub mod commands;
pub mod keystore;
pub mod state;

use tauri::Manager;

use crate::state::AppState;

/// Shared desktop and mobile Tauri v2 application entry point.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|err| format!("failed to resolve app_data_dir: {err}"))?;

            let cipher_key = keystore::load_or_create_db_key(&app_data_dir)?;
            let state = AppState::initialize(&app_data_dir, cipher_key)?;
            state.spawn_background_init();
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_folders,
            commands::get_mail_slice_raw,
            commands::search_mails,
            commands::get_mail_body,
            commands::get_attachment_bytes,
            commands::enqueue_mutation,
            commands::subscribe_updates,
            commands::seed_mock_data,
            commands::login_tuta,
            commands::trigger_sync,
            commands::get_translations,
            commands::list_locales,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tuta Mail Tauri application");
}
