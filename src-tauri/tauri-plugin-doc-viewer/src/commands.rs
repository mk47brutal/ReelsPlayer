use tauri::{
    command,
    ipc::{InvokeBody, Request},
    AppHandle, Manager, Runtime,
};

use crate::{DocViewerExt, Error, Result};

/// Percent-decoding for the file name header (JS sends it with encodeURIComponent).
fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A file name that cannot escape the folder and keeps its extension.
fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, ' ' | '.' | '_' | '-') { c } else { '_' })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.').to_string();
    let chars: Vec<char> = cleaned.chars().collect();
    let cleaned: String = if chars.len() > 120 { chars[chars.len() - 120..].iter().collect() } else { cleaned };
    if cleaned.is_empty() { "document".into() } else { cleaned }
}

/// The page sends the file's bytes as the raw request body, with its name and MIME type in
/// headers. The bytes go to the app's cache folder (shared through the app's FileProvider) and
/// Android is asked to open that copy with whatever viewer the person has installed.
#[command]
pub(crate) async fn open_doc<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<bool> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(Error::Message("expected the file's bytes".into()));
    };
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string()
    };
    let name = safe_name(&pct_decode(&header("x-name")));
    let mime = {
        let m = header("x-mime");
        if m.is_empty() { "*/*".to_string() } else { m }
    };

    let dir = app
        .path()
        .cache_dir()
        .map_err(|e| Error::Message(e.to_string()))?
        .join("doc-view");
    let _ = std::fs::remove_dir_all(&dir); // only the file being opened is kept
    std::fs::create_dir_all(&dir)?;
    let file = dir.join(name);
    std::fs::write(&file, bytes)?;

    app.doc_viewer().open(file.to_string_lossy().into_owned(), mime)
}
