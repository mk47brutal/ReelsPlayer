// Open a library document with the viewer app installed on the phone (WPS, Google Docs, Office, ...).
// The file's bytes go to the native side, which keeps a temporary copy and asks Android to open it.
import { invoke } from "@tauri-apps/api/core";

const MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  epub: "application/epub+zip",
  rtf: "application/rtf",
};

// Formats that get an "Open with..." button.
export const NATIVE_EXTS = new Set(Object.keys(MIME));

export const mimeForExt = (ext) => MIME[String(ext || "").toLowerCase()] || "*/*";

// Resolves true when a viewer app took the file, false when none is installed or it failed.
export async function openWithViewer(blob, name, ext) {
  try {
    const bytes = await blob.arrayBuffer();
    const opened = await invoke("plugin:doc-viewer|open_doc", bytes, {
      headers: { "x-name": encodeURIComponent(name || "document." + ext), "x-mime": mimeForExt(ext) },
    });
    return opened === true;
  } catch (e) {
    console.warn("open with viewer failed", e);
    return false;
  }
}
