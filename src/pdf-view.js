// The PDF page reader: same look and controls as the formatted reader, plus pinch zoom,
// dark pages and "go to page". Page drawing itself stays in docs-ui.js (renderPdf).
import { ICO, injectReaderCss, readerSettings, saveReaderSetting, keepAwake } from "./reader.js";

const CSS = `
.rr.pdf{--bg:#101118}
.rr.pdf .dx-rd{position:absolute;inset:0;touch-action:pan-x pan-y}
.pdf-pages{min-width:min-content;padding:56px 0 62px}
.rr.pdf.dark .dx-pg{background:#141414}
.rr.pdf.dark .dx-pg canvas{filter:invert(.9) hue-rotate(180deg)}
.rr.pdf .rr-b[aria-pressed="true"]{background:var(--btn);color:var(--cur)}
.pdf-wait{position:absolute;left:0;right:0;top:42%;text-align:center;color:var(--mut);font:15px system-ui,sans-serif;pointer-events:none}
.pdf-jump{display:flex;gap:10px}
.pdf-jump input{flex:1;min-width:0;height:46px;border-radius:12px;border:1px solid var(--rule);background:transparent;color:var(--fg);padding:0 14px;font-size:17px}
.pdf-jump button{height:46px;padding:0 22px;border:0;border-radius:12px;background:var(--fg);color:var(--bg);font:700 15px system-ui,sans-serif}
`;

const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const MOON = '<svg viewBox="0 0 24 24"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/></svg>';

export function mountPdfView({ host, doc, L, toast, onBack, onText, onPlainFail }) {
  injectReaderCss();
  if (!document.getElementById("pdfCss")) { const s = mk("style"); s.id = "pdfCss"; s.textContent = CSS; document.head.appendChild(s); }
  const S = readerSettings();
  let dead = false, handle = null, page = 1, total = 0;

  host.innerHTML = "";
  const root = mk("div", "rr t-dusk pdf" + (S.pdfDark ? " dark" : ""));
  const scroller = mk("div", "dx-rd rr-scroll");
  const pages = mk("div", "pdf-pages");
  scroller.appendChild(pages);
  const wait = mk("div", "pdf-wait", "Opening…");

  const button = (label, html, text) => { const b = mk("button", "rr-b", text); if (html) b.innerHTML = html; b.setAttribute("aria-label", label); return b; };
  const top = mk("div", "rr-top");
  const bBack = button("Back", null, "←");
  const ttl = mk("div", "rr-ttl", doc.title || doc.name);
  const bDark = button("Dark pages", MOON);
  const bText = button("Show as text", null, "Text");
  const bMark = button("Bookmark this page", ICO.mark);
  top.append(bBack, ttl, bDark, bText, bMark);

  const bot = mk("div", "rr-bot");
  const prog = mk("div", "rr-prog");
  const bPage = button("Go to page", null, "–");
  const slider = mk("input");
  slider.type = "range"; slider.min = "1"; slider.max = "1"; slider.value = "1"; slider.setAttribute("aria-label", "Page");
  const bOut = button("Zoom out", null, "−"), bIn = button("Zoom in", null, "+");
  prog.append(bPage, slider, bOut, bIn);
  bot.appendChild(prog);

  const sheet = mk("div", "rr-sheet"), bd = mk("div", "bd"), pn = mk("div", "pn");
  sheet.append(bd, pn);
  root.append(scroller, wait, top, bot, sheet);
  host.appendChild(root);

  const closeSheet = () => sheet.classList.remove("on");
  bd.onclick = closeSheet;
  bBack.onclick = onBack;
  bText.onclick = onText;
  bDark.setAttribute("aria-pressed", String(!!S.pdfDark));
  bDark.onclick = () => {
    const on = root.classList.toggle("dark");
    bDark.setAttribute("aria-pressed", String(on));
    saveReaderSetting("pdfDark", on);
  };
  bMark.onclick = async () => {
    if (!handle) return;
    const label = `Page ${page}`;
    await L.saveMark({ docId: doc.id, kind: "bookmark", label, mode: "pages", at_pos: { page } });
    toast("Bookmarked: " + label);
  };
  bPage.onclick = () => {
    if (!handle) return;
    pn.innerHTML = "";
    pn.appendChild(mk("h3", "", "Go to page"));
    const form = mk("form", "pdf-jump");
    const input = mk("input");
    input.type = "number"; input.inputMode = "numeric"; input.min = "1"; input.max = String(total);
    input.placeholder = `1 to ${total}`; input.setAttribute("aria-label", "Page number");
    const go = mk("button", "", "Go");
    form.append(input, go);
    form.onsubmit = (e) => {
      e.preventDefault();
      const n = Math.round(Number(input.value));
      if (!n) return;
      closeSheet();
      handle.goto(n);
    };
    pn.appendChild(form);
    const awake = mk("button", "rr-b", "");
    awake.style.cssText = "width:100%;margin-top:14px";
    const label = () => { awake.textContent = "Keep screen on: " + (S.awake ? "On" : "Off"); };
    awake.onclick = () => { S.awake = !S.awake; saveReaderSetting("awake", S.awake); keepAwake(S.awake); label(); };
    label();
    pn.appendChild(awake);
    sheet.classList.add("on");
    input.focus();
  };
  slider.oninput = () => { if (handle) handle.goto(Number(slider.value)); };
  const zoomBy = (f) => { if (handle) handle.zoom(handle.zoomNow() * f); };
  bOut.onclick = () => zoomBy(1 / 1.3);
  bIn.onclick = () => zoomBy(1.3);

  /* pinch: scale the picture while the fingers move, redraw sharply when they lift */
  let pinch = null;
  const spread = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  scroller.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 2 || !handle) return;
    const box = scroller.getBoundingClientRect();
    const x = (e.touches[0].clientX + e.touches[1].clientX) / 2 - box.left;
    const y = (e.touches[0].clientY + e.touches[1].clientY) / 2 - box.top;
    pinch = { d: spread(e.touches), x, y, k: 1, from: handle.zoomNow() };
    pages.style.transformOrigin = `${scroller.scrollLeft + x}px ${scroller.scrollTop + y}px`;
  }, { passive: true });
  scroller.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    pinch.k = Math.max(1 / pinch.from, Math.min(3.5 / pinch.from, spread(e.touches) / pinch.d));
    pages.style.transform = `scale(${pinch.k})`;
  }, { passive: false });
  const endPinch = () => {
    if (!pinch) return;
    const { x, y, k, from } = pinch;
    pinch = null;
    const cx = scroller.scrollLeft + x, cy = scroller.scrollTop + y;
    pages.style.transform = "";
    const before = pages.scrollHeight || 1, beforeW = pages.scrollWidth || 1;
    handle.zoom(from * k);
    scroller.scrollTop = cy * ((pages.scrollHeight || 1) / before) - y;
    scroller.scrollLeft = cx * ((pages.scrollWidth || 1) / beforeW) - x;
  };
  scroller.addEventListener("touchend", endPinch);
  scroller.addEventListener("touchcancel", endPinch);

  /* tap the page to hide or show the bars */
  let down = null;
  scroller.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; });
  scroller.addEventListener("pointerup", (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 8 && Date.now() - down.t <= 450) root.classList.toggle("hide");
    down = null;
  });

  keepAwake(S.awake);

  return {
    scroller, pages,
    label: { set textContent(v) { bPage.textContent = v; }, get textContent() { return bPage.textContent; } },
    setPage(p, n) { page = p; total = n; slider.max = String(n); if (document.activeElement !== slider) slider.value = String(p); },
    ready(h) { if (dead) { h.stop(); return; } handle = h; total = h.total; slider.max = String(total); wait.remove(); },
    stop() { if (dead) return; dead = true; if (handle) handle.stop(); keepAwake(false); },
    stopped: () => dead,
    fail(e) { host.innerHTML = ""; host.style.overflow = "auto"; onPlainFail(e); },
  };
}
