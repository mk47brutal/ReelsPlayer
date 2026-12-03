/**
 * doc-viewer.js — thin JS wrapper around the tauri-plugin-doc-viewer Rust plugin.
 *
 * Fires an Android ACTION_VIEW intent so the user's installed document viewer
 * (WPS, Google Docs, Microsoft Office, Files, etc.) handles the file natively.
 *
 * Usage:
 *   import { openWithViewer, mimeForExt } from "./doc-viewer.js";
 *   const handled = await openWithViewer(contentUri, "pdf");
 *   if (!handled) toast("No document viewer installed");
 */

import { invoke } from "@tauri-apps/api/core";

/** Map file extension → MIME type for the intent. */
const MIME_MAP = {
  pdf:      "application/pdf",
  doc:      "application/msword",
  docx:     "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  docm:     "application/vnd.ms-word.document.macroEnabled.12",
  xls:      "application/vnd.ms-excel",
  xlsx:     "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm:     "application/vnd.ms-excel.sheet.macroEnabled.12",
  ppt:      "application/vnd.ms-powerpoint",
  pptx:     "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pptm:     "application/vnd.ms-powerpoint.presentation.macroEnabled.12",
  rtf:      "application/rtf",
  txt:      "text/plain",
  csv:      "text/csv",
  html:     "text/html",
  htm:      "text/html",
  xml:      "text/xml",
  json:     "application/json",
  epub:     "application/epub+zip",
  md:       "text/markdown",
  markdown: "text/markdown",
};

/** Returns the MIME type for a file extension, or "*\/*" as fallback. */
export function mimeForExt(ext) {
  return MIME_MAP[(ext || "").toLowerCase()] ?? "*/*";
}

/**
 * Ask Android to open a document URI with the user's preferred viewer.
 *
 * @param {string} uri   - Android content:// or file:// URI
 * @param {string} ext   - file extension (e.g. "pdf", "docx")
 * @returns {Promise<boolean>} true if a viewer handled it, false if none found
 */
export async function openWithViewer(uri, ext) {
  const mime = mimeForExt(ext);
  try {
    const handled = await invoke("plugin:doc-viewer|open_doc", { uri, mime });
    return !!handled;
  } catch (e) {
    console.warn("doc-viewer:", e);
    return false;
  }
}

/** File extensions that we prefer to open natively rather than in-app. */
export const NATIVE_EXTS = new Set([
  "pdf", "doc", "docx", "docm",
  "xls", "xlsx", "xlsm",
  "ppt", "pptx", "pptm",
  "rtf", "epub",
]);
