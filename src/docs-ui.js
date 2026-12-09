// Documents screen: self-organizing library, search, review queue, duplicates, collections and a reader.
// It is a full-screen overlay on top of the player, so it never touches the reels code.
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import * as L from "./lib.js";
import { RICH_FORMATS, mountRichReader } from "./reader.js";
import { mountPdfView } from "./pdf-view.js";
import { CATEGORIES, TYPES, ONTOLOGY } from "./classify.js";
import { SUPPORTED, loadPdfJs } from "./extract.js";
import { openWithViewer, NATIVE_EXTS } from "./doc-viewer.js";
import { applyDocsTheme, themeList } from "./docs-theme.js";
import DOCS_CSS from "./ui/docs.css?raw";

const { lib } = L;
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const SUBJECTS = ONTOLOGY.map((o) => o.subject);
const WORKING_LABEL = { queued: "Waiting\u2026", extracting: "Reading the file\u2026", analyzing: "Understanding the content\u2026", organizing: "Filing it\u2026" };
const ACCEPT = SUPPORTED.map((e) => "." + e).join(",");
const IS_ANDROID = /Android/i.test(navigator.userAgent);
let scanning = false;

let root = null, body = null, titleEl = null, backBtn = null, stack = [{ t: "home" }], query = "", pdfDoc = null, readerCleanup = null, built = false;


function css() {
  if (document.getElementById("docsCss")) return;
  const s = document.createElement("style");
  s.id = "docsCss";
  s.textContent = DOCS_CSS;
  document.head.appendChild(s);
}
let toastT = 0;
function toast(msg, ms = 2400) {
  document.querySelectorAll(".dx-toast").forEach((x) => x.remove());
  const t = el("div", "dx-toast", esc(msg));
  (root || document.body).appendChild(t); // inside Documents, so it takes the Documents theme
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
  root.innerHTML = `<div class="dx-h"><button class="dx-ib" id="dxBack" aria-label="Back">\u2190</button><div class="ttl" id="dxTitle">Documents</div>${IS_ANDROID ? '<button class="dx-ib" id="dxScan" aria-label="Scan a folder for documents"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/></svg></button>' : ""}<button class="dx-ib aa" id="dxTheme" aria-label="Documents theme">Aa</button><button class="dx-ib" id="dxAdd" aria-label="Add documents">\uFF0B</button><button class="dx-ib" id="dxClose" aria-label="Close">\u2715</button></div><div class="dx-body" id="dxBody"></div><input type="file" id="dxFile" multiple${IS_ANDROID ? "" : ` accept="${ACCEPT}"`} hidden>`;
  document.body.appendChild(root);
  applyDocsTheme();
  body = root.querySelector("#dxBody");
  titleEl = root.querySelector("#dxTitle");
  backBtn = root.querySelector("#dxBack");
  const file = root.querySelector("#dxFile");
  backBtn.onclick = back;
  root.querySelector("#dxClose").onclick = close;
  root.querySelector("#dxAdd").onclick = () => file.click();
  root.querySelector("#dxTheme").onclick = openThemeSheet;
  const scanBtn = root.querySelector("#dxScan");
  if (scanBtn) scanBtn.onclick = scanFolder;
  file.onchange = async () => { const fs = [...file.files]; file.value = ""; await addFiles(fs); };
  root.addEventListener("dragover", (e) => e.preventDefault());
  root.addEventListener("drop", async (e) => { e.preventDefault(); if (e.dataTransfer && e.dataTransfer.files.length) await addFiles([...e.dataTransfer.files]); });
  // phone Back button: close the reader's open panel, then go back one Documents screen, then close Documents
  const phoneBack = window.__back;
  window.__back = () => {
    if (!root.classList.contains("open")) return phoneBack ? phoneBack() : false;
    if (root.querySelector(".dt-sheet.on")) closeThemeSheet();
    else if (root.querySelector(".rr-sheet.on")) root.querySelector(".rr-sheet .bd").click();
    else if (root.querySelector(".rr-find.on")) root.querySelector('.rr-find [aria-label="Close search"]').click();
    else back();
    return true;
  };
  window.addEventListener("keydown", (e) => {
    if (!root.classList.contains("open")) return;
    if (e.key === "Escape") { e.preventDefault(); if (root.querySelector(".dt-sheet.on")) closeThemeSheet(); else back(); }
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
// The Documents theme sheet (the reader's own Aa sheet shows the same list).
function openThemeSheet() {
  let sh = root.querySelector(".dt-sheet");
  if (!sh) {
    sh = el("div", "dt-sheet", '<div class="bd"></div><div class="pn" role="dialog" aria-label="Documents theme"><h3>Theme</h3></div>');
    sh.querySelector(".bd").onclick = closeThemeSheet;
    root.appendChild(sh);
  }
  const pn = sh.querySelector(".pn");
  pn.querySelectorAll(".dt-list").forEach((x) => x.remove());
  pn.appendChild(themeList());
  sh.classList.add("on");
}
function closeThemeSheet() {
  const sh = root && root.querySelector(".dt-sheet");
  if (sh) sh.classList.remove("on");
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
        console.warn("could not import", f.name, e);
      } finally {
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
  const top = body.scrollTop;
  if (!fromEvent && stack.length !== shownDepth) {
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

  const tabs = el("div", "dx-chips dx-tabs");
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
    const chips = el("div", "dx-chips");
    (d.suggestions || []).forEach((s) => {
      const b = el("button", "dx-chip", esc(s.category + (s.subject ? " \u00B7 " + s.subject : "")));
      b.onclick = async () => { await L.correctDoc(d.id, { category: s.category, subject: s.subject || undefined }); toast("Filed under " + s.category); };
      chips.appendChild(b);
    });
    const sel = el("select", "dx-sel", `<option value="">Choose another\u2026</option>${CATEGORIES.map((x) => `<option>${esc(x)}</option>`).join("")}`);
    sel.onchange = async () => { if (sel.value) { await L.correctDoc(d.id, { category: sel.value }); toast("Filed under " + sel.value); } };
    const open = el("button", "dx-chip", "Open");
    open.onclick = () => push({ t: "doc", id: d.id });
    chips.appendChild(open);
    c.append(chips, sel);
    body.appendChild(c);
  });
}

function viewDups() {
  titleEl.textContent = "Duplicates";
  const groups = L.findDuplicates();
  if (!groups.length) { body.appendChild(empty("No duplicates", "No identical or near-identical documents were found.")); return; }
  groups.forEach((g) => {
    const c = el("div", "dx-card", `<b>${esc(g.kind)}</b>`);
    if (g.kind === "Similar titles") c.appendChild(el("div", "dx-lbl", "Only the titles match, so these may be different files. Open them before removing any."));
    g.ids.map((id) => lib.docs.get(id)).filter(Boolean).forEach((d) => {
      const r = el("div", "dx-row");
      r.style.margin = "8px 0 0";
      r.innerHTML = `<div class="dx-main"><div class="dx-nm">${esc(d.title || d.name)}</div><div class="dx-sub">${esc(d.name)} \u2022 ${esc(sizeText(d.size))} \u2022 ${esc(when(d.addedAt))}</div></div>`;
      const rm = el("button", "dx-btn danger", "Remove");
      rm.onclick = async (e) => { e.stopPropagation(); if (confirm(`Remove \u201C${d.title || d.name}\u201D from the library?`)) { await L.removeDoc(d.id); toast("Removed"); } };
      r.onclick = () => push({ t: "doc", id: d.id });
      r.appendChild(rm);
      c.appendChild(r);
    });
    const keep = el("button", "dx-chip", "These aren\u2019t duplicates");
    keep.style.marginTop = "10px";
    keep.onclick = () => L.dismissDuplicate(g.key);
    c.appendChild(keep);
    body.appendChild(c);
  });
}

function viewCollections() {
  titleEl.textContent = "Collections";
  const mk = el("div", "dx-acts");
  const nb = el("button", "dx-btn", "New collection");
  nb.onclick = async () => { const n = prompt("Collection name"); if (n && n.trim()) { await L.createCollection(n); } };
  mk.appendChild(nb);
  body.appendChild(mk);
  if (lib.collections.length) {
    body.appendChild(section("Yours"));
    lib.collections.forEach((c) => {
      const r = el("button", "dx-row", `<div class="dx-main"><div class="dx-nm">${esc(c.name)}</div><div class="dx-sub">${c.docIds.filter((id) => lib.docs.has(id)).length} documents</div></div>`);
      r.onclick = () => push({ t: "col", id: c.id });
      body.appendChild(r);
    });
  }
  const auto = [...L.collectionIndex().values()].filter((c) => c.kind !== "category" && c.name !== "Unsorted").sort((a, b) => b.ids.length - a.ids.length);
  if (auto.length) {
    body.appendChild(section("Made automatically"));
    const g = el("div", "dx-grid");
    auto.slice(0, 40).forEach((c) => {
      const b = el("button", "dx-cat", `<b>${esc(c.name)}</b><span>${c.ids.length} document${c.ids.length > 1 ? "s" : ""} \u2022 ${esc(c.kind)}</span>`);
      b.onclick = () => push({ t: "cat", name: c.name });
      g.appendChild(b);
    });
    body.appendChild(g);
  }
  if (!lib.collections.length && !auto.length) body.appendChild(empty("No collections yet", "Collections for subjects and topics appear automatically as you add documents."));
}

function viewDoc(v) {
  const d = lib.docs.get(v.id);
  if (!d) { stack.pop(); render(); return; }
  titleEl.textContent = "Details";
  const head = el("div", "dx-card");
  head.innerHTML = `<div class="dx-nm" style="font-size:17px;-webkit-line-clamp:4">${esc(d.title || d.name)}${badges(d)}</div><div class="dx-sub" style="white-space:normal">${esc(subline(d))}</div><div class="dx-sub" style="white-space:normal">${esc(d.name)}${d.author ? " \u2022 " + esc(d.author) : ""}${d.addedAt ? " \u2022 added " + esc(when(d.addedAt)) : ""}</div>`;
  body.appendChild(head);
  if (d.state === "failed") {
    body.appendChild(el("div", "dx-card", `<b>This file couldn\u2019t be read</b><div class="dx-sub" style="white-space:normal">${esc(d.error || "Unknown error")}</div>`));
    const a = el("div", "dx-acts");
    const r = el("button", "dx-btn", "Try again");
    r.onclick = () => L.retry(d.id);
    const x = el("button", "dx-btn danger", "Remove");
    x.onclick = async () => { await L.removeDoc(d.id); back(); };
    a.append(r, x);
    body.appendChild(a);
    return;
  }
  const acts = el("div", "dx-acts");
  const read = el("button", "dx-btn", d.readFrac > 0.01 && d.readFrac < 0.97 ? "Continue reading" : "Read");
  read.onclick = () => push({ t: "read", id: d.id });
  acts.appendChild(read);
  // "Open with..." hands the file to a viewer app the person has installed (WPS, Google Docs, ...)
  if (NATIVE_EXTS.has(d.format) && window.ReelNative) {
    const ow = el("button", "dx-btn", "Open with\u2026");
    ow.onclick = async () => {
      ow.disabled = true;
      try {
        const blob = await L.getBlob(d.id);
        if (!blob) { toast("The stored copy of this file is missing"); return; }
        if (!(await openWithViewer(blob, d.name, d.format))) toast("No app on this phone can open this file type");
      } finally { ow.disabled = false; }
    };
    acts.appendChild(ow);
  }
  const del = el("button", "dx-btn danger", "Remove");
  del.onclick = async () => { if (confirm(`Remove \u201C${d.title || d.name}\u201D from the library?`)) { await L.removeDoc(d.id); stack.pop(); render(); } };
  acts.appendChild(del);
  body.appendChild(acts);
  if (d.dupOf && lib.docs.get(d.dupOf)) body.appendChild(el("div", "dx-card", `<b>Duplicate</b><div class="dx-sub" style="white-space:normal">Identical to \u201C${esc(lib.docs.get(d.dupOf).title)}\u201D.</div>`));
  if (d.summary) { body.appendChild(section("Summary")); body.appendChild(el("div", "dx-sum", esc(d.summary))); }
  if (d.keywords && d.keywords.length) { body.appendChild(section("Keywords")); body.appendChild(el("div", "dx-chips", d.keywords.map((k) => `<span class="dx-chip">${esc(k)}</span>`).join(""))); }
  if (d.reasons && d.reasons.length) { body.appendChild(section("Why it was filed here")); body.appendChild(el("ul", "dx-why", d.reasons.slice(0, 5).map((r) => `<li>${esc(r)}</li>`).join(""))); }

  body.appendChild(section("Filing"));
  const opt = (arr, cur) => arr.map((x) => `<option${x === cur ? " selected" : ""}>${esc(x)}</option>`).join("");
  const f = el("div", "dx-card");
  f.innerHTML = `<div class="dx-lbl">Category</div><select class="dx-sel" id="fCat">${opt(CATEGORIES, d.category)}</select><div class="dx-lbl">Type</div><select class="dx-sel" id="fType">${opt(TYPES.includes(d.type) ? TYPES : [d.type, ...TYPES], d.type)}</select><div class="dx-lbl">Subject</div><select class="dx-sel" id="fSub"><option value="">(none)</option>${opt(SUBJECTS, d.subject)}</select>`;
  const sv = el("button", "dx-btn ghost", "Save changes");
  sv.onclick = async () => { await L.correctDoc(d.id, { category: f.querySelector("#fCat").value, type: f.querySelector("#fType").value, subject: f.querySelector("#fSub").value }); toast("Saved"); };
  f.appendChild(sv);
  body.appendChild(f);

  body.appendChild(section("In my collections", "New", async () => { const n = prompt("Collection name"); if (n && n.trim()) { const c = await L.createCollection(n); if (c) await L.toggleInCollection(c.id, d.id); } }));
  if (lib.collections.length) {
    const chips = el("div", "dx-chips");
    lib.collections.forEach((c) => { const on = c.docIds.includes(d.id); const b = el("button", "dx-chip" + (on ? " on" : ""), esc(c.name)); b.onclick = () => L.toggleInCollection(c.id, d.id); chips.appendChild(b); });
    body.appendChild(chips);
  } else body.appendChild(el("div", "dx-lbl", "Create a collection to group documents your own way."));

  const rel = (d.related || []).map((r) => ({ ...r, doc: lib.docs.get(r.id) })).filter((r) => r.doc && ready(r.doc));
  if (rel.length) { body.appendChild(section("Related documents")); rel.forEach((r) => body.appendChild(docRow(r.doc, esc(r.why || "")))); }

  const notes = el("div");
  body.appendChild(section("Notes & bookmarks"));
  body.appendChild(notes);
  const ni = el("textarea", "dx-in");
  ni.rows = 2;
  ni.placeholder = "Add a note about this document\u2026";
  const nb = el("button", "dx-btn ghost", "Save note");
  nb.onclick = async () => { const t = ni.value.trim(); if (!t) return; await L.saveMark({ docId: d.id, kind: "note", text: t }); ni.value = ""; loadMarks(); };
  body.append(ni, nb);
  async function loadMarks() {
    notes.innerHTML = "";
    const ms = (await L.marksFor(d.id)).sort((a, b) => b.at - a.at);
    if (!ms.length) { notes.appendChild(el("div", "dx-lbl", "No notes or bookmarks yet.")); return; }
    ms.forEach((m) => {
      const r = el("div", "dx-row");
      r.innerHTML = `<div class="dx-main"><div class="dx-nm">${m.kind === "bookmark" ? "\uD83D\uDD16 " + esc(m.label || "Bookmark") : (m.kind === "highlight" ? "\uD83D\uDD8D " : "") + esc(m.text)}</div><div class="dx-sub">${esc(when(m.at))}</div></div>`;
      const x = el("button", "dx-chip", "Delete");
      x.onclick = async (e) => { e.stopPropagation(); await L.deleteMark(m.id); loadMarks(); };
      r.onclick = () => { if (m.kind === "bookmark" || m.kind === "highlight") push({ t: "read", id: d.id, at: m.at_pos || {}, mode: m.mode }); };
      r.appendChild(x);
      notes.appendChild(r);
    });
  }
  loadMarks();
}

/* ---------- reader ---------- */
function endReader() {
  if (readerCleanup) { try { readerCleanup(); } catch (e) { /* ignore */ } readerCleanup = null; }
  if (pdfDoc) { try { pdfDoc.destroy(); } catch (e) { /* ignore */ } pdfDoc = null; }
  if (root) { const b = root.querySelector("#dxRd"); if (b) b.remove(); }
}
async function viewReader(v) {
  const d = lib.docs.get(v.id);
  if (!d) { stack.pop(); render(); return; }
  endReader(); // leaving a previous reader view (e.g. switching between page and text view)
  titleEl.textContent = d.title || d.name;
  backBtn.style.display = "";
  root.querySelector("#dxAdd").style.display = "none";
  body.innerHTML = "";
  body.style.position = "relative";
  body.style.padding = "0";
  body.style.overflow = "hidden";
  L.touchOpened(d.id);
  const restore0 = () => { body.style.position = ""; body.style.padding = ""; body.style.overflow = ""; };
  if ((v.mode || (d.format === "pdf" && !d.scanned ? "pages" : "")) === "pages" && d.format === "pdf") {
    await viewPdf(d, v, restore0);
    return;
  }
  const bar = el("div", "dx-acts");
  bar.style.cssText = "margin:0;padding:8px 12px;border-bottom:1px solid var(--line,rgba(255,255,255,.08))";
  const wrap = el("div", "dx-rdwrap");
  wrap.style.height = "calc(100% - 52px)";
  const scroller = el("div", "dx-rd");
  wrap.appendChild(scroller);
  const pgn = el("div", "dx-pgn", "");
  wrap.appendChild(pgn);
  body.append(bar, wrap);
  const restore = () => { body.style.position = ""; body.style.padding = ""; body.style.overflow = ""; };

  const isPdf = d.format === "pdf" && !d.scanned;
  let mode = v.mode || (isPdf ? "pages" : RICH_FORMATS.has(d.format) ? "rich" : "text");
  if (d.format === "pptx" && mode !== "text") {
    // PowerPoint: real slides, with Play, notes, thumbnails, find and bookmarks
    const sv = (await import("./slides.js")).mountSlides({
      host: body, doc: d, v, L, toast,
      onBack: back,
      onPlain: () => { stack[stack.length - 1] = { t: "read", id: d.id, mode: "text", at: {} }; render(); },
    });
    root.classList.add("rich"); // the viewer has its own bar, so hide the Docs header
    readerCleanup = () => { sv.stop(); root.classList.remove("rich"); restore(); };
    return;
  }
  if (mode === "rich") {
    // Formatted reader (Word, EPUB, Markdown, web pages, ...): it builds its own toolbar and page.
    const r = mountRichReader({
      host: body, doc: d, v, L, toast,
      onBack: back,
      onPlain: () => { stack[stack.length - 1] = { t: "read", id: d.id, mode: "text", at: {} }; render(); },
    });
    root.classList.add("rich"); // the reader has its own bar, so hide the Docs header
    readerCleanup = () => { r.stop(); root.classList.remove("rich"); restore(); };
    return;
  }
  const mk = (label, fn) => { const b = el("button", "dx-chip", esc(label)); b.onclick = fn; bar.appendChild(b); return b; };
  if (isPdf) mk("Page view", () => { stack[stack.length - 1] = { t: "read", id: d.id, mode: "pages", at: {} }; render(); });
  if (!isPdf && RICH_FORMATS.has(d.format)) mk(d.format === "pptx" ? "Slide view" : "Formatted view", () => { stack[stack.length - 1] = { t: "read", id: d.id, mode: "rich", at: {} }; render(); });
  let fontSize = Number(localStorage.getItem("reelplay.docFont")) || 17;
  if (mode === "text") {
    mk("A\u2212", () => { fontSize = Math.max(12, fontSize - 1); localStorage.setItem("reelplay.docFont", fontSize); const t = scroller.querySelector(".dx-text"); if (t) t.style.fontSize = fontSize + "px"; });
    mk("A+", () => { fontSize = Math.min(30, fontSize + 1); localStorage.setItem("reelplay.docFont", fontSize); const t = scroller.querySelector(".dx-text"); if (t) t.style.fontSize = fontSize + "px"; });
  }
  let curPage = 1, curFrac = 0;
  mk("\uD83D\uDD16 Bookmark", async () => {
    const label = `${Math.round(curFrac * 100)}% through`;
    await L.saveMark({ docId: d.id, kind: "bookmark", label, mode, at_pos: { frac: curFrac } });
    toast("Bookmarked: " + label);
  });
  let saveT = 0;
  const saveProg = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const max = scroller.scrollHeight - scroller.clientHeight;
      curFrac = max > 0 ? scroller.scrollTop / max : 0;
      L.setProgress(d.id, { frac: curFrac, page: curPage, mode });
    }, 250);
  };

  readerCleanup = () => { restore(); clearTimeout(saveT); };

  try {
    if (mode === "text") {
      const text = await L.getText(d.id);
      const t = el("div", "dx-text");
      t.style.fontSize = fontSize + "px";
      t.textContent = text || "(No readable text was found in this file.)";
      scroller.appendChild(t);
      const startFrac = v.at && v.at.frac != null ? v.at.frac : d.progress && d.progress.mode === "text" ? d.progress.frac : 0;
      requestAnimationFrame(() => { scroller.scrollTop = startFrac * (scroller.scrollHeight - scroller.clientHeight); });
      scroller.addEventListener("scroll", () => { const max = scroller.scrollHeight - scroller.clientHeight; curFrac = max > 0 ? scroller.scrollTop / max : 0; pgn.textContent = Math.round(curFrac * 100) + "%"; saveProg(); });
    }
  } catch (e) {
    console.warn("reader failed", e);
    console.warn("could not open document", e);
    scroller.appendChild(empty("Couldn\u2019t open this document", "You can try showing it as plain text.", "Show as text", () => { stack[stack.length - 1] = { t: "read", id: d.id, mode: "text", at: {} }; render(); }));
  }
}
async function viewPdf(d, v, restore) {
  const asText = () => { stack[stack.length - 1] = { t: "read", id: d.id, mode: "text", at: {} }; render(); };
  const view = mountPdfView({
    host: body, doc: d, L, toast, onBack: back, onText: asText,
    onPlainFail: (e) => { console.warn("could not open document", e); body.appendChild(empty("Couldn\u2019t open this document", "You can try showing it as plain text.", "Show as text", asText)); },
  });
  root.classList.add("rich"); // the reader has its own bars, so hide the Docs header
  let cleanupRender = null;
  readerCleanup = () => { view.stop(); root.classList.remove("rich"); restore(); };
  try {
    cleanupRender = await renderPdf(d, v, view.scroller, view.pages, view.label, (p, total) => {
      view.setPage(p, total);
      L.setProgress(d.id, { frac: total > 1 ? (p - 1) / (total - 1) : 0, page: p, mode: "pages" });
    }, (p, layer) => view.pageText(p, layer));
    view.ready(cleanupRender);
  } catch (e) {
    if (!view.stopped()) { view.stop(); view.fail(e); }
  }
}

async function renderPdf(d, v, scroller, pagesEl, pgn, onPage, onText) {
  const blob = await L.getBlob(d.id);
  if (!blob) throw new Error("The stored copy of this file is missing");
  const lib2 = await loadPdfJs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const pdf = await lib2.getDocument({ data, isEvalSupported: false, useSystemFonts: true }).promise;
  pdfDoc = pdf;
  const first = await pdf.getPage(1);
  const vp1 = first.getViewport({ scale: 1 });
  const holders = [];
  const rendered = new Map();
  let zoom = 1;
  const width = () => (Math.min(scroller.clientWidth - 16, 900) || 320) * zoom;
  scroller.style.overflowX = "auto";
  // zoom: resize every page, throw away the rendered canvases and let the observer redraw the visible ones sharply
  scroller._zoom = (z) => {
    const nz = Math.max(1, Math.min(3.5, z));
    if (nz === zoom) return zoom;
    const fy = scroller.scrollHeight ? scroller.scrollTop / scroller.scrollHeight : 0;
    zoom = nz;
    rendered.clear();
    holders.forEach((h) => {
      h.innerHTML = "";
      h.style.width = width() + "px";
      h.style.height = Math.round((width() * vp1.height) / vp1.width) + "px";
      io.unobserve(h);
      io.observe(h);
    });
    scroller.scrollTop = fy * scroller.scrollHeight;
    return zoom;
  };
  scroller._zoomNow = () => zoom;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  for (let i = 1; i <= pdf.numPages; i++) {
    const h = el("div", "dx-pg");
    h.dataset.p = i;
    h.style.width = width() + "px";
    h.style.height = Math.round((width() * vp1.height) / vp1.width) + "px";
    pagesEl.appendChild(h);
    holders.push(h);
  }
  let io; // assigned below; the zoom helper above uses it
  const draw = async (i) => {
    if (rendered.has(i)) return;
    const turn = {}; // a zoom or scroll-away while drawing makes this drawing out of date
    rendered.set(i, turn);
    try {
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const scale = width() / base.width;
      const vp = page.getViewport({ scale: scale * dpr });
      const c = document.createElement("canvas");
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp, canvas: c }).promise;
      const h = holders[i - 1];
      if (!h || !h.isConnected || rendered.get(i) !== turn) return;
      h.style.height = Math.round(width() * base.height / base.width) + "px";
      h.innerHTML = "";
      h.appendChild(c);
      try {
        // invisible text over the picture, so it can be selected, searched and highlighted
        const layer = el("div", "textLayer");
        layer.style.setProperty("--total-scale-factor", String(scale));
        h.appendChild(layer);
        await new lib2.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport: page.getViewport({ scale }) }).render();
        if (layer.isConnected && rendered.get(i) === turn) onText(i, layer);
      } catch (e) { console.warn("page text unavailable", e); }
      page.cleanup();
    } catch (e) { rendered.delete(i); }
  };
  const drop = (i) => { if (!rendered.has(i)) return; rendered.delete(i); const h = holders[i - 1]; if (h) h.innerHTML = ""; };
  io = new IntersectionObserver((es) => {
    es.forEach((en) => { const i = Number(en.target.dataset.p); if (en.isIntersecting) draw(i); else drop(i); });
  }, { root: scroller, rootMargin: "120% 0px" });
  holders.forEach((h) => io.observe(h));
  const update = () => {
    const mid = scroller.scrollTop + scroller.clientHeight * 0.35;
    let p = 1;
    for (let i = 0; i < holders.length; i++) { if (holders[i].offsetTop <= mid) p = i + 1; else break; }
    pgn.textContent = `${p} / ${pdf.numPages}`;
    onPage(p, pdf.numPages);
  };
  scroller.addEventListener("scroll", update);
  const startPage = v.at && v.at.page ? v.at.page : d.progress && d.progress.mode === "pages" && d.progress.page ? d.progress.page : 1;
  const goto = (n) => { const h = holders[Math.min(holders.length, Math.max(1, n)) - 1]; if (h) scroller.scrollTop = h.offsetTop - 8; update(); };
  requestAnimationFrame(() => goto(startPage));
  // all the words on a page, for search: raw matches the text layer, plain has a space where a line ends
  const textOf = async (n) => {
    const content = await (await pdf.getPage(n)).getTextContent();
    let raw = "", plain = "";
    const at = []; // position in plain -> position in raw
    for (const it of content.items) {
      const s = it.str || "";
      for (let k = 0; k < s.length; k++) { at.push(raw.length + k); plain += s[k]; }
      raw += s;
      if (it.hasEOL && !/\s$/.test(plain)) { at.push(raw.length); plain += " "; }
    }
    return { raw, plain, at };
  };
  return { total: pdf.numPages, goto, textOf, zoom: scroller._zoom, zoomNow: scroller._zoomNow, stop: () => io.disconnect() };
}
