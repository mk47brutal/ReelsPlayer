// The Documents theme: one choice for the whole Docs screen (library, reader, PDF and slides chrome).
// It is stored as the reader's existing "theme" setting, so earlier choices carry over:
// Paper and Sepia become Paper, Dark stays Dark, Black becomes Midnight.
// The colours themselves live in src/ui/docs.css; this file only picks which set is active.

export const DOCS_THEMES = [
  // page / text / accent are used for the swatches and by the reader's colour-contrast check
  { id: "light", name: "Clean Light", desc: "Bright and quiet", page: "#ffffff", text: "#1b1c1e", accent: "#2457d1" },
  { id: "dark", name: "Dark", desc: "Charcoal, easy at night", page: "#1b1c1f", text: "#e6e6e2", accent: "#86a8f5" },
  { id: "midnight", name: "Midnight", desc: "Near-black, high contrast", page: "#07080a", text: "#f3f3f1", accent: "#6f78ff" },
  { id: "paper", name: "Paper", desc: "Warm stock, book type", page: "#f8f4ea", text: "#2a2520", accent: "#8b3a1e" },
  { id: "terminal", name: "Terminal", desc: "Developer docs, green accent", page: "#0e1211", text: "#d8e1dc", accent: "#52c98d" },
];
const OLD = { paper: "paper", sepia: "paper", dusk: "dark", black: "midnight" };
const KEY = "reelplay.reader";

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) { return {}; } };

/** The saved theme id; with nothing saved yet, Clean Light or Dark to match the phone. */
export function docsTheme() {
  const raw = read().theme;
  const id = OLD[raw] || raw;
  if (DOCS_THEMES.some((t) => t.id === id)) return id;
  return window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export const themeInfo = (id) => DOCS_THEMES.find((t) => t.id === id) || DOCS_THEMES[1];

/** Save and apply at once; an open reader hears "docs-theme" and redraws. */
export function setDocsTheme(id) {
  if (!DOCS_THEMES.some((t) => t.id === id)) return;
  const s = read();
  s.theme = id;
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* storage full: still applies for now */ }
  applyDocsTheme(id);
  window.dispatchEvent(new CustomEvent("docs-theme", { detail: id }));
}

export function applyDocsTheme(id = docsTheme()) {
  const root = document.getElementById("docsApp");
  if (root) root.dataset.dt = id;
}

/** The list of themes, used by both Aa sheets. onPick runs after the theme is applied. */
export function themeList(onPick) {
  const list = document.createElement("div");
  list.className = "dt-list";
  list.setAttribute("role", "radiogroup");
  list.setAttribute("aria-label", "Documents theme");
  const cur = docsTheme();
  DOCS_THEMES.forEach((t) => {
    const b = document.createElement("button");
    b.className = "dt-opt";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(t.id === cur));
    b.innerHTML = `<span class="dt-sw" style="background:${t.page};color:${t.text}">Aa<i style="background:${t.accent}"></i></span><span class="dt-nm">${t.name}<small>${t.desc}</small></span>`;
    b.onclick = () => {
      list.querySelectorAll(".dt-opt").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      setDocsTheme(t.id);
      if (onPick) onPick(t.id);
    };
    list.appendChild(b);
  });
  return list;
}
