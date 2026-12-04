const COMMANDS: &[&str] = &["open_doc"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
