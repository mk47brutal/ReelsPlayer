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
use desktop::DocViewer;
#[cfg(mobile)]
use mobile::DocViewer;

pub trait DocViewerExt<R: Runtime> {
    fn doc_viewer(&self) -> &DocViewer<R>;
}

impl<R: Runtime, T: Manager<R>> DocViewerExt<R> for T {
    fn doc_viewer(&self) -> &DocViewer<R> {
        self.state::<DocViewer<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("doc-viewer")
        .invoke_handler(tauri::generate_handler![commands::open_doc])
        .setup(|app, api| {
            #[cfg(mobile)]
            let doc_viewer = mobile::init(app, api)?;
            #[cfg(desktop)]
            let doc_viewer = desktop::init(app, api)?;
            app.manage(doc_viewer);
            Ok(())
        })
        .build()
}
