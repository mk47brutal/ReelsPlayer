// The theme selector: a button in the Library panel that opens a sheet of previews.
import { STANDARD, EXCLUSIVE, findTheme } from "./registry.js";

const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

export function mountPicker({ current, choose }) {
  const drawer = document.getElementById("drawer");
  const list = document.getElementById("dlist");
  if (!drawer || !list) return;

  const opener = el("button", "", `<span class="th-dot" aria-hidden="true"></span><span class="th-lbl">Themes</span><span class="th-cur"></span><span aria-hidden="true">›</span>`);
  opener.id = "themeBtn";
  opener.type = "button";
  drawer.insertBefore(opener, drawer.querySelector(".dsec.tools") || list);

  const sheet = el("div");
  sheet.id = "themeSheet";
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-label", "Themes");
  sheet.hidden = true;
  sheet.innerHTML = `<div class="th-head"><h2>Themes</h2><button type="button" class="th-close" aria-label="Close themes">✕</button></div><div class="th-body"></div>`;
  document.body.appendChild(sheet);
  const body = sheet.querySelector(".th-body");

  const card = (t) => {
    const b = el("button", "th-card", `<span class="tp tp-${t.id}" aria-hidden="true">${t.preview}</span><span class="th-name">${t.name}</span><span class="th-desc">${t.desc}</span><span class="th-on">✓ In use</span>`);
    b.type = "button";
    b.dataset.id = t.id;
    b.onclick = () => { choose(t.id); mark(); };
    return b;
  };
  const section = (title, note, themes, cls) => {
    const s = el("section", cls, `<div class="th-sec"><h3>${title}</h3><p>${note}</p></div>`);
    const grid = el("div", "th-grid");
    themes.forEach((t) => grid.appendChild(card(t)));
    s.appendChild(grid);
    body.appendChild(s);
  };
  section("Standard", "The original look.", [STANDARD], "th-standard");
  section("ReelPlay Exclusive", `${EXCLUSIVE.length} art-directed looks. All included.`, EXCLUSIVE, "th-exclusive");

  function mark() {
    const id = current();
    body.querySelectorAll(".th-card").forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.id === id)));
    opener.querySelector(".th-cur").textContent = findTheme(id).name;
  }
  const isOpen = () => !sheet.hidden;
  const open = () => {
    mark();
    sheet.hidden = false;
    const sel = body.querySelector('.th-card[aria-pressed="true"]');
    if (sel) sel.scrollIntoView({ block: "nearest" });
  };
  const close = () => { sheet.hidden = true; };
  opener.onclick = open;
  sheet.querySelector(".th-close").onclick = close;
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) close(); });

  // Android back button closes the selector first, then behaves as before
  const back = window.__back;
  window.__back = () => {
    if (isOpen()) { close(); return true; }
    return back ? back() : false;
  };
  mark();
}
