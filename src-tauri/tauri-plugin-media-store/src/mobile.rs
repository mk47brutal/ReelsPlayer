use serde::{de::DeserializeOwned, Serialize};
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

use crate::models::{CopyDocumentResponse, PickFolderResponse, ScanResponse, VideoFile};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_media_store);

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<MediaStore<R>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin(
        "com.plugin.media_store",
        "MediaStorePlugin",
    )?;

    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_media_store)?;

    Ok(MediaStore(handle))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PermissionRequest {
    permissions: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PrepareVideoArgs {
    uri: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ThumbnailArgs {
    uri: String,
    size: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareArgs {
    uri: String,
    mime: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PickFolderArgs {
    extensions: Vec<String>,
}

pub struct MediaStore<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> MediaStore<R> {
    pub fn scan_videos(&self) -> crate::Result<Vec<VideoFile>> {
        let response: ScanResponse = self
            .0
            .run_mobile_plugin("scanVideos", ())
            .map_err(crate::Error::from)?;

        Ok(response.videos)
    }

    pub fn request_video_permissions(&self) -> crate::Result<serde_json::Value> {
        self.0
            .run_mobile_plugin(
                "requestPermissions",
                PermissionRequest {
                    permissions: vec!["videos".to_string()],
                },
            )
            .map_err(crate::Error::from)
    }

    pub fn prepare_video(&self, uri: String) -> crate::Result<String> {
        self.0
            .run_mobile_plugin("prepareVideo", PrepareVideoArgs { uri })
            .map_err(crate::Error::from)
    }

    pub fn copy_document(&self, uri: String) -> crate::Result<CopyDocumentResponse> {
        self.0
            .run_mobile_plugin("copyDocument", PrepareVideoArgs { uri })
            .map_err(crate::Error::from)
    }

    pub fn thumbnail(&self, uri: String, size: u32) -> crate::Result<String> {
        self.0
            .run_mobile_plugin("thumbnail", ThumbnailArgs { uri, size })
            .map_err(crate::Error::from)
    }

    pub fn share(&self, uri: String, mime: String) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("share", ShareArgs { uri, mime })
            .map(|_| ())
            .map_err(crate::Error::from)
    }

    pub fn clear_document_copies(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("clearDocumentCopies", ())
            .map(|_| ())
            .map_err(crate::Error::from)
    }

    pub fn pick_document_folder(&self, extensions: Vec<String>) -> crate::Result<PickFolderResponse> {
        self.0
            .run_mobile_plugin("pickDocumentFolder", PickFolderArgs { extensions })
            .map_err(crate::Error::from)
    }
}
