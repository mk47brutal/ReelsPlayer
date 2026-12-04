use serde::de::DeserializeOwned;
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

use crate::models::{OpenRequest, OpenResult};

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<DocViewer<R>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin("com.plugin.docviewer", "DocViewerPlugin")?;
    #[cfg(target_os = "ios")]
    let handle = {
        let _ = api;
        return Err(crate::Error::Message("doc-viewer is not available on iOS".into()));
    };
    Ok(DocViewer(handle))
}

pub struct DocViewer<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> DocViewer<R> {
    pub fn open(&self, path: String, mime: String) -> crate::Result<bool> {
        let res: OpenResult = self
            .0
            .run_mobile_plugin("openDocument", OpenRequest { path, mime })
            .map_err(crate::Error::from)?;
        Ok(res.opened)
    }
}
