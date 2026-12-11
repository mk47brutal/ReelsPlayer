// Documents for ReelPlay Lite: pick a folder, open PDFs page by page, read Word, slides, books and text.
// Loaded only when Documents is opened; pdf.js and JSZip load only when a file needs them.
import { $, call, fileUrl, store, toast, fmtSize, baseName, share, ico, openLayer, closeLayer } from "./core.js";
import { SUPPORTED, detectFormat, extractDocument, loadPdfJs } from "./extract.js";

const TINT = { pdf: "#c2410c", docx: "#2563eb", rtf: "#2563eb", pptx: "#b45309", xlsx: "#15803d", csv: "#15803d", epub: "#7c3aed", html: "#0e7490", htm: "#0e7490" };
const MIME = {
  pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", epub: "application/epub+zip",
  txt: "text/plain", md: "text/markdown", markdown: "text/markdown", html: "text/html", htm: "text/html", csv: "text/csv",
  json: "application/json", xml: "text/xml", log: "text/plain", rtf: "application/rtf",
};
const extOf = (n) => (String(n).split(".").pop() || "").toLowerCase();
const SIZES = [15, 17, 19, 22];
const MAX_KEEP = 40 * 1024 * 1024, MAX_TOTAL = 150 * 1024 * 1024;

// The folder list is good for this app session only (Android forgets the folder grant on restart),
// so files you open are also kept in a small cache and reopen later without picking again.
let sessionOk = false;
let shownCount = 0;

// ---------- small IndexedDB cache: uri -> file bytes ----------
let dbp = null;
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const openDb = () => dbp || (dbp = new Promise((res, rej) => {
  const r = indexedDB.open("lite-docs", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("files", { keyPath: "uri" });
  r.onsuccess = () => res(r.result);
  r.onerror = () => { dbp = null; rej(r.error); };
}));
const os = async (mode) => (await openDb()).transaction("files", mode).objectStore("files");
async function cacheGet(uri) { try { return (await req((await os("readonly")).get(uri)))?.bytes || null; } catch { return null; } }
async function cacheDel(uri) { try { await req((await os("readwrite")).delete(uri)); } catch {} }
async function cachePut(file, bytes) {
  if (bytes.byteLength > MAX_KEEP) return false;
  const recent = store.get("docrecent", []);
  let total = recent.filter((r) => r.cached && r.uri !== file.uri).reduce((s, r) => s + (r.size || 0), 0);
  // make room: drop the files opened longest ago
  const byAge = recent.filter((r) => r.cached && r.uri !== file.uri).sort((a, b) => a.opened - b.opened);
  while (total + bytes.byteLength > MAX_TOTAL && byAge.length) {
    const old = byAge.shift();
    await cacheDel(old.uri);
    old.cached = false;
    total -= old.size || 0;
  }
  store.set("docrecent", recent);
  try { await req((await os("readwrite")).put({ uri: file.uri, bytes })); return true; } catch { return false; }
}
function noteOpened(file, cached) {
  const recent = store.get("docrecent", []).filter((r) => r.uri !== file.uri);
  recent.unshift({ uri: file.uri, name: file.name, size: file.size || 0, modified: file.modified || 0, opened: Date.now(), cached });
  // forget the oldest entries (and their cached bytes) past 30
  for (const old of recent.splice(30)) if (old.cached) cacheDel(old.uri);
  store.set("docrecent", recent);
}

// ---------- list ----------
export function openDocuments() {
  $("docPick").onclick = pick;
  render();
  if ($("docs").hidden) openLayer($("docs"));
}
async function pick() {
  try {
    const r = await call("pick_document_folder", { extensions: SUPPORTED });
    if (!r || r.cancelled) return;
    const files = (r.files || []).map((f) => ({ name: f.name, uri: f.uri, size: f.size || 0, modified: f.modified || 0 }));
    store.set("docs", { files, at: Date.now() });
    sessionOk = true;
    toast(files.length ? `Found ${files.length} ${files.length === 1 ? "document" : "documents"}` + (r.tooBig ? ` (${r.tooBig} too large to open)` : "") : "No PDFs, Word files, slides or books in that folder");
    if (r.limitReached) toast("Showing the first 5,000 documents in that folder");
    render();
  } catch {
    toast("Couldn't read that folder");
  }
}
function docRow(f, recent) {
  const b = document.createElement("button");
  b.className = "row";
  const ext = extOf(f.name);
  b.innerHTML = `<span class="doctag"></span><span class="grow"><span class="l1"></span><span class="l2"></span></span>`;
  const tag = b.querySelector(".doctag");
  tag.textContent = ext.toUpperCase().slice(0, 4);
  tag.style.background = TINT[ext] || "#475569";
  b.querySelector(".l1").textContent = baseName(f.name);
  const when = recent ? "Opened " + ago(recent.opened) : f.modified ? new Date(f.modified).toLocaleDateString() : "";
  b.querySelector(".l2").textContent = [ext.toUpperCase(), fmtSize(f.size), when].filter(Boolean).join(" · ");
  b.onclick = () => open(f);
  return b;
}
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + " min ago";
  const h = Math.round(m / 60);
  if (h < 24) return h + (h === 1 ? " hour ago" : " hours ago");
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : d < 30 ? d + " days ago" : new Date(t).toLocaleDateString();
}
function render() {
  const list = $("docList");
  list.textContent = "";
  const saved = store.get("docs", null);
  const files = (saved?.files || []).slice().sort((a, b) => baseName(a.name).localeCompare(baseName(b.name)));
  const recent = store.get("docrecent", []).filter((r) => r.cached || sessionOk).slice(0, 8);
  if (!files.length && !recent.length) {
    const p = document.createElement("p");
    p.className = "note";
    p.textContent = "Choose a folder that holds your documents: PDFs, Word files, slides, spreadsheets, EPUB books or text files. ReelPlay Lite only sees the folder you pick.";
    const b = document.createElement("button");
    b.className = "pill"; b.textContent = "Choose a folder"; b.onclick = pick;
    list.append(p, b);
    return;
  }
  if (recent.length) {
    const h = document.createElement("div"); h.className = "sub"; h.textContent = "Recent"; list.append(h);
    for (const r of recent) list.append(docRow(r, r));
  }
  if (files.length) {
    const h = document.createElement("div"); h.className = "sub"; h.textContent = `All documents (${files.length})`; list.append(h);
    if (!sessionOk) {
      const p = document.createElement("p"); p.className = "note";
      p.textContent = "Android asks again after a restart: tap Choose folder to open files you haven't opened before.";
      list.append(p);
    }
    shownCount = 0;
    const more = document.createElement("button");
    more.className = "pill"; more.style.margin = "14px 0";
    const addRows = () => {
      const end = Math.min(files.length, shownCount + 200);
      const frag = document.createDocumentFragment();
      for (let i = shownCount; i < end; i++) frag.append(docRow(files[i]));
      more.before(frag);
      shownCount = end;
      more.hidden = shownCount >= files.length;
      more.textContent = `Show ${Math.min(200, files.length - shownCount)} more`;
    };
    more.onclick = addRows;
    list.append(more);
    addRows();
  }
}

// ---------- reader ----------
let token = 0, pdfDoc = null, slotObs = null, onScroll = null, current = null;
function closeReader() {
  token++;
  slotObs?.disconnect(); slotObs = null;
  if (onScroll) $("rBody").removeEventListener("scroll", onScroll);
  onScroll = null;
  try { pdfDoc?.destroy(); } catch {}
  pdfDoc = null;
  current = null;
  $("rBody").textContent = "";
  $("rPage").textContent = "";
}
function message(title, text, btn, act) {
  const body = $("rBody");
  body.textContent = "";
  const box = document.createElement("div");
  box.className = "loading";
  const s = document.createElement("strong"); s.textContent = title; s.style.display = "block"; s.style.marginBottom = "8px"; s.style.color = "#fff";
  const t = document.createElement("span"); t.textContent = text;
  box.append(s, t);
  if (btn) { const b = document.createElement("button"); b.className = "pill"; b.style.marginTop = "16px"; b.textContent = btn; b.onclick = act; box.append(document.createElement("br"), b); }
  body.append(box);
}
async function open(file) {
  closeReader();
  const my = ++token;
  current = file;
  $("rTitle").textContent = baseName(file.name);
  $("rBack").innerHTML = ico.back();
  $("rBack").onclick = closeLayer;
  $("rShare").innerHTML = ico.share(22);
  $("rShare").onclick = () => share(file.uri, MIME[extOf(file.name)] || "*/*");
  $("rSize").textContent = "Aa";
  $("rSize").hidden = true;
  if ($("reader").hidden) openLayer($("reader"), () => { closeReader(); render(); });
  message("Opening…", baseName(file.name));
  try {
    let bytes = await cacheGet(file.uri);
    let cached = !!bytes;
    if (!bytes) {
      if (!sessionOk) {
        message("Choose the folder again", "Android needs you to pick this file's folder once more after a restart.", "Choose folder", async () => { closeLayer(); await pick(); });
        return;
      }
      const copy = await call("copy_document", { uri: file.uri });
      const resp = await fetch(fileUrl(copy.path));
      if (!resp.ok) throw new Error("read");
      bytes = await resp.arrayBuffer();
      if (my !== token) return;
      cached = await cachePut(file, bytes);
    }
    noteOpened(file, cached);
    if (my !== token) return;
    const format = detectFormat(file.name, new Uint8Array(bytes.slice(0, 8)));
    if (format === "pdf") await showPdf(bytes, file, my);
    else await showText(bytes, file, format, my);
  } catch (e) {
    if (my !== token) return;
    message("Can't open this file", String(e?.message || "").includes("too large") ? "It's larger than 200 MB." : "It may be damaged, protected, or in a format ReelPlay Lite can't read.");
  }
}
const savePos = (uri, v) => { const p = store.get("docpos", {}); p[uri] = v; const keys = Object.keys(p); if (keys.length > 200) delete p[keys[0]]; store.set("docpos", p); };

async function showPdf(bytes, file, my) {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true }).promise;
  if (my !== token) { doc.destroy(); return; }
  pdfDoc = doc;
  const body = $("rBody");
  body.textContent = "";
  const box = document.createElement("div");
  box.className = "pdfbox";
  body.append(box);
  const first = await doc.getPage(1);
  const v1 = first.getViewport({ scale: 1 });
  const width = () => body.clientWidth;
  const ratio = v1.height / v1.width;
  const slots = [];
  for (let i = 0; i < doc.numPages; i++) {
    const s = document.createElement("div");
    s.className = "pdfslot";
    s.style.cssText = `width:100%;height:${Math.round(width() * ratio)}px;margin:0 0 10px;position:relative;background:#fff1`;
    s.dataset.i = i;
    box.append(s);
    slots.push(s);
  }
  // draw pages near the screen, one at a time; drop far ones so a long PDF doesn't fill memory
  const want = new Set();
  let drawing = false;
  const drawNext = async () => {
    if (drawing) return;
    const i = [...want].find((k) => !slots[k].firstChild);
    if (i == null) return;
    drawing = true;
    try {
      const page = await doc.getPage(i + 1);
      if (my !== token) return;
      const vp1 = page.getViewport({ scale: 1 });
      const cssW = width();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: (cssW / vp1.width) * dpr });
      const c = document.createElement("canvas");
      c.className = "pdfpage";
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      c.style.width = cssW + "px"; c.style.height = Math.round((cssW * vp1.height) / vp1.width) + "px";
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp, canvas: c }).promise;
      page.cleanup();
      if (my !== token || !want.has(i)) return;
      slots[i].style.height = c.style.height;
      slots[i].style.background = "none";
      slots[i].append(c);
    } catch {} finally {
      drawing = false;
      if (my === token) drawNext();
    }
  };
  slotObs = new IntersectionObserver((entries) => {
    for (const en of entries) {
      const i = +en.target.dataset.i;
      if (en.isIntersecting) want.add(i);
      else { want.delete(i); const c = en.target.firstChild; if (c) { c.width = 0; c.height = 0; c.remove(); } }
    }
    drawNext();
  }, { root: body, rootMargin: "1200px 0px" });
  slots.forEach((s) => slotObs.observe(s));
  // page counter + remember the page
  const pageAt = () => {
    const y = body.scrollTop + 80;
    let lo = 0, hi = slots.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (slots[mid].offsetTop <= y) lo = mid; else hi = mid - 1; }
    return lo;
  };
  let raf = 0, saveT = 0;
  onScroll = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const p = pageAt();
      $("rPage").textContent = `${p + 1} / ${slots.length}`;
      clearTimeout(saveT);
      saveT = setTimeout(() => savePos(file.uri, p), 400);
    });
  };
  body.addEventListener("scroll", onScroll, { passive: true });
  const start = Math.min(store.get("docpos", {})[file.uri] || 0, slots.length - 1);
  if (start > 0) { body.scrollTop = slots[start].offsetTop - 10; toast(`Back on page ${start + 1}`); }
  $("rPage").textContent = `${start + 1} / ${slots.length}`;
}

async function showText(bytes, file, format, my) {
  const r = await extractDocument(new Blob([bytes]), file.name);
  if (my !== token) return;
  const text = String(r.text || "").replace(/\r\n?/g, "\n").trim();
  const body = $("rBody");
  body.textContent = "";
  if (!text) { message("Nothing to read", "This file has no text ReelPlay Lite can show."); return; }
  const wrap = document.createElement("div");
  wrap.className = "rtext";
  const size = store.get("rfs", 17);
  wrap.style.setProperty("--rfs", size + "px");
  body.append(wrap);
  $("rSize").hidden = false;
  $("rSize").onclick = () => {
    const next = SIZES[(SIZES.indexOf(store.get("rfs", 17)) + 1) % SIZES.length];
    store.set("rfs", next);
    wrap.style.setProperty("--rfs", next + "px");
    toast("Text size " + (SIZES.indexOf(next) + 1) + " of " + SIZES.length);
  };
  // build blocks: code-like files as preformatted text, everything else as paragraphs
  let blocks;
  if (["csv", "json", "xml", "log"].includes(format)) {
    const lines = text.split("\n");
    blocks = [];
    for (let i = 0; i < lines.length; i += 400) blocks.push({ tag: "pre", text: lines.slice(i, i + 400).join("\n") });
  } else {
    const blank = (text.match(/\n\s*\n/g) || []).length, lines = (text.match(/\n/g) || []).length;
    const parts = blank > lines / 12 ? text.split(/\n\s*\n/) : text.split("\n");
    blocks = parts.map((p) => p.trim()).filter(Boolean).map((p) => {
      const m = /^#{1,6}\s+(.*)$/.exec(p);
      if (m && (format === "md" || format === "markdown")) return { tag: "h3", text: m[1] };
      return { tag: "p", text: p.replace(/\n/g, " ") };
    });
  }
  // add in batches so a long book never freezes the screen
  let i = 0;
  const restore = store.get("docpos", {})[file.uri] || 0;
  await new Promise((done) => {
    const step = () => {
      if (my !== token) return done();
      const frag = document.createDocumentFragment();
      const end = Math.min(blocks.length, i + 300);
      for (; i < end; i++) { const el = document.createElement(blocks[i].tag); el.textContent = blocks[i].text; frag.append(el); }
      wrap.append(frag);
      if (i < blocks.length) setTimeout(step, 0); else done();
    };
    step();
  });
  if (my !== token) return;
  if (restore > 0.01) { body.scrollTop = restore * (body.scrollHeight - body.clientHeight); toast("Back where you left off"); }
  let saveT = 0;
  onScroll = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const max = body.scrollHeight - body.clientHeight;
      if (max > 0) savePos(file.uri, body.scrollTop / max);
    }, 400);
  };
  body.addEventListener("scroll", onScroll, { passive: true });
}
