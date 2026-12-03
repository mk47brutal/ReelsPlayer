use tauri::{plugin::{Builder, TauriPlugin}, Manager, Runtime};

mod models;
pub use models::*;

#[cfg(target_os = "android")]
mod android;

/// Open a document URI with the best available viewer on the device.
/// Returns Ok(true) if a viewer was found, Ok(false) if none installed.
pub fn open_document<R: Runtime>(app: &tauri::AppHandle<R>, uri: &str, mime: &str) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    return android::open_document(app, uri, mime);
    #[cfg(not(target_os = "android"))]
    return Err("doc-viewer: Android only".into());
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::<R>::new("doc-viewer")
        .invoke_handler(tauri::generate_handler![commands::open_doc])
        .build()
}

pub(crate) mod commands {
    use tauri::Runtime;
    use super::open_document;

    #[tauri::command]
    pub fn open_doc<R: Runtime>(
        app: tauri::AppHandle<R>,
        uri: String,
        mime: String,
    ) -> Result<bool, String> {
        open_document(&app, &uri, &mime)
    }
}
