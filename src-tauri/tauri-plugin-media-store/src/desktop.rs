use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::models::{CopyDocumentResponse, PickFolderResponse, VideoFile};

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<MediaStore<R>> {
    Ok(MediaStore(app.clone()))
}

pub struct MediaStore<R: Runtime>(AppHandle<R>);

impl<R: Runtime> MediaStore<R> {
    pub fn scan_videos(&self) -> crate::Result<Vec<VideoFile>> {
        Ok(Vec::new())
    }

    pub fn request_video_permissions(&self) -> crate::Result<serde_json::Value> {
        Ok(serde_json::json!({ "granted": true }))
    }

    pub fn prepare_video(&self, uri: String) -> crate::Result<String> {
        Ok(uri)
    }

    pub fn copy_document(&self, uri: String) -> crate::Result<CopyDocumentResponse> {
        Ok(CopyDocumentResponse { path: uri })
    }

    pub fn thumbnail(&self, uri: String, _size: u32) -> crate::Result<String> {
        // Desktop shows the file itself; there is no thumbnail cache.
        Ok(uri)
    }

    pub fn share(&self, _uri: String, _mime: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn clear_document_copies(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn pick_document_folder(&self, _extensions: Vec<String>) -> crate::Result<PickFolderResponse> {
        // Desktop uses the normal file picker in the Docs screen instead.
        Ok(PickFolderResponse { cancelled: true, files: Vec::new(), limit_reached: false, too_big: 0 })
    }
}
