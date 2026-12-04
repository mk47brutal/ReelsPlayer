use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<DocViewer<R>> {
    Ok(DocViewer(app.clone()))
}

pub struct DocViewer<R: Runtime>(AppHandle<R>);

impl<R: Runtime> DocViewer<R> {
    /// Desktop has no intent system; the in-app reader is used there.
    pub fn open(&self, _path: String, _mime: String) -> crate::Result<bool> {
        Ok(false)
    }
}
