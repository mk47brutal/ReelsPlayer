use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoFile {
    pub name: String,
    pub path: String,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    pub dir: String,
    pub folder: String,
    pub duration: i64,
    pub size: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResponse {
    pub videos: Vec<VideoFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedFile {
    pub name: String,
    pub uri: String,
    #[serde(default)]
    pub size: i64,
    #[serde(default)]
    pub modified: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickFolderResponse {
    #[serde(default)]
    pub cancelled: bool,
    #[serde(default)]
    pub files: Vec<PickedFile>,
    #[serde(default)]
    pub limit_reached: bool,
    #[serde(default)]
    pub too_big: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CopyDocumentResponse {
    pub path: String,
}
