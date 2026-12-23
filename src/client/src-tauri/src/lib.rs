mod ai;
mod chats;
mod projects;
mod update;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            greet,
            ai::ai_sync,
            projects::project_clone_state,
            projects::project_open_chat,
            projects::claude_env,
            projects::project_show_folder,
            projects::project_remove_clone,
            projects::project_prune_clones,
            projects::project_bundle_folder,
            update::app_update_check,
            update::app_update,
            update::app_log_error,
            chats::chat_list,
            chats::chat_attach,
            chats::chat_write,
            chats::chat_resize,
            chats::chat_detach,
            chats::chat_end,
            chats::chat_links,
            chats::chat_start
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
