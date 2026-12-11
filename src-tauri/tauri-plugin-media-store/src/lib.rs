use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

pub use models::*;
#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

mod commands;
mod error;
mod models;

pub use error::{Error, Result};

#[cfg(desktop)]
use desktop::MediaStore;
#[cfg(mobile)]
use mobile::MediaStore;

pub trait MediaStoreExt<R: Runtime> {
    fn media_store(&self) -> &MediaStore<R>;
}

impl<R: Runtime, T: Manager<R>> MediaStoreExt<R> for T {
    fn media_store(&self) -> &MediaStore<R> {
        self.state::<MediaStore<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("media-store")
        .invoke_handler(tauri::generate_handler![
            commands::scan_videos,
            commands::request_video_permissions,
            commands::prepare_video,
            commands::pick_document_folder,
            commands::copy_document,
            commands::clear_document_copies,
            commands::thumbnail,
            commands::share
        ])
        .setup(|app, api| {
            #[cfg(mobile)]
            let media_store = mobile::init(app, api)?;
            #[cfg(desktop)]
            let media_store = desktop::init(app, api)?;
            app.manage(media_store);
            Ok(())
        })
        .build()
}
