use tauri::{command, AppHandle, Runtime};

use crate::models::{CopyDocumentResponse, PickFolderResponse, VideoFile};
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

#[command]
pub(crate) async fn copy_document<R: Runtime>(
    app: AppHandle<R>,
    uri: String,
) -> Result<CopyDocumentResponse> {
    app.media_store().copy_document(uri)
}

#[command]
pub(crate) async fn thumbnail<R: Runtime>(
    app: AppHandle<R>,
    uri: String,
    size: Option<u32>,
) -> Result<String> {
    app.media_store().thumbnail(uri, size.unwrap_or(320))
}

#[command]
pub(crate) async fn share<R: Runtime>(app: AppHandle<R>, uri: String, mime: Option<String>) -> Result<()> {
    app.media_store().share(uri, mime.unwrap_or_else(|| "*/*".to_string()))
}

#[command]
pub(crate) async fn clear_document_copies<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.media_store().clear_document_copies()
}
