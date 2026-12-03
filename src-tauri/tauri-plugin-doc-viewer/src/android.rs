use tauri::Runtime;

pub fn open_document<R: Runtime>(app: &tauri::AppHandle<R>, uri: &str, mime: &str) -> Result<bool, String> {
    // Delegate to the Kotlin side via Tauri's Android plugin bridge.
    // The Kotlin DocViewerPlugin.openDocument() fires ACTION_VIEW and returns
    // true when a viewer handled the intent, false when none was found.
    let result = app
        .run_mobile_plugin::<bool>("doc-viewer", "openDocument", serde_json::json!({ "uri": uri, "mime": mime }))
        .map_err(|e| format!("doc-viewer bridge error: {e}"))?;
    Ok(result)
}
