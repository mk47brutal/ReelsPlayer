use serde::Serialize;
use std::path::Path;
use tauri::Manager;

#[derive(Serialize)]
struct VideoFile {
    name: String,
    path: String,
}

// Folders that never hold a person's media but can be huge (and slow to walk).
const SKIP_DIRS: &[&str] = &[
    "node_modules",
    "$recycle.bin",
    "system volume information",
    "appdata",
    "windows",
    "program files",
    "program files (x86)",
];

fn walk(dir: &Path, exts: &[&str], out: &mut Vec<VideoFile>, depth: u32) {
    if depth > 12 {
        return;
    }

    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };

    for entry in rd.flatten() {
        let p = entry.path();
        // file_type() does not follow links, so a linked folder can't send the scan in circles
        let Ok(ft) = entry.file_type() else { continue };

        if ft.is_dir() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name.starts_with('.') || SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            walk(&p, exts, out, depth + 1);
        } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            if exts.contains(&ext.to_lowercase().as_str()) {
                out.push(VideoFile {
                    name: entry.file_name().to_string_lossy().into_owned(),
                    path: p.to_string_lossy().into_owned(),
                });
            }
        }
    }
}

// async + spawn_blocking: a big folder is walked on a worker thread, so the window never freezes
#[tauri::command]
async fn scan_folder(app: tauri::AppHandle, path: String) -> Result<Vec<VideoFile>, String> {
    // The app may only show files from folders you chose: this one is allowed when you add or rescan
    // it (the built-in list covers just the phone's media storage and the app's own cache).
    if Path::new(&path).is_dir() {
        let _ = app.asset_protocol_scope().allow_directory(&path, true);
    }

    tauri::async_runtime::spawn_blocking(move || {
        let p = Path::new(&path);

        if !p.is_dir() {
            return Err(format!("Not a folder: {}", path));
        }

        // videos, music and photos (main.js sorts them into Videos / Music / Photos by file type)
        let exts = [
            "mp4", "mkv", "webm", "mov", "avi", "m4v", "mp3", "m4a", "aac", "flac", "wav", "ogg",
            "oga", "opus", "wma", "amr", "jpg", "jpeg", "png", "webp", "gif", "bmp", "avif",
            "heic", "heif",
        ];
        let mut out = Vec::new();

        walk(p, &exts, &mut out, 0);
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

        Ok(out)
    })
    .await
    .map_err(|e| format!("Scan failed: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_media_store::init())
        .plugin(tauri_plugin_doc_viewer::init())
        .invoke_handler(tauri::generate_handler![scan_folder])
        .run(tauri::generate_context!())
        .expect("error while running ReelPlay");
}
