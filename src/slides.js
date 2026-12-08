// Presentation viewer for PowerPoint files (original code; the slides themselves are drawn by pptx-render.js).
//
//  - the slide at its real layout, fitted to the screen; swipe, arrow buttons or keys to change slide;
//    pinch or double-tap to zoom
//  - Play: full-screen slideshow with tap / swipe / key navigation, optional auto-advance and loop,
//    speaker notes, a laser pointer (press and hold) and an end-of-show screen; hidden slides are skipped
//  - Slides: a grid of thumbnails to jump anywhere
//  - Find (with next / previous and "reached the last result"), Go to slide, Notes, bookmarks
//
// It sits inside the Documents screen and uses the app's theme variables, so it follows the chosen look.
import { loadDeck } from "./pptx-render.js";
import { playTransition, createAnim } from "./slide-motion.js";

const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const motionOn = () => document.documentElement.dataset.motion !== "off";

const ICON = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  note: '<path d="M6 4h12v16H6z"/><path d="M9 9h6M9 13h6M9 17h3"/>',
  more: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  left: '<path d="M14 6l-6 6 6 6"/>',
  right: '<path d="M10 6l6 6-6 6"/>',
  up: '<path d="M6 14l6-6 6 6"/>',
  down: '<path d="M6 10l6 6 6-6"/>',
  loop: '<path d="M17 3l3 3-3 3"/><path d="M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3"/><path d="M20 13v2a3 3 0 0 1-3 3H4"/>',
  timer: '<circle cx="12" cy="13" r="7"/><path d="M12 9v4l2.5 2M9.5 3h5"/>',
  rotate: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/>',
  mark: '<path d="M7 4h10v16l-5-4-5 4z"/>',
};
const ico = (n, s = 22) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

const CSS = `
.sv{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--bg,#0a0b10);color:#fff;overflow:hidden;-webkit-tap-highlight-color:transparent}
.sv button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
.sv-top{display:flex;align-items:center;gap:2px;padding:calc(max(env(safe-area-inset-top,0px),10px) + 6px) 6px 6px;border-bottom:1px solid var(--line,rgba(255,255,255,.08));flex:none}
.sv-ib{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;flex:none;color:#fff;opacity:.92}
.sv-ib:active,.sv-ib.on{background:rgba(255,255,255,.12)}
.sv-ib[disabled]{opacity:.3}
.sv-ttl{flex:1;min-width:0;padding:0 6px;font-size:15px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sv-find{display:none;align-items:center;gap:2px;padding:6px 8px;border-bottom:1px solid var(--line,rgba(255,255,255,.08));flex:none}
.sv-find.on{display:flex}
.sv-find input{flex:1;min-width:0;height:40px;border-radius:10px;border:1px solid var(--line,rgba(255,255,255,.14));background:var(--card,#14151d);color:#fff;padding:0 12px;font:inherit;font-size:15px;outline:none}
.sv-find .cnt{font-size:12px;opacity:.7;min-width:48px;text-align:center}
.sv-main{flex:1;min-height:0;display:flex;flex-direction:column}
.sv-stage{flex:1;min-height:0;overflow:auto;display:flex;padding:12px;touch-action:pan-x pan-y;overscroll-behavior:contain;background:radial-gradient(120% 80% at 50% 0,rgba(255,255,255,.035),transparent)}
.sv-box{margin:auto;flex:none;position:relative;background:#fff;box-shadow:0 6px 26px rgba(0,0,0,.5);overflow:hidden;border-radius:2px}
.sv-holder{position:absolute;left:0;top:0;transform-origin:0 0;user-select:none;-webkit-user-select:none}
.sv-holder mark,.sv-play mark{background:rgba(255,214,10,.55);color:inherit;border-radius:2px}
.sv-holder mark.cur{background:rgba(255,120,0,.75);outline:2px solid rgba(255,120,0,.95)}
.sv-notes{display:none;flex:none;max-height:30vh;overflow:auto;padding:10px 16px;border-top:1px solid var(--line,rgba(255,255,255,.08));font-size:14px;line-height:1.5;white-space:pre-wrap;color:rgba(255,255,255,.88);background:var(--card,#14151d)}
.sv-notes.on{display:block}
.sv-notes .lb{font-size:11px;letter-spacing:.8px;text-transform:uppercase;opacity:.55;margin-bottom:4px}
.sv-notes .none{opacity:.5;font-style:italic}
.sv-bar{display:flex;align-items:center;gap:6px;padding:8px 10px calc(env(safe-area-inset-bottom,0px) + 10px);border-top:1px solid var(--line,rgba(255,255,255,.08));flex:none}
.sv-cnt{flex:1;height:44px;border-radius:12px;font-size:15px;font-weight:650;letter-spacing:.3px;background:rgba(255,255,255,.07)}
.sv-cnt small{opacity:.6;font-weight:500}
.sv-play-btn{height:44px;padding:0 18px 0 14px;border-radius:22px;background:var(--accent,#fe2c55)!important;font-weight:700;font-size:15px;display:flex;align-items:center;gap:6px;flex:none}
.sv-sheet{position:absolute;inset:0;z-index:5;display:none;flex-direction:column;justify-content:flex-end;background:rgba(0,0,0,.55)}
.sv-sheet.on{display:flex}
.sv-sheet .pn{background:var(--bg,#0a0b10);border-radius:18px 18px 0 0;max-height:86%;min-height:52%;display:flex;flex-direction:column;border-top:1px solid var(--line,rgba(255,255,255,.1))}
.sv-sheet .hd{display:flex;align-items:center;padding:14px 8px 6px 18px;font-weight:700;font-size:16px}
.sv-sheet .hd span{flex:1}
.sv-grid{overflow:auto;padding:8px 14px calc(env(safe-area-inset-bottom,0px) + 16px);display:grid;grid-template-columns:repeat(2,1fr);gap:14px 12px;align-content:start}
.sv-th{display:block;text-align:left;border-radius:10px;padding:0}
.sv-th .pic{position:relative;overflow:hidden;background:#fff;border-radius:6px;border:2px solid transparent;box-shadow:0 2px 10px rgba(0,0,0,.4)}
.sv-th.cur .pic{border-color:var(--accent,#fe2c55)}
.sv-th .cap{display:flex;gap:6px;align-items:baseline;margin-top:6px;font-size:12px;color:rgba(255,255,255,.8);min-width:0}
.sv-th .cap b{flex:none;opacity:.9}
.sv-th .cap i{font-style:normal;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;opacity:.75}
.sv-th.hid .pic{opacity:.45}
.sv-th .tag{position:absolute;right:6px;top:6px;font-size:10px;padding:2px 6px;border-radius:8px;background:rgba(0,0,0,.65);color:#fff;z-index:2}
.sv-menu{position:absolute;right:8px;top:calc(max(env(safe-area-inset-top,0px),10px) + 56px);z-index:6;display:none;min-width:210px;border-radius:14px;background:var(--card,#14151d);border:1px solid var(--line,rgba(255,255,255,.12));box-shadow:0 10px 30px rgba(0,0,0,.55);padding:6px}
.sv-menu.on{display:block}
.sv-menu button{display:flex;width:100%;align-items:center;gap:10px;padding:12px;border-radius:10px;font-size:14.5px;text-align:left}
.sv-menu button:active{background:rgba(255,255,255,.1)}
.sv-jump{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 74px);transform:translateX(-50%);z-index:6;display:none;align-items:center;gap:8px;padding:10px 12px;border-radius:14px;background:var(--card,#14151d);border:1px solid var(--line,rgba(255,255,255,.12));box-shadow:0 10px 30px rgba(0,0,0,.55)}
.sv-jump.on{display:flex}
.sv-jump input{width:76px;height:40px;border-radius:10px;border:1px solid var(--line,rgba(255,255,255,.14));background:var(--bg,#0a0b10);color:#fff;text-align:center;font:inherit;font-size:16px;outline:none}
.sv-jump span{font-size:13px;opacity:.7}
.sv-jump button{height:40px;padding:0 16px;border-radius:10px;background:var(--accent,#fe2c55);font-weight:700}
.sv-load{position:absolute;inset:0;z-index:7;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center;background:var(--bg,#0a0b10);text-align:center;padding:24px}
.sv-load .bar{width:min(70%,260px);height:4px;border-radius:4px;background:rgba(255,255,255,.14);overflow:hidden}
.sv-load .bar i{display:block;height:100%;width:0;background:var(--accent,#fe2c55);transition:width .15s}
.sv-load .msg{font-size:14px;opacity:.8;line-height:1.5;max-width:300px}
.sv-load button{padding:11px 18px;border-radius:12px;background:var(--accent,#fe2c55);font-weight:700;font-size:14px}
.sv-toast{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 80px);transform:translateX(-50%);z-index:9;background:#000d;padding:9px 15px;border-radius:12px;font-size:13px;max-width:86%;text-align:center;pointer-events:none}
/* slideshow */
.sv-play{position:fixed;inset:0;z-index:20;background:#000;display:none;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;cursor:none}
.sv-play.on{display:block}
.sv-play.ui{cursor:default}
.pl-stage{position:absolute;inset:0;display:grid;place-items:center}
.pl-slide{position:absolute;overflow:hidden;background:#fff}
.pl-slide .sv-holder{position:absolute}
.pl-end{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:rgba(255,255,255,.85);font-size:18px;text-align:center}
.pl-end small{font-size:13px;opacity:.6}
.pl-end.on{display:flex}
.pl-ui{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .2s}
.sv-play.ui .pl-ui{opacity:1}
.pl-ui>*{pointer-events:auto}
.pl-x{position:absolute;right:10px;top:calc(max(env(safe-area-inset-top,0px),8px) + 4px);width:46px;height:46px;border-radius:23px;background:rgba(30,30,30,.72);display:grid;place-items:center}
.pl-pos{position:absolute;left:12px;top:calc(max(env(safe-area-inset-top,0px),8px) + 14px);font-size:13px;font-weight:650;padding:5px 10px;border-radius:12px;background:rgba(30,30,30,.72)}
.pl-chips{position:absolute;left:0;right:0;bottom:calc(env(safe-area-inset-bottom,0px) + 14px);display:flex;justify-content:center;gap:6px;flex-wrap:nowrap;padding:0 8px}
.pl-chip{display:flex;align-items:center;gap:5px;height:40px;padding:0 12px;border-radius:20px;background:rgba(30,30,30,.78);font-size:12.5px;font-weight:600;white-space:nowrap;outline:none}
.sv-play button{outline:none}
.pl-chip.on{background:var(--accent,#fe2c55)}
.pl-prog{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,.14)}
.pl-prog i{display:block;height:100%;width:0;background:var(--accent,#fe2c55)}
.pl-notes{position:absolute;left:0;right:0;bottom:calc(env(safe-area-inset-bottom,0px) + 66px);max-height:34%;overflow:auto;padding:10px 18px;background:rgba(0,0,0,.78);font-size:15px;line-height:1.5;white-space:pre-wrap;display:none;pointer-events:auto}
.pl-notes.on{display:block}
.pl-laser{position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:radial-gradient(circle,#ff2a2a 0,#ff2a2a 40%,rgba(255,42,42,.35) 60%,transparent 72%);display:none;pointer-events:none;box-shadow:0 0 16px 6px rgba(255,40,40,.5)}
`;
function injectCss() {
  if (document.getElementById("sv-css")) return;
  const s = document.createElement("style");
  s.id = "sv-css";
  s.textContent = CSS;
  document.head.appendChild(s);
}

export function mountSlides({ host, doc, v, L, toast, onBack, onPlain }) {
  injectCss();
  let dead = false, deck = null, cur = 0, zoom = 1, token = 0;
  let query = "", hits = [], hitPos = -1; // hits: [{ slide, k }] across the deck
  let marks = new Map(); // slide index -> bookmark id
  let notesOn = false;
  try { notesOn = localStorage.getItem("reelplay.slideNotes") === "1"; } catch (e) { /* ignore */ }
  const cleanups = [];
  const on = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); cleanups.push(() => t.removeEventListener(ev, fn, o)); };
  const native = (fn) => { try { if (window.ReelNative) fn(window.ReelNative); } catch (e) { /* ignore */ } };

  host.innerHTML = "";
  const root = mk("div", "sv");
  const top = mk("div", "sv-top");
  const bBack = mk("button", "sv-ib"); bBack.innerHTML = ico("back"); bBack.setAttribute("aria-label", "Back");
  const ttl = mk("div", "sv-ttl", doc.title || doc.name || "Presentation");
  const bFind = mk("button", "sv-ib"); bFind.innerHTML = ico("search"); bFind.setAttribute("aria-label", "Find in presentation");
  const bGrid = mk("button", "sv-ib"); bGrid.innerHTML = ico("grid"); bGrid.setAttribute("aria-label", "All slides");
  const bNotes = mk("button", "sv-ib"); bNotes.innerHTML = ico("note"); bNotes.setAttribute("aria-label", "Speaker notes");
  const bMore = mk("button", "sv-ib"); bMore.innerHTML = ico("more"); bMore.setAttribute("aria-label", "More");
  top.append(bBack, ttl, bFind, bGrid, bNotes, bMore);

  const find = mk("div", "sv-find");
  const fIn = mk("input"); fIn.type = "text"; fIn.placeholder = "Find in presentation"; fIn.setAttribute("enterkeyhint", "search"); fIn.setAttribute("autocomplete", "off");
  const fCnt = mk("span", "cnt", "");
  const fUp = mk("button", "sv-ib"); fUp.innerHTML = ico("up"); fUp.setAttribute("aria-label", "Previous result");
  const fDn = mk("button", "sv-ib"); fDn.innerHTML = ico("down"); fDn.setAttribute("aria-label", "Next result");
  const fX = mk("button", "sv-ib"); fX.innerHTML = ico("close"); fX.setAttribute("aria-label", "Close search");
  find.append(fIn, fCnt, fUp, fDn, fX);

  const main = mk("div", "sv-main");
  const stage = mk("div", "sv-stage");
  const box = mk("div", "sv-box");
  const holder = mk("div", "sv-holder");
  box.appendChild(holder); stage.appendChild(box);
  const notes = mk("div", "sv-notes");
  main.append(stage, notes);

  const bar = mk("div", "sv-bar");
  const bPrev = mk("button", "sv-ib"); bPrev.innerHTML = ico("left"); bPrev.setAttribute("aria-label", "Previous slide");
  const bCnt = mk("button", "sv-cnt"); bCnt.setAttribute("aria-label", "Go to slide");
  const bNext = mk("button", "sv-ib"); bNext.innerHTML = ico("right"); bNext.setAttribute("aria-label", "Next slide");
  const bPlay = mk("button", "sv-play-btn"); bPlay.innerHTML = ico("play", 20) + "<span>Play</span>"; bPlay.setAttribute("aria-label", "Play slideshow");
  bar.append(bPrev, bCnt, bNext, bPlay);

  const sheet = mk("div", "sv-sheet");
  const sheetPn = mk("div", "pn");
  const sheetHd = mk("div", "hd");
  const sheetTt = mk("span", "", "Slides");
  const sheetX = mk("button", "sv-ib"); sheetX.innerHTML = ico("close"); sheetX.setAttribute("aria-label", "Close");
  sheetHd.append(sheetTt, sheetX);
  const grid = mk("div", "sv-grid");
  sheetPn.append(sheetHd, grid); sheet.appendChild(sheetPn);

  const menu = mk("div", "sv-menu");
  const jump = mk("div", "sv-jump");
  const jIn = mk("input"); jIn.type = "number"; jIn.inputMode = "numeric"; jIn.min = "1"; jIn.setAttribute("enterkeyhint", "go");
  const jOf = mk("span", "", "");
  const jGo = mk("button", "", "Go");
  jump.append(mk("span", "", "Slide"), jIn, jOf, jGo);

  const load = mk("div", "sv-load");
  const loadMsg = mk("div", "msg", "Opening presentation…");
  const loadBar = mk("div", "bar"); const loadFill = mk("i"); loadBar.appendChild(loadFill);
  load.append(loadMsg, loadBar);

  /* slideshow layer */
  const play = mk("div", "sv-play");
  const plStage = mk("div", "pl-stage");
  const plEnd = mk("div", "pl-end"); plEnd.append(mk("div", "", "End of slideshow"), mk("small", "", "Tap to exit"));
  const plUi = mk("div", "pl-ui");
  const plX = mk("button", "pl-x"); plX.innerHTML = ico("close"); plX.setAttribute("aria-label", "Exit slideshow");
  const plPos = mk("div", "pl-pos", "");
  const plChips = mk("div", "pl-chips");
  const cTimer = mk("button", "pl-chip"); const cLoop = mk("button", "pl-chip"); const cNotes = mk("button", "pl-chip"); const cRot = mk("button", "pl-chip");
  cLoop.innerHTML = ico("loop", 18) + "<span>Loop</span>"; cNotes.innerHTML = ico("note", 18) + "<span>Notes</span>"; cRot.innerHTML = ico("rotate", 18); cRot.setAttribute("aria-label", "Rotate screen"); cRot.style.padding = "0 11px";
  plChips.append(cTimer, cLoop, cNotes, cRot);
  const plProg = mk("div", "pl-prog"); const plProgFill = mk("i"); plProg.appendChild(plProgFill);
  const plNotes = mk("div", "pl-notes");
  plUi.append(plX, plPos, plChips);
  const laser = mk("div", "pl-laser");
  play.append(plStage, plEnd, plNotes, plUi, plProg, laser);

  const tst = mk("div", "sv-toast"); tst.style.display = "none";
  root.append(top, find, main, bar, sheet, menu, jump, load, play, tst);
  host.appendChild(root);

  let tstT = 0;
  const say = (msg, ms = 1800) => { tst.textContent = msg; tst.style.display = ""; clearTimeout(tstT); tstT = setTimeout(() => { tst.style.display = "none"; }, ms); };

  /* ------------------------------------------------------------ the slide on screen */
  const fitScale = () => {
    if (!deck) return 1;
    const aw = Math.max(40, stage.clientWidth - 24), ah = Math.max(40, stage.clientHeight - 24);
    return Math.min(aw / deck.width, ah / deck.height);
  };
  const layout = () => {
    if (!deck) return;
    const s = fitScale() * zoom;
    box.style.width = deck.width * s + "px";
    box.style.height = deck.height * s + "px";
    holder.style.transform = `scale(${s})`;
  };
  const setZoom = (z, cx, cy) => {
    const old = fitScale() * zoom;
    const nz = clamp(z, 1, 5);
    if (nz === zoom) return;
    // keep the point under the fingers where it is
    const r = box.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    const px = ((cx == null ? sr.left + sr.width / 2 : cx) - r.left) / old, py = ((cy == null ? sr.top + sr.height / 2 : cy) - r.top) / old;
    zoom = nz;
    layout();
    const r2 = box.getBoundingClientRect();
    const ns = fitScale() * zoom;
    stage.scrollLeft += r2.left + px * ns - (cx == null ? sr.left + sr.width / 2 : cx);
    stage.scrollTop += r2.top + py * ns - (cy == null ? sr.top + sr.height / 2 : cy);
  };

  function highlight(rootEl, q, activeK) {
    const marksOut = [];
    if (!q) return marksOut;
    const low = q.toLowerCase();
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const t = node.nodeValue, lt = t.toLowerCase();
      let i = lt.indexOf(low);
      if (i < 0) continue;
      const frag = document.createDocumentFragment();
      let last = 0;
      while (i >= 0) {
        if (i > last) frag.appendChild(document.createTextNode(t.slice(last, i)));
        const m = mk("mark", "", t.slice(i, i + q.length));
        frag.appendChild(m); marksOut.push(m);
        last = i + q.length;
        i = lt.indexOf(low, last);
      }
      if (last < t.length) frag.appendChild(document.createTextNode(t.slice(last)));
      node.parentNode.replaceChild(frag, node);
    }
    if (marksOut[activeK]) marksOut[activeK].classList.add("cur");
    return marksOut;
  }

  const slideNotes = (i) => {
    const s = deck && deck.slides[i];
    notes.innerHTML = "";
    notes.appendChild(mk("div", "lb", "Notes"));
    notes.appendChild(s && s.notes ? mk("div", "", s.notes) : mk("div", "none", "No notes on this slide"));
  };

  async function show(i, dir = 0, activeK = -1) {
    if (!deck || dead) return;
    i = clamp(i, 0, deck.slides.length - 1);
    const my = ++token;
    cur = i;
    const el = await deck.slides[i].render();
    if (dead || my !== token) return;
    holder.innerHTML = "";
    holder.style.width = deck.width + "px"; holder.style.height = deck.height + "px";
    holder.appendChild(el);
    if (query) {
      const m = highlight(el, query, activeK);
      const cm = m[activeK];
      if (cm && zoom > 1) cm.scrollIntoView({ block: "center", inline: "center" });
    }
    layout();
    if (dir && motionOn()) box.animate([{ transform: feed ? `translateY(${dir * 70}px)` : `translateX(${dir * 36}px)`, opacity: 0.2 }, { transform: "none", opacity: 1 }], { duration: feed ? 220 : 170, easing: "ease-out" });
    bCnt.innerHTML = `${i + 1} <small>/ ${deck.slides.length}</small>`;
    bPrev.disabled = i === 0; bNext.disabled = i === deck.slides.length - 1;
    slideNotes(i);
    bMore.classList.toggle("on", marks.has(i));
    const n = deck.slides.length;
    L.setProgress(doc.id, { frac: n > 1 ? i / (n - 1) : 1, page: i + 1, mode: "slides" });
  }
  const go = (i, dir) => { if (!deck) return; i = clamp(i, 0, deck.slides.length - 1); if (i === cur && holder.firstChild) return; zoom = 1; stage.scrollLeft = stage.scrollTop = 0; show(i, dir == null ? Math.sign(i - cur) : dir); };

  bPrev.onclick = () => go(cur - 1);
  bNext.onclick = () => go(cur + 1);

  /* gestures on the slide: swipe, pinch, double-tap */
  let tStart = null, pinch = null, lastTap = 0;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  on(stage, "touchstart", (e) => {
    if (e.touches.length === 2) { pinch = { d: dist(e.touches), z: zoom }; tStart = null; return; }
    if (e.touches.length === 1) tStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  }, { passive: true });
  on(stage, "touchmove", (e) => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const m = { x: (e.touches[0].clientX + e.touches[1].clientX) / 2, y: (e.touches[0].clientY + e.touches[1].clientY) / 2 };
      setZoom(pinch.z * dist(e.touches) / pinch.d, m.x, m.y);
    }
  }, { passive: false });
  on(stage, "touchend", (e) => {
    if (pinch) { if (e.touches.length < 2) { pinch = null; if (zoom < 1.08) setZoom(1); } return; }
    if (!tStart || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - tStart.x, dy = e.changedTouches[0].clientY - tStart.y, dt = Date.now() - tStart.t;
    tStart = null;
    if (zoom === 1 && !feed && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 700) { go(cur + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); return; }
    if (zoom === 1 && feed && Math.abs(dy) > 48 && Math.abs(dy) > Math.abs(dx) * 1.4 && dt < 700) { go(cur + (dy < 0 ? 1 : -1), dy < 0 ? 1 : -1); return; }
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && dt < 300) {
      const now = Date.now();
      if (now - lastTap < 320) { lastTap = 0; setZoom(zoom > 1 ? 1 : 2.4, e.changedTouches[0].clientX, e.changedTouches[0].clientY); }
      else lastTap = now;
    }
  }, { passive: true });
  on(stage, "dblclick", (e) => setZoom(zoom > 1 ? 1 : 2.4, e.clientX, e.clientY));
  on(stage, "click", (e) => { const a = e.target.closest && e.target.closest("[data-href]"); if (a) { try { window.open(a.dataset.href, "_blank"); } catch (err) { say(a.dataset.href, 3000); } } });

  /* ------------------------------------------------------------ notes, menu, jump, contents */
  const applyNotes = () => { notes.classList.toggle("on", notesOn); bNotes.classList.toggle("on", notesOn); requestAnimationFrame(layout); };
  bNotes.onclick = () => { notesOn = !notesOn; try { localStorage.setItem("reelplay.slideNotes", notesOn ? "1" : "0"); } catch (e) { /* ignore */ } applyNotes(); };

  const closeMenu = () => menu.classList.remove("on");
  const closeJump = () => jump.classList.remove("on");
  const openJump = () => { closeMenu(); jOf.textContent = "of " + deck.slides.length; jIn.max = String(deck.slides.length); jIn.value = ""; jIn.placeholder = String(cur + 1); jump.classList.add("on"); jIn.focus(); };
  const doJump = () => { const n = parseInt(jIn.value, 10); if (!Number.isFinite(n) || n < 1 || n > deck.slides.length) { say("Enter a slide number from 1 to " + deck.slides.length); return; } closeJump(); jIn.blur(); go(n - 1); };
  bCnt.onclick = () => (jump.classList.contains("on") ? closeJump() : openJump());
  jGo.onclick = doJump;
  on(jIn, "keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doJump(); } });

  async function loadMarks() {
    marks = new Map();
    try { for (const m of await L.marksFor(doc.id)) if (m.kind === "bookmark" && m.mode === "slides" && m.at_pos && m.at_pos.slide != null) marks.set(m.at_pos.slide, m.id); } catch (e) { /* ignore */ }
    bMore.classList.toggle("on", marks.has(cur));
  }
  async function toggleMark() {
    closeMenu();
    if (marks.has(cur)) { await L.deleteMark(marks.get(cur)); marks.delete(cur); say("Bookmark removed"); }
    else {
      const s = deck.slides[cur];
      const m = await L.saveMark({ docId: doc.id, kind: "bookmark", mode: "slides", label: `Slide ${cur + 1}${s.title ? ": " + s.title : ""}`.slice(0, 80), at_pos: { slide: cur } });
      marks.set(cur, m.id); say("Bookmarked slide " + (cur + 1));
    }
    bMore.classList.toggle("on", marks.has(cur));
  }
  bMore.onclick = () => {
    closeJump();
    if (menu.classList.contains("on")) { closeMenu(); return; }
    menu.innerHTML = "";
    const item = (label, fn) => { const b = mk("button", "", label); b.onclick = () => { closeMenu(); fn(); }; menu.appendChild(b); };
    item(marks.has(cur) ? "Remove bookmark" : "Bookmark this slide", toggleMark);
    item("Go to slide…", openJump);
    item(feed ? "Scroll like reels: on" : "Scroll like reels: off", () => {
      feed = !feed;
      try { localStorage.setItem("docs.feed", feed ? "1" : "0"); } catch (e) { /* ignore */ }
      toast(feed ? "Swipe up for the next slide" : "Swipe sideways for the next slide");
    });
    item("Slideshow", () => startPlay());
    if (onPlain) item("Text outline", onPlain);
    menu.classList.add("on");
  };
  on(root, "pointerdown", (e) => { if (menu.classList.contains("on") && !menu.contains(e.target) && e.target !== bMore && !bMore.contains(e.target)) closeMenu(); if (jump.classList.contains("on") && !jump.contains(e.target) && !bCnt.contains(e.target)) closeJump(); }, true);

  const thumbs = [];
  let io = null;
  function openSheet() {
    closeMenu(); closeJump();
    grid.innerHTML = ""; thumbs.length = 0;
    if (io) io.disconnect();
    const w = Math.floor((Math.min(root.clientWidth, 640) - 28 - 12) / 2) - 4;
    const h = Math.round(w * deck.height / deck.width);
    io = new IntersectionObserver((es) => {
      for (const en of es) {
        if (!en.isIntersecting) continue;
        const idx = Number(en.target.dataset.i);
        io.unobserve(en.target);
        deck.slides[idx].render().then((el) => {
          if (dead || !en.target.isConnected) return;
          const hold = mk("div", "sv-holder"); hold.style.cssText = `width:${deck.width}px;height:${deck.height}px;transform:scale(${w / deck.width});pointer-events:none`;
          hold.appendChild(el); en.target.appendChild(hold);
        }).catch(() => {});
      }
    }, { root: grid, rootMargin: "300px" });
    deck.slides.forEach((s, i) => {
      const b = mk("button", "sv-th" + (i === cur ? " cur" : "") + (s.hidden ? " hid" : ""));
      const pic = mk("div", "pic"); pic.style.cssText = `width:${w}px;height:${h}px`; pic.dataset.i = i;
      if (marks.has(i)) pic.appendChild(Object.assign(mk("span", "tag"), { textContent: "★" }));
      else if (s.hidden) pic.appendChild(mk("span", "tag", "Hidden"));
      const cap = mk("div", "cap"); cap.append(mk("b", "", String(i + 1)), mk("i", "", s.title || "")); cap.style.width = w + "px";
      b.append(pic, cap);
      b.onclick = () => { closeSheet(); go(i); };
      grid.appendChild(b); thumbs.push(b); io.observe(pic);
    });
    sheet.classList.add("on");
    const c = thumbs[cur]; if (c) requestAnimationFrame(() => c.scrollIntoView({ block: "center" }));
  }
  function closeSheet() { sheet.classList.remove("on"); if (io) { io.disconnect(); io = null; } grid.innerHTML = ""; }
  bGrid.onclick = () => (sheet.classList.contains("on") ? closeSheet() : openSheet());
  sheetX.onclick = closeSheet;
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeSheet(); });

  /* ------------------------------------------------------------ find */
  function runSearch(q) {
    query = q.trim(); hits = []; hitPos = -1;
    if (!query) { fCnt.textContent = ""; show(cur); return; }
    const low = query.toLowerCase();
    deck.slides.forEach((s) => {
      const t = s.text.toLowerCase(); let n = 0, i = t.indexOf(low);
      while (i >= 0) { hits.push({ slide: s.index, k: n++ }); i = t.indexOf(low, i + low.length); }
    });
    if (!hits.length) { fCnt.textContent = "0"; show(cur); say("No results"); return; }
    // start at the first result on or after the slide being viewed
    hitPos = Math.max(0, hits.findIndex((h) => h.slide >= cur));
    gotoHit();
  }
  function gotoHit() { const h = hits[hitPos]; fCnt.textContent = `${hitPos + 1}/${hits.length}`; if (h.slide === cur) show(cur, 0, h.k); else { zoom = 1; show(h.slide, Math.sign(h.slide - cur), h.k); } }
  const stepHit = (d) => {
    if (!hits.length) { runSearch(fIn.value); return; }
    const n = hitPos + d;
    if (n < 0) { say("Reached the first result"); return; }
    if (n >= hits.length) { say("Reached the last result"); return; }
    hitPos = n; gotoHit();
  };
  const openFind = () => { find.classList.add("on"); bFind.classList.add("on"); fIn.focus(); requestAnimationFrame(layout); };
  const closeFind = () => { find.classList.remove("on"); bFind.classList.remove("on"); fIn.blur(); if (query) { query = ""; hits = []; hitPos = -1; fCnt.textContent = ""; show(cur); } requestAnimationFrame(layout); };
  bFind.onclick = () => (find.classList.contains("on") ? closeFind() : openFind());
  fX.onclick = closeFind;
  fUp.onclick = () => stepHit(-1);
  fDn.onclick = () => stepHit(1);
  on(fIn, "keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); if (fIn.value.trim() !== query) runSearch(fIn.value); else stepHit(e.shiftKey ? -1 : 1); } });

  /* ------------------------------------------------------------ slideshow */
  let feed = false; try { feed = localStorage.getItem("docs.feed") === "1"; } catch (e) { /* ignore */ }
  let curAnim = null, curMotion = null, playing = false, order = [], pos = 0, atEnd = false, autoMs = 0, loopOn = false, plNotesOn = false, uiT = 0, autoT = 0, showTok = 0, landscape = false;
  const AUTO_STEPS = [0, 3000, 5000, 10000, 15000];
  const label = () => { cTimer.innerHTML = ico("timer", 18) + "<span>" + (autoMs ? "Auto " + autoMs / 1000 + "s" : "Auto off") + "</span>"; cTimer.classList.toggle("on", !!autoMs); };
  const plFit = (slideEl) => {
    const w = play.clientWidth || window.innerWidth, h = play.clientHeight || window.innerHeight;
    const s = Math.min(w / deck.width, h / deck.height);
    slideEl.style.width = deck.width * s + "px"; slideEl.style.height = deck.height * s + "px";
    slideEl.style.left = (w - deck.width * s) / 2 + "px"; slideEl.style.top = (h - deck.height * s) / 2 + "px";
    const hold = slideEl.firstChild; if (hold) hold.style.transform = `scale(${s})`;
  };
  const ping = () => { play.classList.add("ui"); clearTimeout(uiT); uiT = setTimeout(() => play.classList.remove("ui"), 2400); };
  const kick = () => {
    clearTimeout(autoT);
    const tr = curMotion && curMotion.transition;
    const ms = autoMs || (tr && tr.advTm != null ? tr.advTm : 0);
    if (playing && ms && !atEnd) autoT = setTimeout(() => step(1), ms);
  };

  async function plShow(p, dir, finalState) {
    const my = ++showTok;
    const i = order[p];
    const el = await deck.slides[i].render();
    if (!playing || my !== showTok) return;
    const wrap = mk("div", "pl-slide");
    const hold = mk("div", "sv-holder"); hold.style.cssText = `width:${deck.width}px;height:${deck.height}px;transform-origin:0 0`;
    hold.appendChild(el); wrap.appendChild(hold);
    plStage.appendChild(wrap); plFit(wrap);
    const old = [...plStage.children].filter((c) => c !== wrap);
    const mo = deck.slides[i].motion || { transition: null, groups: [] };
    const trSrc = dir < 0 && old.length ? (deck.slides[cur] && deck.slides[cur].motion) : mo;
    const tr = trSrc && trSrc.transition;
    if (curAnim) curAnim.stop();
    curAnim = null; curMotion = mo;
    if (motionOn() && old.length && dir !== 0 && tr) {
      old.forEach((o) => { o.style.zIndex = "0"; }); wrap.style.zIndex = "1";
      playTransition(tr, old[old.length - 1], wrap, dir < 0).then(() => old.forEach((o) => o.remove()));
    } else if (motionOn() && dir !== 0 && !tr && old.length === 0) {
      wrap.animate([{ opacity: 0, transform: `translateX(${dir * 5}%)` }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
    } else if (motionOn() && dir !== 0 && !tr) {
      wrap.animate([{ opacity: 0, transform: `translateX(${dir * 5}%)` }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
      setTimeout(() => old.forEach((o) => o.remove()), 230);
    } else old.forEach((o) => o.remove());
    if (mo.groups.length) {
      curAnim = createAnim(el, mo.groups, deck.width, deck.height);
      if (finalState) curAnim.all(); else curAnim.runAuto(() => kick());
    }
    plPos.textContent = `${p + 1} / ${order.length}`;
    plProgFill.style.width = (order.length > 1 ? (p / (order.length - 1)) * 100 : 100) + "%";
    const sn = deck.slides[i].notes;
    plNotes.textContent = sn || "No notes on this slide";
    cur = i;
    L.setProgress(doc.id, { frac: deck.slides.length > 1 ? i / (deck.slides.length - 1) : 1, page: i + 1, mode: "slides" });
    kick();
  }
  function step(d) {
    if (!playing) return;
    if (atEnd) { if (d > 0) { stopPlay(); } else { atEnd = false; plNotes.style.visibility = ""; plEnd.classList.remove("on"); plStage.style.visibility = ""; plShow(pos, -1); } return; }
    if (d > 0 && curAnim && curAnim.remaining()) { clearTimeout(autoT); const ms = curAnim.next(); autoT = setTimeout(kick, ms); return; }
    if (d < 0 && curAnim && curAnim.done > 0) { curAnim.back(); return; }
    const np = pos + d;
    if (np >= order.length) {
      if (loopOn) { pos = 0; plShow(pos, 1); return; }
      atEnd = true; plNotes.style.visibility = "hidden"; plEnd.classList.add("on"); plStage.style.visibility = "hidden"; plProgFill.style.width = "100%"; clearTimeout(autoT); return;
    }
    if (np < 0) { say("This is the first slide"); return; }
    pos = np; plShow(pos, d, d < 0);
  }
  function startPlay() {
    if (!deck || playing) return;
    closeSheet(); closeMenu(); closeJump();
    order = deck.slides.filter((s) => !s.hidden).map((s) => s.index);
    if (!order.length) { say("All slides are hidden"); return; }
    pos = Math.max(0, order.findIndex((i) => i >= cur)); if (pos < 0) pos = 0;
    playing = true; atEnd = false; plNotes.style.visibility = ""; plEnd.classList.remove("on"); plStage.style.visibility = ""; plStage.innerHTML = "";
    label(); cLoop.classList.toggle("on", loopOn); cNotes.classList.toggle("on", plNotesOn); plNotes.classList.toggle("on", plNotesOn);
    play.classList.add("on");
    native((n) => { if (n.keepScreenOn) n.keepScreenOn(true); if (n.setFullscreen) n.setFullscreen(true, false); });
    try { if (play.requestFullscreen && !document.fullscreenElement) play.requestFullscreen().catch(() => {}); } catch (e) { /* ignore */ }
    plShow(pos, 0); ping();
  }
  function stopPlay() {
    if (!playing) return;
    playing = false; clearTimeout(autoT); clearTimeout(uiT); showTok++;
    play.classList.remove("on", "ui"); plStage.innerHTML = ""; laser.style.display = "none";
    native((n) => { if (n.keepScreenOn) n.keepScreenOn(false); if (n.setFullscreen) n.setFullscreen(false, false); });
    try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch (e) { /* ignore */ }
    try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) { /* ignore */ }
    landscape = false;
    zoom = 1; show(cur);
  }
  bPlay.onclick = startPlay;
  plX.onclick = (e) => { e.stopPropagation(); stopPlay(); };
  cTimer.onclick = (e) => { e.stopPropagation(); autoMs = AUTO_STEPS[(AUTO_STEPS.indexOf(autoMs) + 1) % AUTO_STEPS.length]; label(); kick(); ping(); };
  cLoop.onclick = (e) => { e.stopPropagation(); loopOn = !loopOn; cLoop.classList.toggle("on", loopOn); ping(); };
  cNotes.onclick = (e) => { e.stopPropagation(); plNotesOn = !plNotesOn; cNotes.classList.toggle("on", plNotesOn); plNotes.classList.toggle("on", plNotesOn); ping(); };
  cRot.onclick = (e) => {
    e.stopPropagation(); landscape = !landscape; ping();
    native((n) => { if (n.setFullscreen) n.setFullscreen(true, landscape); });
    try { if (screen.orientation && screen.orientation.lock) { if (landscape) screen.orientation.lock("landscape").catch(() => {}); else screen.orientation.unlock(); } } catch (e) { /* ignore */ }
  };
  plNotes.addEventListener("pointerdown", (e) => e.stopPropagation());
  plNotes.addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });

  // touch: tap left third = back, elsewhere = forward; swipe either way; press and hold = laser pointer
  let pt = null, holdT = 0, lasering = false;
  const moveLaser = (x, y) => { laser.style.left = x + "px"; laser.style.top = y + "px"; };
  on(play, "pointerdown", (e) => {
    if (!playing || e.target.closest(".pl-ui > *, .pl-notes")) return;
    pt = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false };
    clearTimeout(holdT);
    holdT = setTimeout(() => { if (pt && !pt.moved) { lasering = true; laser.style.display = "block"; moveLaser(pt.x, pt.y); } }, 420);
  });
  on(play, "pointermove", (e) => {
    if (!pt) return;
    if (Math.hypot(e.clientX - pt.x, e.clientY - pt.y) > 12) { pt.moved = true; if (!lasering) clearTimeout(holdT); }
    if (lasering) moveLaser(e.clientX, e.clientY);
  });
  const endPt = (e) => {
    if (!pt) return;
    clearTimeout(holdT);
    const dx = e.clientX - pt.x, dy = e.clientY - pt.y, p0 = pt, was = lasering;
    pt = null; lasering = false; laser.style.display = "none";
    if (was) return;
    if (!feed && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) { step(dx < 0 ? 1 : -1); ping(); return; }
    if (feed && Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx) * 1.3) { step(dy < 0 ? 1 : -1); ping(); return; }
    if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && Date.now() - p0.t < 450) {
      const w = play.clientWidth;
      if (atEnd) { step(1); return; }
      if (e.clientY < 70 || e.clientY > play.clientHeight - 80) { ping(); return; } // taps near the edges only bring the controls up
      step(p0.x < w * 0.3 ? -1 : 1); ping();
    }
  };
  on(play, "pointerup", endPt);
  on(play, "pointercancel", () => { pt = null; lasering = false; laser.style.display = "none"; clearTimeout(holdT); });
  on(play, "mousemove", () => { if (playing) ping(); });

  on(window, "keydown", (e) => {
    if (dead || e.target === fIn || e.target === jIn) return;
    if (playing) {
      const k = e.key;
      if (k === "ArrowRight" || k === "ArrowDown" || k === "PageDown" || k === " " || k === "Enter") { e.preventDefault(); step(1); ping(); }
      else if (k === "ArrowLeft" || k === "ArrowUp" || k === "PageUp" || k === "Backspace") { e.preventDefault(); step(-1); ping(); }
      else if (k === "Home") { e.preventDefault(); if (!atEnd) { pos = 0; plShow(pos, -1); } }
      else if (k === "End") { e.preventDefault(); if (!atEnd) { pos = order.length - 1; plShow(pos, 1); } }
      else if (k === "Escape") { e.preventDefault(); e.stopPropagation(); stopPlay(); }
      return;
    }
    if (!root.isConnected || !deck) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); go(cur + 1); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); go(cur - 1); }
    else if (e.key === "Home") { e.preventDefault(); go(0); }
    else if (e.key === "End") { e.preventDefault(); go(deck.slides.length - 1); }
  }, true);

  /* ------------------------------------------------------------ Back button */
  const prevBack = window.__back;
  const myBack = () => {
    if (playing) { stopPlay(); return true; }
    if (sheet.classList.contains("on")) { closeSheet(); return true; }
    if (menu.classList.contains("on")) { closeMenu(); return true; }
    if (jump.classList.contains("on")) { closeJump(); return true; }
    if (find.classList.contains("on")) { closeFind(); return true; }
    return prevBack ? prevBack() : false;
  };
  window.__back = myBack;
  cleanups.push(() => { if (window.__back === myBack) window.__back = prevBack; });

  bBack.onclick = () => { if (onBack) onBack(); };

  /* ------------------------------------------------------------ resize + open */
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { layout(); if (playing) { const w = plStage.lastChild; if (w) plFit(w); } }) : null;
  if (ro) { ro.observe(stage); ro.observe(play); cleanups.push(() => ro.disconnect()); }
  on(window, "resize", () => { layout(); if (playing) { const w = plStage.lastChild; if (w) plFit(w); } });

  (async () => {
    try {
      const blob = await L.getBlob(doc.id);
      if (!blob) throw new Error("The stored copy of this file is missing");
      const buf = await blob.arrayBuffer();
      deck = await loadDeck(buf, (f) => { loadFill.style.width = Math.round(f * 100) + "%"; });
      if (dead) { deck.dispose(); deck = null; return; }
      await loadMarks();
      const saved = doc.progress && doc.progress.mode === "slides" ? doc.progress.page - 1 : 0;
      const start = v && v.at && v.at.slide != null ? v.at.slide : saved;
      applyNotes();
      load.remove();
      await show(clamp(start || 0, 0, deck.slides.length - 1));
    } catch (e) {
      if (dead) return;
      console.warn("slides", e);
      loadFill.parentNode.remove();
      loadMsg.textContent = "This presentation couldn’t be displayed as slides. " + (e && e.message ? e.message : "");
      if (onPlain) { const b = mk("button", "", "Show text outline"); b.onclick = onPlain; load.appendChild(b); }
      const bb = mk("button", "", "Back"); bb.style.background = "rgba(255,255,255,.12)"; bb.onclick = () => { if (onBack) onBack(); }; load.appendChild(bb);
    }
  })();

  return {
    stop() {
      dead = true; token++;
      if (playing) { playing = false; native((n) => { if (n.keepScreenOn) n.keepScreenOn(false); if (n.setFullscreen) n.setFullscreen(false, false); }); try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch (e) { /* ignore */ } }
      clearTimeout(autoT); clearTimeout(uiT); clearTimeout(tstT); clearTimeout(holdT);
      if (io) io.disconnect();
      cleanups.forEach((f) => { try { f(); } catch (e) { /* ignore */ } });
      if (deck) deck.dispose();
    },
  };
}
