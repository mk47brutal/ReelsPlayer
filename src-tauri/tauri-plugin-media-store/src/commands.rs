use tauri::{command, AppHandle, Runtime};

use crate::models::{PickFolderResponse, VideoFile};
use crate::MediaStoreExt;
use crate::Result;

#[command]
pub(crate) async fn scan_videos<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<VideoFile>> {
    app.media_store().scan_videos()
}

#[command]
pub(crate) async fn request_video_permissions<R: Runtime>(
    app: AppHandle<R>,
) -> Result<serde_json::Value> {
    app.media_store().request_video_permissions()
}

#[command]
pub(crate) async fn prepare_video<R: Runtime>(
    app: AppHandle<R>,
    uri: String,
) -> Result<String> {
    app.media_store().prepare_video(uri)
}

#[command]
pub(crate) async fn pick_document_folder<R: Runtime>(
    app: AppHandle<R>,
    extensions: Vec<String>,
) -> Result<PickFolderResponse> {
    app.media_store().pick_document_folder(extensions)
}
