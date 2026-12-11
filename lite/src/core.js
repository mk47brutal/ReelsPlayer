// Shared helpers for ReelPlay Lite: phone calls, storage, toast, icons, layers (with the Android back button).
import { invoke, convertFileSrc } from "@tauri-apps/api/core";

export const $ = (id) => document.getElementById(id);
export const fileUrl = (path) => convertFileSrc(path);
export const call = (cmd, args) => invoke("plugin:media-store|" + cmd, args);

// ---------- storage ----------
export const store = {
  get(k, d) { try { const v = localStorage.getItem("lite." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("lite." + k, JSON.stringify(v)); } catch {} },
};

// ---------- toast ----------
let toastT = 0;
export function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove("show"), 2000);
}

// ---------- formatting ----------
export const fmtTime = (s) => {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
export const fmtSize = (b) => {
  if (!b || b < 0) return "";
  const u = ["B", "KB", "MB", "GB"]; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return (i < 2 ? Math.round(b) : b.toFixed(b < 10 ? 1 : 0)) + " " + u[i];
};
export const baseName = (n) => String(n || "").replace(/\.[^.]+$/, "");
export const known = (s) => s && !/^<unknown>$/i.test(s) ? s : "";
export const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

// ---------- share ----------
export async function share(uri, mime) {
  try { await call("share", { uri, mime: mime || "*/*" }); }
  catch { toast("Sharing isn't available for this file"); }
}

// ---------- icons (inline SVG, no icon font) ----------
const S = (body, size = 24, fill = "none", stroke = "currentColor", sw = 2) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const HEART = '<path d="M12 20s-7-4.35-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.65-7 10-7 10z"/>';
export const ico = {
  heart: (on, size = 30) => on ? S(HEART, size, "#ff4d6d", "#ff4d6d", 1.8) : S(HEART, size, "none", "#fff", 1.8),
  share: (size = 28) => S('<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z"/>', size, "none", "#fff", 1.8),
  more: (size = 28) => S('<circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/>', size, "#fff", "none"),
  play: (size = 30, c = "#fff") => S('<path d="M8 5l11 7-11 7z"/>', size, c, "none"),
  pause: (size = 30, c = "#fff") => S('<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>', size, c, "none"),
  prev: (size = 30) => S('<rect x="5" y="5" width="2.5" height="14" rx="1"/><path d="M19 5 9 12l10 7z"/>', size, "#fff", "none"),
  next: (size = 30) => S('<rect x="16.5" y="5" width="2.5" height="14" rx="1"/><path d="M5 5l10 7-10 7z"/>', size, "#fff", "none"),
  library: () => S('<path d="M4 6h16M4 12h16M4 18h10"/>', 24, "none", "#fff"),
  close: () => S('<path d="M6 6l12 12M18 6 6 18"/>', 22, "none", "#fff"),
  back: () => S('<path d="M15 5l-7 7 7 7"/>', 24, "none", "#fff"),
  fwd: (c = "#ffffff80") => S('<path d="M9 5l7 7-7 7"/>', 18, "none", c),
  up: () => S('<path d="M6 15l6-6 6 6"/>', 16, "none", "currentColor"),
  list: () => S('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>', 18, "none", "currentColor"),
  doc: () => S('<path d="M7 3h7l5 5v13H7zM14 3v5h5"/>', 22, "none", "#fff"),
  gear: () => S('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 22, "none", "#fff", 1.6),
  heartSm: () => S(HEART, 22, "#fff", "none"),
};

// ---------- layers ----------
// Every sheet and page pushes a history entry, so Android's back button closes the top one
// instead of leaving the app. Closing from a button goes through history too, to stay in step.
const stack = [];
let skipPops = 0, afterPops = null;
export function openLayer(el, onClose) {
  el.hidden = false;
  stack.push({ el, onClose });
  history.pushState({ lite: stack.length }, "");
}
export function closeLayer() { if (stack.length) history.back(); }
// Close every open layer, then run `then` once the history has moved back (opening a new
// layer before that would put its history entry in the wrong place).
export function closeAllLayers(then) {
  const n = stack.length;
  if (!n) { then?.(); return; }
  const items = stack.splice(0);
  for (let i = items.length - 1; i >= 0; i--) dismiss(items[i]);
  skipPops++;
  afterPops = then || null;
  history.go(-n);
}
export const layersOpen = () => stack.length;
export const topLayer = () => stack[stack.length - 1]?.el;
function dismiss(item) { item.el.hidden = true; try { item.onClose?.(); } catch {} }
addEventListener("popstate", () => {
  if (skipPops) { skipPops--; const f = afterPops; afterPops = null; f?.(); return; }
  const item = stack.pop();
  if (item) dismiss(item);
});

// ---------- bottom sheet ----------
// items: { label, val, on, act, cur } ; a row with no act is plain text (details).
export function openSheet(title, items, onClose) {
  $("sheetTitle").textContent = title || "";
  const body = $("sheetBody");
  body.textContent = "";
  for (const it of items) {
    const b = document.createElement(it.act ? "button" : "div");
    b.className = "opt" + (it.cur ? " cur" : "");
    const l = document.createElement("span"); l.textContent = it.label; b.append(l);
    if (it.val != null && it.val !== "") { const v = document.createElement("span"); v.className = "val" + (it.on ? " on" : ""); v.textContent = it.val; b.append(v); }
    // an action keeps the sheet open only by returning exactly true (async actions return a Promise)
    if (it.act) b.onclick = () => { const keep = it.act(); if (keep !== true) closeLayer(); };
    body.append(b);
  }
  $("sheet").scrollTop = 0;
  // already open (a row such as Details swapped the content): keep the same layer
  if ($("sheetWrap").hidden) openLayer($("sheetWrap"), onClose);
  const cur = body.querySelector(".cur");
  if (cur) cur.scrollIntoView({ block: "center" });
}
