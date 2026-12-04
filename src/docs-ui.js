// Documents screen: self-organizing library, search, review queue, duplicates, collections and a reader.
// It is a full-screen overlay on top of the player, so it never touches the reels code.
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import * as L from "./lib.js";
import { RICH_FORMATS, mountRichReader } from "./reader.js";
import { mountPdfView } from "./pdf-view.js";
import { CATEGORIES, TYPES, ONTOLOGY } from "./classify.js";
import { SUPPORTED, loadPdfJs } from "./extract.js";
import { openWithViewer, NATIVE_EXTS } from "./doc-viewer.js";

const { lib } = L;
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const SUBJECTS = ONTOLOGY.map((o) => o.subject);
const WORKING_LABEL = { queued: "Waiting\u2026", extracting: "Reading the file\u2026", analyzing: "Understanding the content\u2026", organizing: "Filing it\u2026" };
const ACCEPT = SUPPORTED.map((e) => "." + e).join(",");
const IS_ANDROID = /Android/i.test(navigator.userAgent);
let scanning = false;

let root = null, body = null, titleEl = null, backBtn = null, stack = [{ t: "home" }], query = "", pdfDoc = null, readerCleanup = null, built = false;

const CSS = `
#docsApp{position:fixed;inset:0;z-index:3000;display:none;flex-direction:column;background:var(--bg,#0a0b10);color:#fff;font-family:inherit;-webkit-tap-highlight-color:transparent}
#docsApp.open{display:flex}
#docsApp.rich .dx-h{display:none}
#docsApp.rich .rr-top{padding-top:calc(max(env(safe-area-inset-top,0px),10px) + 6px)}
#docsApp.rich .rr-find{top:calc(max(env(safe-area-inset-top,0px),10px) + 61px)}
#docsApp.rich .rr-page{padding-top:calc(env(safe-area-inset-top,0px) + 86px)}
:where(#docsApp button){font:inherit;color:inherit;background:none;border:0;cursor:pointer}
.dx-h{display:flex;align-items:center;gap:6px;padding:calc(max(env(safe-area-inset-top,0px),10px) + 6px) 10px 8px;border-bottom:1px solid var(--line,rgba(255,255,255,.08))}
.dx-h .ttl{flex:1;font-size:18px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dx-ib{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:20px;background:var(--card,#14151d)!important}
.dx-ib:active{filter:brightness(1.4)}
.dx-body{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:12px 14px calc(env(safe-area-inset-bottom,0px) + 28px)}
.dx-search{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:14px;border:1px solid var(--line,rgba(255,255,255,.1));background:var(--card,#14151d);color:#fff;font:inherit;font-size:15px;outline:none}
.dx-search:focus{border-color:var(--accent,#fe2c55)}
.dx-sec{margin:18px 0 8px;font-size:12px;letter-spacing:.8px;text-transform:uppercase;color:var(--mut,#9ba0b0);display:flex;justify-content:space-between;align-items:center}
.dx-sec button{color:var(--accent,#fe2c55)!important;font-size:12px;text-transform:none;letter-spacing:0}
.dx-card{background:var(--card,#14151d);border:1px solid var(--line,rgba(255,255,255,.07));border-radius:16px;padding:12px 14px;margin:8px 0}
.dx-row{display:flex;gap:12px;align-items:center;padding:11px 12px;margin:7px 0;border-radius:14px;background:var(--card,#14151d);border:1px solid var(--line,rgba(255,255,255,.07));cursor:pointer;width:100%;text-align:left;box-sizing:border-box}
.dx-row:active{filter:brightness(1.25)}
.dx-fmt{flex:none;width:42px;height:50px;border-radius:9px;background:var(--card2,#1c1d27);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;letter-spacing:.5px;color:var(--accent,#fe2c55)}
.dx-main{flex:1;min-width:0}
.dx-nm{font-size:14.5px;font-weight:650;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-height:1.25}
.dx-sub{font-size:12px;color:var(--mut,#9ba0b0);margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dx-snip{font-size:12.5px;color:#c9cbd6;margin-top:4px;line-height:1.35}
.dx-bar{height:3px;border-radius:2px;background:rgba(255,255,255,.12);margin-top:7px;overflow:hidden}
.dx-bar i{display:block;height:100%;background:var(--accent,#fe2c55)}
.dx-badge{display:inline-block;padding:2px 7px;border-radius:8px;font-size:10.5px;font-weight:700;margin-left:6px;vertical-align:middle;background:rgba(255,255,255,.1)}
.dx-badge.warn{background:rgba(255,176,32,.18);color:#ffb020}
.dx-badge.bad{background:rgba(255,80,80,.2);color:#ff6b6b}
.dx-badge.ok{background:rgba(70,200,120,.18);color:#58d68d}
.dx-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
.dx-cat{padding:14px;border-radius:16px;background:var(--card,#14151d);border:1px solid var(--line,rgba(255,255,255,.07));text-align:left!important;width:100%}
.dx-cat b{display:block;font-size:14.5px}.dx-cat span{font-size:12px;color:var(--mut,#9ba0b0)}
.dx-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.dx-chip{padding:6px 11px;border-radius:999px;background:var(--card2,#1c1d27)!important;font-size:12.5px;border:1px solid var(--line,rgba(255,255,255,.08))!important}
.dx-chip.on{background:var(--accent,#fe2c55)!important;border-color:transparent!important}
.dx-btn{padding:11px 16px;border-radius:12px;background:var(--accent,#fe2c55)!important;font-weight:700;font-size:14px}
.dx-btn.ghost{background:var(--card2,#1c1d27)!important}
.dx-btn.danger{background:rgba(255,80,80,.16)!important;color:#ff7b7b}
.dx-acts{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}
.dx-empty{text-align:center;padding:44px 18px;color:var(--mut,#9ba0b0);line-height:1.5}
.dx-empty b{display:block;color:#fff;font-size:17px;margin-bottom:6px}
.dx-sel,.dx-in{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:12px;border:1px solid var(--line,rgba(255,255,255,.1));background:var(--card2,#1c1d27);color:#fff;font:inherit;font-size:14px;margin:4px 0 10px}
.dx-lbl{font-size:12px;color:var(--mut,#9ba0b0)}
.dx-why{margin:6px 0 0;padding-left:18px;color:#c9cbd6;font-size:13px;line-height:1.45}
.dx-sum{font-size:14px;line-height:1.5;color:#dcdde6}
.dx-toast{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 28px);transform:translateX(-50%);background:#000c;padding:10px 16px;border-radius:12px;font-size:13px;z-index:3100;max-width:86vw;text-align:center}
.dx-rd{position:absolute;inset:0;overflow:auto;-webkit-overflow-scrolling:touch;background:#101118}
.dx-pg{margin:10px auto;background:#fff;position:relative;max-width:100%}
.dx-pg canvas{display:block;width:100%;height:auto}
.dx-text{max-width:760px;margin:0 auto;padding:18px 18px 80px;line-height:1.7;color:#e8e9ef;white-space:pre-wrap;word-wrap:break-word}
.dx-rdwrap{position:relative;flex:1;min-height:0}
.dx-pgn{position:absolute;right:12px;bottom:calc(env(safe-area-inset-bottom,0px) + 14px);background:#000b;border-radius:10px;padding:5px 10px;font-size:12px;pointer-events:none}
`
/* Mi Doc Viewer-inspired document browser */
#docsApp{
 --mi-bg:#f7f7f8;--mi-surface:#fff;--mi-line:#e7e7e9;--mi-text:#17181b;--mi-muted:#7d7f86;--mi-blue:#1677ff;
 background:var(--mi-bg)!important;color:var(--mi-text)!important;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;
}
#docsApp .dx-h{height:64px;padding:calc(env(safe-area-inset-top,0px) + 8px) 16px 8px;background:#fff;border-bottom:1px solid var(--mi-line);gap:10px}
#docsApp .dx-h .ttl{font-size:20px;font-weight:650;letter-spacing:-.02em;text-align:center}
#docsApp .dx-ib{width:40px;height:40px;border-radius:20px;background:transparent!important;color:#36383d!important}
#docsApp .dx-ib:hover{background:#f0f1f3!important}
#docsApp .dx-body{padding:0 16px calc(env(safe-area-inset-bottom,0px) + 30px);background:var(--mi-bg);color:var(--mi-text)}
#docsApp .dx-search{margin:14px 0 12px;height:44px;padding:0 14px;border-radius:12px;border:0;background:#ececef;color:var(--mi-text);font-size:14px}
#docsApp .dx-search::placeholder{color:#96989e}
#docsApp .dx-sec{margin:20px 0 10px;color:#5f6269;font-size:13px;letter-spacing:0;text-transform:none;font-weight:600}
#docsApp .dx-sec button{color:var(--mi-blue)!important;font-weight:500}
#docsApp .dx-chips{gap:0;margin:0 0 12px;flex-wrap:nowrap;overflow:auto;scrollbar-width:none}
#docsApp .dx-chips::-webkit-scrollbar{display:none}
#docsApp .dx-chip{flex:0 0 auto;padding:9px 17px;border:0!important;border-radius:0;background:transparent!important;color:#62656b!important;font-size:14px;font-weight:500;position:relative}
#docsApp .dx-chip:first-child{padding-left:0}
#docsApp .dx-chip.on{color:var(--mi-blue)!important}
#docsApp .dx-chip.on:after{content:"";position:absolute;left:50%;bottom:1px;width:20px;height:2px;transform:translateX(-50%);border-radius:2px;background:var(--mi-blue)}
#docsApp .dx-doc-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px 14px;margin-top:4px}
#docsApp .dx-doc-grid .dx-row{margin:0}
#docsApp .dx-row.dx-doc{display:block;padding:0;border:0;background:transparent;border-radius:0;text-align:left;min-width:0}
#docsApp .dx-doc .dx-fmt{width:100%;height:154px;border-radius:3px;background:#fff;border:1px solid #e2e3e6;box-shadow:0 1px 3px rgba(20,25,35,.08);position:relative;overflow:hidden;padding:0;display:block;font-size:0}
#docsApp .dx-doc .dx-fmt:before{content:"";position:absolute;inset:0 0 auto 0;height:5px;background:#1677ff;opacity:.9}
#docsApp .dx-doc[data-format="pdf"] .dx-fmt:before{background:#e74b4b}
#docsApp .dx-doc[data-format="docx"] .dx-fmt:before{background:#2b6de5}
#docsApp .dx-doc[data-format="xlsx"] .dx-fmt:before{background:#2da66b}
#docsApp .dx-doc[data-format="pptx"] .dx-fmt:before{background:#e87932}
#docsApp .dx-doc .dx-fmt:after{content:"";position:absolute;left:12px;right:12px;top:26px;height:82px;background:repeating-linear-gradient(to bottom,#e4e6ea 0,#e4e6ea 1px,transparent 1px,transparent 12px);opacity:.85}
#docsApp .dx-doc .dx-main{display:block;padding:8px 1px 0}
#docsApp .dx-doc .dx-nm{font-size:13px;font-weight:500;line-height:1.25;color:var(--mi-text);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#docsApp .dx-doc .dx-sub{font-size:11px;color:var(--mi-muted);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#docsApp .dx-doc .dx-bar{height:2px;margin-top:6px;background:#e6e7e9}
#docsApp .dx-doc .dx-bar i{background:var(--mi-blue)}
#docsApp .dx-doc .dx-badge,#docsApp .dx-doc .hrt{display:none}
#docsApp .dx-card{background:#fff;border:1px solid var(--mi-line);border-radius:12px;padding:14px;margin:10px 0;color:var(--mi-text)}
#docsApp .dx-btn{background:var(--mi-blue)!important;border-radius:10px;font-weight:600}
#docsApp .dx-btn.ghost{background:#ececef!important;color:#34363b!important}
#docsApp .dx-cat{background:#fff;border:1px solid var(--mi-line);border-radius:10px;color:var(--mi-text)}
#docsApp .dx-empty{color:var(--mi-muted)}
#docsApp .dx-empty b{color:var(--mi-text)}
#docsApp .dx-sel,#docsApp .dx-in{background:#fff;color:var(--mi-text);border-color:var(--mi-line)}
#docsApp .dx-toast{background:#222;color:#fff;border-radius:9px}#docsApp .dx-rd{background:#f1f1f3}
#docsApp .dx-pg{box-shadow:0 1px 4px rgba(0,0,0,.12)}
#docsApp.rich .rr{background:#f7f7f8;color:#17181b}
#docsApp.rich .rr-top{background:#fff;border-bottom:1px solid #e7e7e9}
#docsApp.rich .rr-bot{background:rgba(255,255,255,.96);border-top:1px solid #e7e7e9}
#docsApp.rich .rr-b{color:#24262a}
#docsApp.rich .rr-page{background:#fff;box-shadow:0 1px 5px rgba(0,0,0,.08)}
#docsApp.rich .rr-find{background:#fff;border:1px solid #e7e7e9}
@media (max-width:560px){#docsApp .dx-doc-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:18px 10px}#docsApp .dx-doc .dx-fmt{height:138px}}
@media (min-width:900px){#docsApp .dx-body{max-width:1100px;width:100%;margin:0 auto}#docsApp .dx-doc-grid{grid-template-columns:repeat(5,minmax(0,1fr))}}
`;

function css() {
  if (document.getElementById("docsCss")) return;
  const s = document.createElement("style");
  s.id = "docsCss";
  s.textContent = CSS;
  document.head.appendChild(s);
}
let toastT = 0;
function toast(msg, ms = 2400) {
  document.querySelectorAll(".dx-toast").forEach((x) => x.remove());
  const t = el("div", "dx-toast", esc(msg));
  document.body.appendChild(t);
  clearTimeout(toastT);
  toastT = setTimeout(() => t.remove(), ms);
  setTimeout(() => t.remove(), ms + 50);
}

/* ---------- shell ---------- */
function build() {
  if (built) return;
  built = true;
  css();
  root = el("div");
  root.id = "docsApp";
  root.innerHTML = `<div class="dx-h"><button class="dx-ib" id="dxBack" aria-label="Back">\u2190</button><div class="ttl" id="dxTitle">Documents</div>${IS_ANDROID ? '<button class="dx-ib" id="dxScan" aria-label="Scan a folder for documents"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/></svg></button>' : ""}<button class="dx-ib" id="dxAdd" aria-label="Add documents">\uFF0B</button><button class="dx-ib" id="dxClose" aria-label="Close">\u2715</button></div><div class="dx-body" id="dxBody"></div><input type="file" id="dxFile" multiple${IS_ANDROID ? "" : ` accept="${ACCEPT}"`} hidden>`;
  document.body.appendChild(root);
  body = root.querySelector("#dxBody");
  titleEl = root.querySelector("#dxTitle");
  backBtn = root.querySelector("#dxBack");
  const file = root.querySelector("#dxFile");
  backBtn.onclick = back;
  root.querySelector("#dxClose").onclick = close;
  root.querySelector("#dxAdd").onclick = () => file.click();
  const scanBtn = root.querySelector("#dxScan");
  if (scanBtn) scanBtn.onclick = scanFolder;
  file.onchange = async () => { const fs = [...file.files]; file.value = ""; await addFiles(fs); };
  root.addEventListener("dragover", (e) => e.preventDefault());
  root.addEventListener("drop", async (e) => { e.preventDefault(); if (e.dataTransfer && e.dataTransfer.files.length) await addFiles([...e.dataTransfer.files]); });
  // phone Back button: close the reader's open panel, then go back one Documents screen, then close Documents
  const phoneBack = window.__back;
  window.__back = () => {
    if (!root.classList.contains("open")) return phoneBack ? phoneBack() : false;
    if (root.querySelector(".rr-sheet.on")) root.querySelector(".rr-sheet .bd").click();
    else if (root.querySelector(".rr-find.on")) root.querySelector('.rr-find [aria-label="Close search"]').click();
    else back();
    return true;
  };
  window.addEventListener("keydown", (e) => {
    if (!root.classList.contains("open")) return;
    if (e.key === "Escape") { e.preventDefault(); back(); }
  });
  // While files are being processed, changes arrive many times a second: redraw at most every 700 ms.
  let drawnAt = 0, drawT = 0;
  const redraw = () => { clearTimeout(drawT); drawT = 0; drawnAt = Date.now(); if (root.classList.contains("open")) render(true); };
  window.addEventListener("resize", () => { if (root.classList.contains("open")) fitTitle(); });
  L.on(() => {
    if (!scanning && !docsList().some(L.isWorking)) return redraw();
    if (!drawT) drawT = setTimeout(redraw, Math.max(0, drawnAt + 700 - Date.now()));
  });
}
async function addFiles(files) {
  if (!files.length) return;
  const { added, skipped } = await L.importFiles(files);
  if (added.length) toast(`Added ${added.length} file${added.length > 1 ? "s" : ""} \u2014 organizing\u2026`);
  if (skipped.length) toast(`Not supported: ${skipped.slice(0, 3).join(", ")}${skipped.length > 3 ? "\u2026" : ""}`, 3600);
  if (stack[stack.length - 1].t === "read") return;
  render();
}

// Android: pick one folder. The native side only lists it; each file we may need is then copied to
// temporary storage, imported, and the copy deleted before the next one.
const MAX_NEW_PER_SCAN = 500;
const clearCopies = () => invoke("plugin:media-store|clear_document_copies").catch((e) => console.warn("cleanup failed", e));
async function readScanned(f) {
  const { path } = await invoke("plugin:media-store|copy_document", { uri: f.uri });
  const r = await fetch(convertFileSrc(path), { cache: "no-store" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const blob = await r.blob();
  // new File() takes its own snapshot of the bytes, so the temporary copy can be removed afterwards
  return new File([await blob.arrayBuffer()], f.name, { type: blob.type, lastModified: f.modified || Date.now() });
}
async function scanFolder() {
  if (scanning) { toast("Already scanning\u2026"); return; }
  scanning = true;
  let copied = false;
  try {
    const res = await invoke("plugin:media-store|pick_document_folder", { extensions: SUPPORTED });
    if (!res || res.cancelled) return;
    const found = res.files || [];
    if (!found.length) { toast("No supported documents found in that folder", 3600); return; }
    let added = 0, failed = 0, already = 0, more = false;
    for (let i = 0; i < found.length; i++) {
      const f = found[i];
      const twins = [...lib.docs.values()].filter((d) => d.name === f.name && d.size === f.size);
      // same name, size and date: already imported, no need to copy it
      if (f.modified && twins.some((d) => d.fileModified === f.modified)) { already++; continue; }
      if (added >= MAX_NEW_PER_SCAN) { more = true; break; }
      toast(`Checking ${i + 1} of ${found.length}\u2026`, 60000);
      try {
        copied = true;
        const file = await readScanned(f);
        let same = false;
        for (const d of twins) if (await L.sameContent(file, d)) { same = true; break; }
        if (same) already++;
        else added += (await L.importFiles([file])).added.length;
      } catch (e) {
        failed++;
        console.warn("could not import", f.name, e);      } finally {
        await clearCopies();
      }
    }
    let msg = added ? `Added ${added} document${added === 1 ? "" : "s"} \u2014 organizing\u2026` : "No new documents added.";
    if (already) msg += ` ${already} already there.`;
    if (failed) msg += ` ${failed} could not be read.`;
    if (more) msg += ` Stopped after ${MAX_NEW_PER_SCAN} new files; scan again for the rest.`;
    else if (res.limitReached) msg += " This folder is very large; try a smaller one for the rest.";
    if (res.tooBig) msg += ` ${res.tooBig} over 200 MB skipped.`;
    toast(msg, 5200);
    if (stack[stack.length - 1].t !== "read") render();
  } catch (e) {
    console.warn("folder scan failed", e);
    toast("Couldn\u2019t scan this folder. Please try again.", 4200);
  } finally {
    if (copied) await clearCopies();
    scanning = false;
    L.emit();
  }
}

export async function openDocs() {
  build();
  root.classList.add("open");
  document.body.classList.add("docs-open");
  const v = document.getElementById("v");
  try { if (v && !v.paused) v.pause(); } catch (e) { /* ignore */ }
  await L.init();
  L.ensureIndex();
  stack = [{ t: "home" }];
  query = "";
  render();
}
export function closeDocs() { close(); }

// "Open with ReelPlay": info is { path, name } from the Android side, or { error }.
export async function openExternalDoc(info) {
  build();
  endReader();
  root.classList.remove("rich");
  await openDocs();
  if (!info || info.error) {
    toast(info && info.error === "too-big" ? "This file is over 200 MB, so it can\u2019t be opened." : info && info.error === "unsupported" ? "ReelPlay can\u2019t open this type of file." : "Couldn\u2019t open that file. Try opening it again.", 4500);
    return;
  }
  try {
    const res = await fetch(convertFileSrc(info.path), { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    const file = new File([await blob.arrayBuffer()], info.name, { type: blob.type, lastModified: Date.now() });
    // opening the same file again shows the copy already in the library
    let doc = null;
    for (const d of lib.docs.values()) if (d.name === file.name && d.size === file.size && (await L.sameContent(file, d))) { doc = d; break; }
    if (!doc) doc = (await L.importFiles([file])).added[0];
    if (!doc) { toast("ReelPlay can\u2019t open this type of file.", 4500); return; }
    stack = [{ t: "home" }, { t: "read", id: doc.id }];
    render();
  } catch (e) {
    console.warn("could not open shared document", e);
    toast("Couldn\u2019t open that file. Try opening it again.", 4500);
  } finally {
    try { if (window.ReelNative && window.ReelNative.clearOpenDoc) window.ReelNative.clearOpenDoc(); } catch (e) { /* ignore */ }
  }
}
function close() {
  if (!root) return;
  endReader();
  root.classList.remove("open");
  document.body.classList.remove("docs-open");
}
function push(v) { endReader(); stack.push(v); render(); }
function back() {
  if (stack.length > 1) { endReader(); stack.pop(); render(); } else close();
}

/* ---------- helpers ---------- */
const docsList = () => [...lib.docs.values()];
const ready = (d) => d.state === "completed" || d.state === "review";
const sizeText = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((b || 0) / 1024)) + " KB");
const when = (ts) => (ts ? new Date(ts).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
function subline(d) {
  if (L.isWorking(d)) return WORKING_LABEL[d.state] || "Working\u2026";
  if (d.state === "failed") return "Couldn\u2019t read this file";
  return [d.type, d.subject || d.category, d.pages ? `${d.pages} page${d.pages > 1 ? "s" : ""}` : "", d.lang && d.lang !== "Unknown" ? d.lang : ""].filter(Boolean).join(" \u2022 ");
}
function badges(d) {
  let h = "";
  if (d.state === "review") h += `<span class="dx-badge warn">Review</span>`;
  if (d.state === "failed") h += `<span class="dx-badge bad">Failed</span>`;
  if (d.dupOf) h += `<span class="dx-badge">Duplicate</span>`;
  const st = L.statusOf(d);
  if (ready(d) && st === "finished") h += `<span class="dx-badge ok">Read</span>`;
  return h;
}
function docRow(d, extra) {
  const b = el("button", "dx-row dx-doc");
  b.dataset.format = d.format || "";
  const frac = Math.round((d.readFrac || 0) * 100);
  b.innerHTML = `<div class="dx-fmt" data-f="${esc(d.format || "")}" aria-hidden="true"></div><div class="dx-main"><div class="dx-nm">${esc(d.title || d.name)}${badges(d)}</div><div class="dx-sub">${esc(subline(d))}</div>${extra ? `<div class="dx-snip">${extra}</div>` : ""}${ready(d) && frac > 1 && frac < 97 ? `<div class="dx-bar"><i style="width:${frac}%"></i></div>` : ""}</div>`;
  b.title = d.title || d.name;
  b.onclick = () => (ready(d) ? push({ t: "doc", id: d.id }) : d.state === "failed" ? push({ t: "doc", id: d.id }) : toast("Still being organized…"));
  return b;
}
function empty(title, text, btn, fn) {
  const e = el("div", "dx-empty", `<b>${esc(title)}</b>${esc(text)}`);
  if (btn) { const b = el("button", "dx-btn", esc(btn)); b.style.marginTop = "16px"; b.onclick = fn; e.appendChild(b); }
  return e;
}
const section = (t, action, fn) => { const s = el("div", "dx-sec", `<span>${esc(t)}</span>`); if (action) { const b = el("button", "", esc(action)); b.onclick = fn; s.appendChild(b); } return s; };

/* ---------- rendering ---------- */
let shownDepth = 1;
function render(fromEvent) {
  if (!root || !root.classList.contains("open")) return;
  const v = stack[stack.length - 1];
  if (v.t === "read") { if (!fromEvent) viewReader(v); return; }
  const a = document.activeElement;
  if (fromEvent && a && root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  const top = body.scrollTop;  if (!fromEvent && stack.length !== shownDepth) {
    const cls = stack.length > shownDepth ? "mo-fwd" : "mo-back";
    body.classList.remove("mo-fwd", "mo-back");
    void body.offsetWidth; // restart the animation
    body.classList.add(cls);
    shownDepth = stack.length;
  }
  body.innerHTML = "";
  body.style.position = "";
  backBtn.style.display = stack.length > 1 ? "" : "none"; // on the first screen the heading gets that room
  root.querySelector("#dxAdd").style.display = v.t === "doc" ? "none" : "";
  ({ home: viewHome, cat: viewList, col: viewList, review: viewReview, dups: viewDups, cols: viewCollections, doc: viewDoc })[v.t](v);
  if (fromEvent || v.keep) body.scrollTop = top;
  fitTitle();
}
// Shrink the heading a little rather than cutting it off (very long names still end in an ellipsis).
function fitTitle() {
  titleEl.style.paddingLeft = backBtn.style.display === "none" ? "8px" : "";
  titleEl.style.fontSize = "";
  let size = parseFloat(getComputedStyle(titleEl).fontSize) || 24;
  while (titleEl.scrollWidth > titleEl.clientWidth && size > 17) titleEl.style.fontSize = (size -= 1) + "px";
}

function viewHome() {
  titleEl.textContent = "Documents";
  const s = el("input", "dx-search");
  s.type = "search";
  s.placeholder = "Search, e.g. \u201Cnetworking notes\u201D";
  s.value = query;
  body.appendChild(s);
  const out = el("div");
  body.appendChild(out);
  let timer = 0;
  const run = () => { query = s.value.trim(); renderHome(out); };
  s.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 180); };
  renderHome(out);
}
async function renderHome(out) {
  out.innerHTML = "";
  const all = docsList();
  const working = all.filter(L.isWorking);
  if (working.length) {
    out.appendChild(el("div", "dx-card", `<b>Organizing ${working.length} document${working.length > 1 ? "s" : ""}…</b><div class="dx-sub">You can keep using the app while they finish.</div>`));
  }

  const tabs = el("div", "dx-chips");
  const types = [["all","All"],["pdf","PDF"],["docx","Word"],["xlsx","Excel"],["pptx","PPT"]];
  const currentType = window.__reelDocType || "all";
  types.forEach(([id,label]) => {
    const b = el("button", "dx-chip" + (currentType === id ? " on" : ""), label);
    b.onclick = () => { window.__reelDocType = id; render(); };
    tabs.appendChild(b);
  });
  out.appendChild(tabs);

  if (query) return renderSearch(out);

  const visible = all.filter(d => currentType === "all" || d.format === currentType);
  if (!visible.length) {
    if (!all.length) {
      const em = empty("Your document library is empty", "Add PDFs, Word, Excel and PowerPoint files, EPUBs, text or web pages. They’re read on your device and sorted automatically — nothing is uploaded.", "Add documents", () => root.querySelector("#dxFile").click());
      if (IS_ANDROID) {
        const sb = el("button", "dx-btn ghost", "Scan a folder");
        sb.onclick = scanFolder;
        const col = el("div");
        col.style.cssText = "display:flex;flex-direction:column;gap:10px;max-width:220px;margin:14px auto 0";
        em.querySelectorAll("button").forEach(x => col.appendChild(x));
        col.appendChild(sb);
        em.appendChild(col);
      }
      out.appendChild(em);
    } else {
      out.appendChild(empty("No documents in this category", "Try another tab or add a matching file."));
    }
    return;
  }

  const done = visible.filter(ready);
  const reading = done.filter(d => L.statusOf(d) === "reading").sort((a,b) => (b.progress?.at || 0) - (a.progress?.at || 0)).slice(0,6);
  if (reading.length) {
    out.appendChild(section("Continue reading"));
    const rg = el("div", "dx-doc-grid");
    reading.forEach(d => rg.appendChild(docRow(d)));
    out.appendChild(rg);
  }

  const recent = done.slice().sort((a,b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0,18);
  out.appendChild(section("Recent documents", "All", () => push({t:"cat",name:"__all"})));
  const grid = el("div", "dx-doc-grid");
  recent.forEach(d => grid.appendChild(docRow(d)));
  out.appendChild(grid);

  const byCat = new Map();
  done.forEach(d => { const cat = d.category || "Unsorted"; byCat.set(cat, (byCat.get(cat) || 0) + 1); });
  if (byCat.size) {
    out.appendChild(section("Categories", "Collections", () => push({t:"cols"})));
    const g = el("div", "dx-grid");
    [...byCat.entries()].sort((a,b) => b[1] - a[1]).slice(0,8).forEach(([cat,n]) => {
      const x = el("button", "dx-cat", `<b>${esc(cat)}</b><span>${n} document${n > 1 ? "s" : ""}</span>`);
      x.onclick = () => push({t:"cat",name:cat});
      g.appendChild(x);
    });
    out.appendChild(g);
  }

  const review = all.filter(d => d.state === "review");
  const dups = working.length || scanning ? [] : L.findDuplicates();
  if (review.length || dups.length) {
    const actions = el("div", "dx-acts");
    if (review.length) {
      const x = el("button", "dx-btn ghost", `Needs review (${review.length})`);
      x.onclick = () => push({t:"review"});
      actions.appendChild(x);
    }
    const x = el("button", "dx-btn ghost", "Collections");
    x.onclick = () => push({t:"cols"});
    actions.appendChild(x);
    if (dups.length) {
      const y = el("button", "dx-btn ghost", `Duplicates (${dups.length})`);
      y.onclick = () => push({t:"dups"});
      actions.appendChild(y);
    }
    out.appendChild(actions);
  }
}
async function renderSearch(out) {
  await L.ensureIndex();
  const { rows, filters } = L.search(query);
  if (filters.chips.length) out.appendChild(el("div", "dx-chips", filters.chips.map((c) => `<span class="dx-chip on">${esc(c)}</span>`).join("")));
  if (!rows.length) { out.appendChild(empty("No matches", "Try fewer or different words. Search looks at titles, topics and the full text of every document.")); return; }
  out.appendChild(section(`${rows.length} result${rows.length > 1 ? "s" : ""}`));
  for (const r of rows.slice(0, 40)) {
    const text = filters.terms.length ? await L.getText(r.doc.id) : "";
    const sn = filters.terms.length ? L.snippet(text, filters.terms) : "";
    out.appendChild(docRow(r.doc, sn ? esc(sn) : r.doc.summary ? esc(r.doc.summary.slice(0, 140)) : ""));
  }
}

function viewList(v) {
  let items, name = v.name;
  if (v.t === "col") {
    const c = lib.collections.find((x) => x.id === v.id);
    name = c ? c.name : "Collection";
    items = c ? c.docIds.map((id) => lib.docs.get(id)).filter(Boolean) : [];
  } else if (name === "__all") { name = "All documents"; items = docsList().filter(ready); }
  else items = docsList().filter((d) => ready(d) && (d.collections || []).includes(name));
  titleEl.textContent = name;
  items.sort((a, b) => b.addedAt - a.addedAt);
  if (!items.length) { body.appendChild(empty("Nothing here yet", "Documents you add or file into this group will show up here.")); return; }
  items.forEach((d) => body.appendChild(docRow(d)));
}

function viewReview() {
  titleEl.textContent = "Needs review";
  const items = docsList().filter((d) => d.state === "review");
  if (!items.length) { body.appendChild(empty("All caught up", "Everything was filed with good confidence.")); return; }
  body.appendChild(el("div", "dx-lbl", "I wasn\u2019t sure about these. Pick where each one belongs \u2014 I\u2019ll remember and get better."));
  items.forEach((d) => {
    const c = el("div", "dx-card");
    c.innerHTML = `<div class="dx-nm">${esc(d.title || d.name)}</div><div class="dx-sub">${esc(subline(d))}</div>${d.reasons && d.reasons.length ? `<ul class="dx-why">${d.reasons.slice(0, 3).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}`;