// The PDF page reader: same look and controls as the formatted reader, plus pinch zoom,
// dark pages and "go to page". Page drawing itself stays in docs-ui.js (renderPdf).
import { ICO, injectReaderCss, readerSettings, saveReaderSetting, keepAwake } from "./reader.js";
import { offsetIn, wrapRange, unwrap } from "./marks.js";

const CSS = `
.rr.pdf{--bg:#101118}
.rr.pdf .dx-rd{position:absolute;inset:0;touch-action:pan-x pan-y}
.pdf-pages{min-width:min-content;padding:56px 0 62px}
.textLayer{position:absolute;inset:0;width:100%!important;height:100%!important;overflow:clip;line-height:1;text-align:left;letter-spacing:normal;word-spacing:normal;-webkit-text-size-adjust:none;text-size-adjust:none;forced-color-adjust:none;--min-font-size:1;--scale-round-x:1px;--scale-round-y:1px}
.textLayer :is(span,br){color:transparent;position:absolute;white-space:pre;transform-origin:0 0;-webkit-user-select:text;user-select:text;cursor:text}
.textLayer>span{--font-height:0;--scale-x:1;--rotate:0deg;font-size:calc(var(--total-scale-factor) * var(--min-font-size) * var(--font-height));transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(calc(1 / var(--min-font-size)))}
.textLayer br{-webkit-user-select:none;user-select:none}
.textLayer ::selection{background:rgba(70,130,255,.35);color:transparent}
.textLayer mark{color:transparent;padding:0;border-radius:2px;-webkit-user-select:text;user-select:text}
.textLayer mark.hl{background:rgba(255,200,0,.38)}
.textLayer mark.f{background:rgba(70,130,255,.32)}
.textLayer mark.f.cur{background:rgba(255,105,0,.5)}
.rr.pdf.dark .dx-pg{background:#141414}
.rr.pdf.dark .dx-pg canvas{filter:invert(.9) hue-rotate(180deg)}
.rr.pdf .rr-b[aria-pressed="true"]{background:var(--btn);color:var(--cur)}
.rr.pdf.feed .dx-rd{scroll-snap-type:y mandatory;overscroll-behavior-y:contain}
.rr.pdf.feed .pdf-pages{padding:8px 0}
.rr.pdf.feed .dx-pg{scroll-snap-align:center;scroll-snap-stop:always}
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
  const bFeed = button("Scroll page by page, like reels", '<svg viewBox="0 0 24 24"><rect x="7" y="4" width="10" height="16" rx="2"/><path d="M12 1.5v0M10 22.5h4"/></svg>');
  let feedOn = false;
  try { feedOn = localStorage.getItem("docs.feed") === "1"; } catch (e) { /* ignore */ }
  const applyFeed = () => { root.classList.toggle("feed", feedOn); bFeed.setAttribute("aria-pressed", String(feedOn)); };
  const bMark = button("Bookmark this page", ICO.mark);
  top.append(bBack, ttl, bFeed, bDark, bText, bMark);

  const bot = mk("div", "rr-bot");
  const prog = mk("div", "rr-prog");
  const bPage = button("Go to page", null, "–");
  const slider = mk("input");
  slider.type = "range"; slider.min = "1"; slider.max = "1"; slider.value = "1"; slider.setAttribute("aria-label", "Page");
  const bOut = button("Zoom out", null, "−"), bIn = button("Zoom in", null, "+");
  prog.append(bPage, slider, bOut, bIn);
  bot.appendChild(prog);

  const bFind = button("Search in document", ICO.search);
  top.insertBefore(bFind, bDark);
  const find = mk("div", "rr-find");
  const fIn = mk("input");
  fIn.type = "text"; fIn.placeholder = "Find in PDF"; fIn.setAttribute("enterkeyhint", "search"); fIn.setAttribute("autocomplete", "off");
  const fCnt = mk("span", "cnt", "");
  const fUp = button("Previous match", ICO.up), fDn = button("Next match", ICO.down), fX = button("Close search", ICO.close);
  find.append(fIn, fCnt, fUp, fDn, fX);
  const hlBtn = mk("button", "rr-hlbtn", "Highlight");

  const sheet = mk("div", "rr-sheet"), bd = mk("div", "bd"), pn = mk("div", "pn");
  sheet.append(bd, pn);
  root.append(scroller, wait, top, find, bot, hlBtn, sheet);
  host.appendChild(root);

  applyFeed();
  bFeed.onclick = () => {
    feedOn = !feedOn;
    try { localStorage.setItem("docs.feed", feedOn ? "1" : "0"); } catch (e) { /* ignore */ }
    applyFeed();
    toast(feedOn ? "Page by page: swipe up for the next page" : "Normal scrolling");
    const cur = pages.querySelector(`.dx-pg[data-n="${page}"]`) || pages.children[page - 1];
    if (cur && feedOn) cur.scrollIntoView({ block: "center" });
  };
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

  /* ---- the text on each drawn page ---- */
  const layers = new Map(); // page number -> text layer
  const layerOf = (n) => { const l = layers.get(n); return l && l.isConnected ? l : null; };
  let marks = [];
  const paintHighlights = (n, layer) => {
    unwrap(layer, "mark.hl");
    for (const m of marks) {
      if (!m.at_pos || m.at_pos.page !== n) continue;
      let { start, end } = m.at_pos;
      const all = layer.textContent, want = m.raw || m.text;
      if (all.slice(start, end) !== want) { start = all.indexOf(want); if (start < 0) continue; end = start + want.length; }
      wrapRange(layer, start, end, () => { const e = mk("mark", "hl"); e.dataset.id = m.id; return e; });
    }
  };

  /* ---- search ---- */
  let hits = [], cur = -1, run = 0, needScroll = false, findT = 0;
  const paintHits = (n, layer) => {
    unwrap(layer, "mark.f");
    let currentEl = null;
    // from the end of the page, so earlier positions stay correct
    for (let k = hits.length - 1; k >= 0; k--) {
      const h = hits[k];
      if (h.page !== n) continue;
      const made = wrapRange(layer, h.start, h.end, () => mk("mark", k === cur ? "f cur" : "f"));
      if (k === cur) currentEl = made[0] || null;
    }
    if (currentEl && needScroll) { needScroll = false; currentEl.scrollIntoView({ block: "center", inline: "nearest" }); }
  };
  const repaintHits = () => layers.forEach((l, n) => { if (l.isConnected) paintHits(n, l); });
  const count = (busy) => { fCnt.textContent = hits.length ? `${cur + 1}/${hits.length}` : busy ? "\u2026" : fIn.value.trim() ? "0" : ""; };
  const show = (k) => {
    if (!hits.length) return;
    cur = (k + hits.length) % hits.length;
    needScroll = true;
    const n = hits[cur].page;
    if (!layerOf(n)) handle.goto(n);
    repaintHits(); // a page that is not drawn yet is painted, and scrolled to, when it arrives
    count();
  };
  const search = async () => {
    const mine = ++run;
    const q = fIn.value.trim().toLowerCase().replace(/\s+/g, " ");
    hits = []; cur = -1;
    repaintHits();
    count(q.length > 1);
    if (q.length < 2 || !handle) return;
    const from = page;
    let first = true;
    const found = [];
    for (let n = 1; n <= total && found.length < 500; n++) {
      let t;
      try { t = await handle.textOf(n); } catch (e) { continue; }
      if (mine !== run || dead) return;
      const low = t.plain.toLowerCase();
      for (let i = low.indexOf(q); i >= 0 && found.length < 500; i = low.indexOf(q, i + q.length)) found.push({ page: n, start: t.at[i], end: t.at[i + q.length - 1] + 1 });
      if (found.length > hits.length) {
        hits = found.slice();
        // jump to the first match at or after the page being read, as soon as there is one
        if (first && hits[hits.length - 1].page >= from) { first = false; show(hits.findIndex((h) => h.page >= from)); } else count();
      }
      if (n % 10 === 0) await new Promise((res) => setTimeout(res)); // keep scrolling smooth in long files
    }
    if (mine !== run || dead) return;
    if (first && hits.length) show(0);
    else count();
  };
  bFind.onclick = () => { find.classList.add("on"); root.classList.remove("hide"); fIn.focus(); };
  fIn.oninput = () => { clearTimeout(findT); findT = setTimeout(search, 250); };
  fIn.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); show(cur + (e.shiftKey ? -1 : 1)); } };
  fUp.onclick = () => show(cur - 1);
  fDn.onclick = () => show(cur + 1);
  fX.onclick = () => { run++; clearTimeout(findT); fIn.value = ""; hits = []; cur = -1; repaintHits(); count(); find.classList.remove("on"); };

  /* ---- highlights ---- */
  let picked = null;
  const onSelect = () => {
    const sel = window.getSelection();
    picked = null;
    if (sel && sel.rangeCount && !sel.isCollapsed) {
      const rg = sel.getRangeAt(0);
      for (const [n, layer] of layers) {
        if (!layer.isConnected || !layer.contains(rg.startContainer) || !layer.contains(rg.endContainer)) continue;
        const start = offsetIn(layer, rg.startContainer, rg.startOffset), end = offsetIn(layer, rg.endContainer, rg.endOffset);
        const raw = layer.textContent.slice(start, end);
        if (raw.trim() && end - start <= 3000) picked = { n, start, end, raw, text: sel.toString().replace(/\s+/g, " ").trim() || raw };
      }
    }
    hlBtn.classList.toggle("on", !!picked);
  };
  document.addEventListener("selectionchange", onSelect);
  hlBtn.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the selection while tapping
  hlBtn.onclick = async () => {
    if (!picked) return;
    const { n, start, end, raw, text } = picked;
    const m = { docId: doc.id, kind: "highlight", text, raw, mode: "pages", at_pos: { page: n, start, end } };
    window.getSelection().removeAllRanges();
    hlBtn.classList.remove("on");
    await L.saveMark(m);
    if (dead) return;
    marks.push(m);
    const l = layerOf(n);
    if (l) { paintHighlights(n, l); paintHits(n, l); }
    toast("Highlighted");
  };
  const askRemove = (m) => {
    pn.innerHTML = "";
    pn.appendChild(mk("h3", "", "Highlight"));
    pn.appendChild(mk("div", "rr-quote", m.text));
    const rm = mk("button", "rr-b", "Remove highlight");
    rm.style.width = "100%";
    rm.onclick = async () => {
      await L.deleteMark(m.id);
      marks = marks.filter((x) => x.id !== m.id);
      layers.forEach((l, n) => { if (l.isConnected) { paintHighlights(n, l); paintHits(n, l); } });
      closeSheet();
      toast("Highlight removed");
    };
    pn.appendChild(rm);
    sheet.classList.add("on");
  };
  const marksReady = L.marksFor(doc.id).then((all) => {
    marks = all.filter((m) => m.kind === "highlight" && m.mode === "pages").concat(marks);
    layers.forEach((l, n) => { if (l.isConnected) paintHighlights(n, l); });
  }).catch((e) => console.warn("highlights not loaded", e));

  /* tap the page to hide or show the bars */
  let down = null;
  scroller.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; });
  scroller.addEventListener("pointerup", (e) => {
    const onMark = e.target.closest && e.target.closest("mark.hl");
    const selecting = window.getSelection && String(window.getSelection());
    if (down && !selecting && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 8 && Date.now() - down.t <= 450) {
      const m = onMark && marks.find((x) => String(x.id) === onMark.dataset.id);
      if (m) askRemove(m);
      else root.classList.toggle("hide");
    }
    down = null;
  });

  keepAwake(S.awake);

  return {
    scroller, pages,
    label: { set textContent(v) { bPage.textContent = v; }, get textContent() { return bPage.textContent; } },
    setPage(p, n) { page = p; total = n; slider.max = String(n); if (document.activeElement !== slider) slider.value = String(p); },
    ready(h) { if (dead) { h.stop(); return; } handle = h; total = h.total; slider.max = String(total); wait.remove(); },
    pageText(n, layer) { layers.set(n, layer); marksReady.then(() => { if (!dead && layer.isConnected) { paintHighlights(n, layer); paintHits(n, layer); } }); },
    stop() { if (dead) return; dead = true; run++; clearTimeout(findT); document.removeEventListener("selectionchange", onSelect); if (handle) handle.stop(); keepAwake(false); },
    stopped: () => dead,
    fail(e) { host.innerHTML = ""; host.style.overflow = "auto"; onPlainFail(e); },
  };
}
