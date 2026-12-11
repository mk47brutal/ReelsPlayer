const COMMANDS: &[&str] = &[
    "scan_videos",
    "request_video_permissions",
    "prepare_video",
    "pick_document_folder",
    "copy_document",
    "clear_document_copies",
    "thumbnail",
    "share",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
