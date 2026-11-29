const COMMANDS: &[&str] = &[
    "scan_videos",
    "request_video_permissions",
    "prepare_video",
    "pick_document_folder",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
