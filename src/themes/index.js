// Exclusive themes. Pure CSS + one attribute on <html>: nothing here touches playback, the <video>, or the queue.
// While "Default" is active no theme CSS exists in the page at all, so the original look is untouched.

const engine = "/* Shared theme engine. Only injected while a theme is active. \"@@\" = html[data-rp-theme] ; the whole file is scoped by that. */\n@@{--rp-font:inherit;--rp-head:var(--rp-font);--rp-r:8px;--rp-tt:none;--rp-ls:0;--rp-bw:1px;--rp-disc:8px;--onacc:#0b1220;--track:rgba(255,255,255,.22);--playbg:#fff;--playfg:#121212;--rp-shadow:none}\n@@ body{font-family:var(--rp-font);background:var(--ink);color:var(--text)}\n@@ body #music{background:var(--rp-music-bg,var(--ink));color:var(--text)}\n@@ body :is(.btn,.tab,#searchIn,#speedSel,#sleepSel,#sortSel,.item .av,.dhead .mark,.dx-btn,.dx-chip,.dx-sel,.dx-in,.dx-search,.dx-badge){border-radius:var(--rp-r)}\n@@ body .btn:not(.ghost),@@ body #docsApp .dx-btn{background:var(--accent)!important;color:var(--onacc)!important;border:var(--rp-bw) solid var(--accent);box-shadow:var(--rp-shadow)}\n@@ body .btn.ghost,@@ body #docsApp .dx-btn.ghost{background:var(--ink3)!important;color:var(--text)!important;border:var(--rp-bw) solid var(--rule)}\n@@ body #docsApp .dx-btn.danger{background:none!important;color:var(--liked)!important}\n@@ body :is(#searchIn,#speedSel,#sleepSel,#sortSel){background:var(--ink2);color:var(--text);border-color:var(--rule)}\n@@ body :is(h1,h2,h3,#mTitle,#vtitle,.etitle,.ghead h2,#docsApp .dx-h .ttl){font-family:var(--rp-head);text-transform:var(--rp-tt);letter-spacing:var(--rp-ls)}\n\n/* music screen */\n@@ body #mTitle{color:var(--text)}\n@@ body :is(#mArtist,#mAlbum){color:var(--dim);opacity:1}\n@@ body #music .disc{background:var(--ink2);border-radius:var(--rp-disc);border:var(--rp-bw) solid var(--rule);box-shadow:var(--rp-shadow)}\n@@ body #music .disc .lbl{color:var(--dim)}\n@@ body #stage:is(.music,.nomedia) #modebar button{color:var(--dim);text-shadow:none}\n@@ body #stage:is(.music,.nomedia) #modebar button.active{color:var(--text);box-shadow:inset 0 -2px 0 var(--accent)}\n@@ body #stage:is(.music,.nomedia) :is(#searchTop,#bar .cbtn:not(#playBtn),.mnav,#rail .rbtn){color:var(--text);text-shadow:none}\n@@ body #stage:is(.music,.nomedia) #rail .rbtn{background:transparent}\n@@ body #stage:is(.music,.nomedia) #rail .rbtn small{color:var(--dim);opacity:1}\n@@ body #stage.music #time{color:var(--dim)}\n@@ body #stage.music #seek::-webkit-slider-runnable-track{background:linear-gradient(to right,var(--accent) var(--p,0%),var(--track) var(--p,0%))}\n@@ body #stage.music #seek::-webkit-slider-thumb{background:var(--accent)}\n@@ body #stage.music #playBtn,@@ body #stage.music #playBtn:hover{background:var(--playbg);color:var(--playfg);border-radius:var(--rp-pr,50%);box-shadow:var(--rp-shadow)}\n@@ body #stage.music .mnav:active{background:var(--ink3)}\n@@ body #rail #likeBtn.on{color:var(--liked)}\n\n/* Library drawer: the highlighted song keeps full contrast (accent bar instead of coloured text) */\n@@ body #drawer{background:var(--rp-drawer-bg,var(--ink));color:var(--text);border-color:var(--rule);box-shadow:none}\n@@ body .dhead h3{color:var(--text)}\n@@ body #drawer .keys{color:var(--dim)}\n@@ body .dsec{border-bottom-color:var(--rule)}\n@@ body .tab{background:transparent;color:var(--text);border:var(--rp-bw) solid var(--rule)}\n@@ body .tab.active{background:var(--ink3);color:var(--text);border-color:var(--accent)}\n@@ body .item .nm{color:var(--text)}\n@@ body .item .fd{color:var(--dim)}\n@@ body .item .av{background:var(--ink3);color:var(--text)}\n@@ body .item.active{background:var(--ink3);box-shadow:inset 3px 0 0 var(--accent)}\n@@ body .item.active .nm{color:var(--text)}\n@@ body .item.active .fd{color:var(--dim)}\n@@ body .item .pb{background:var(--track)}\n@@ body .item .pb i{background:var(--accent)}\n@@ body .item .hrt,@@ body .gt .hrt{color:var(--liked)}\n@@ body :is(#gallery,.ghead,#empty,#docsApp,#docsApp .dx-rd){background:var(--ink)!important;color:var(--text)}\n@@ body :is(.gbtn,#closeDrawer){color:var(--text)}\n@@ body #emptyText,@@ body .gempty,@@ body #docsApp :is(.dx-sub,.dx-snip,.dx-why,.dx-empty,.dx-cat span){color:var(--dim)}\n@@ body #docsApp :is(.dx-search,.dx-in,.dx-sel,.dx-card){background:var(--ink2);color:var(--text)}\n@@ body #docsApp .dx-chip{color:var(--text);border-color:var(--rule)!important}\n@@ body #docsApp .dx-chip.on{background:var(--ink3)!important;border-color:var(--accent)!important}\n@@ body :is(#plsheet,#sheets .sheet){background:var(--ink2);color:var(--text)}\n@@ body .elogo{background:var(--ink3);color:var(--text)}\n@@ body .etitle{-webkit-text-fill-color:var(--text);color:var(--text)}\n@@ body .sw.on{background:var(--accent)}\n@@ body #stage:is(.music,.nomedia)::before{background:none}\n@@ body #stage:is(.music,.nomedia) :is(#rail .rbtn small,#modebar button){text-shadow:none}\n@@ body #stage.music #bar{background:linear-gradient(transparent,var(--ink) 58%)}\n@@ body :is(.toolsHead,.swrow,.swrow b,#drawer .dacts){color:var(--text)}\n@@ body :is(.slbl,.swrow small,#clearHist,.keys){color:var(--dim)}\n@@ body .sw{background:var(--track)}\n";
const chrome = "@@{--ink:#e9ecef;--ink2:#dde1e6;--ink3:#cfd5dc;--text:#14171a;--dim:#454c54;--rule:rgba(0,0,0,.16);--liked:#c2183a;--accent:#1f4e8c!important;--onacc:#fff;--track:rgba(0,0,0,.24);--playbg:#1b1f24;--playfg:#f4f6f8;--rp-font:\"Segoe UI\",system-ui,sans-serif;--rp-r:10px;--rp-music-bg:radial-gradient(120% 80% at 30% 0%,#fbfcfd,#d3d9df 70%);--rp-drawer-bg:linear-gradient(180deg,#f4f6f8,#d6dce2);--rp-shadow:0 2px 6px rgba(0,0,0,.25),inset 0 1px 0 rgba(255,255,255,.7)}\n&& #music .disc{background:linear-gradient(135deg,#fff,#aeb6bf 45%,#f1f3f5 60%,#8d96a0)}\n&& .btn.ghost{background:linear-gradient(#f6f8fa,#cfd5dc)!important}\n";
const archive = "@@{--ink:#f1e8d6;--ink2:#e8dcc3;--ink3:#dccdae;--text:#2b2118;--dim:#5a4a38;--rule:rgba(43,33,24,.28);--liked:#a3162a;--accent:#7a2e12!important;--onacc:#fff;--track:rgba(43,33,24,.26);--playbg:#2b2118;--playfg:#f1e8d6;--rp-font:Georgia,\"Times New Roman\",serif;--rp-r:2px;--rp-disc:2px;--rp-pr:2px;--rp-music-bg:repeating-linear-gradient(0deg,#f1e8d6 0 27px,#e6dac0 27px 28px)}\n&& :is(#mAlbum,.item .fd,.dx-sub){font-style:italic}\n&& .dhead{border-bottom:3px double var(--rule);padding-bottom:8px}\n&& #music .disc{border:6px double var(--rule)}\n";
const press = "@@{--ink:#fafafa;--ink2:#f0f0f0;--ink3:#e2e2e2;--text:#0a0a0a;--dim:#4a4a4a;--rule:rgba(0,0,0,.3);--liked:#c8102e;--accent:#c8102e!important;--onacc:#fff;--track:rgba(0,0,0,.25);--playbg:#0a0a0a;--playfg:#fafafa;--rp-font:\"Helvetica Neue\",Arial,sans-serif;--rp-head:Georgia,\"Times New Roman\",serif;--rp-r:0;--rp-disc:0;--rp-pr:0;--rp-ls:-.01em}\n&& :is(#mTitle,.dhead h3){font-weight:800;font-size:24px;border-bottom:4px solid var(--text);padding-bottom:6px}\n&& #music{border-top:6px solid var(--text)}\n&& :is(.dsec,.item){border-radius:0}\n&& .dhead{border-top:6px solid var(--text)}\n";
const terminal = "@@{--ink:#050805;--ink2:#0b130b;--ink3:#12200f;--text:#8cff8c;--dim:#4fbf4f;--rule:rgba(57,255,20,.3);--liked:#ff5f5f;--accent:#39ff14!important;--onacc:#021002;--track:rgba(57,255,20,.25);--playbg:#39ff14;--playfg:#021002;--rp-font:ui-monospace,\"Cascadia Mono\",Consolas,monospace;--rp-r:0;--rp-disc:0;--rp-pr:0}\n&& :is(#mTitle,#mArtist,.item .nm,.dhead h3){text-shadow:0 0 6px rgba(57,255,20,.45)}\n&& .dhead h3::before{content:\"> \"}\n&& #mTitle::after{content:\"_\";animation:rpBlink 1s steps(1) infinite}\n&& #music .disc{border:1px solid var(--accent)}\n@keyframes rpBlink{50%{opacity:0}}\n";
const flashback = "@@{--ink:#120a26;--ink2:#1c1038;--ink3:#2a1a52;--text:#f4eaff;--dim:#bfa8e8;--rule:rgba(255,62,165,.4);--liked:#ff3ea5;--accent:#ff3ea5!important;--onacc:#1a0630;--track:rgba(244,234,255,.28);--playbg:#35e6ff;--playfg:#120a26;--rp-font:\"Trebuchet MS\",system-ui,sans-serif;--rp-r:4px;--rp-tt:uppercase;--rp-ls:.08em;--rp-disc:4px;--rp-music-bg:repeating-linear-gradient(0deg,rgba(255,255,255,.04) 0 1px,transparent 1px 3px),linear-gradient(180deg,#120a26,#2a1050)}\n&& #music .disc{box-shadow:6px 6px 0 #35e6ff;border-color:#ff3ea5}\n&& .item.active{box-shadow:inset 3px 0 0 #35e6ff}\n&& #stage.music #modebar button.active{box-shadow:inset 0 -2px 0 #35e6ff}\n";
const eden = "@@{--ink:#0e1a14;--ink2:#15271e;--ink3:#1f3829;--text:#eaf7ee;--dim:#a9cdb5;--rule:rgba(126,224,160,.28);--liked:#ff8a7a;--accent:#7ee0a0!important;--onacc:#07210f;--track:rgba(234,247,238,.26);--playbg:#7ee0a0;--playfg:#07210f;--rp-font:system-ui,\"Segoe UI\",sans-serif;--rp-r:18px;--rp-disc:50%;--rp-music-bg:radial-gradient(90% 60% at 50% 0%,#24493a,#0e1a14 70%)}\n&& .dhead{border-bottom:1px dashed var(--rule)}\n&& .item{border-radius:16px;margin:2px 8px}\n&& #music .disc{border-style:dashed}\n";
const hardcut = "@@{--ink:#0d0d0d;--ink2:#161616;--ink3:#242424;--text:#fff;--dim:#d0d0d0;--rule:#fff;--liked:#ff2d2d;--accent:#ffe600!important;--onacc:#000;--track:rgba(255,255,255,.35);--playbg:#ffe600;--playfg:#000;--rp-font:\"Arial Black\",\"Helvetica Neue\",Arial,sans-serif;--rp-r:0;--rp-tt:uppercase;--rp-ls:.02em;--rp-bw:3px;--rp-disc:0;--rp-pr:0;--rp-shadow:4px 4px 0 #fff}\n&& :is(.item .nm,#mTitle,.dhead h3){font-weight:900}\n&& .item{border-bottom:2px solid #fff}\n&& #music .disc{border:3px solid #fff;box-shadow:8px 8px 0 #ffe600}\n";
const still = "@@{--ink:#f7f6f3;--ink2:#efede8;--ink3:#e4e1da;--text:#1d1d1b;--dim:#5d5b55;--rule:rgba(29,29,27,.22);--liked:#b3261e;--accent:#1d1d1b!important;--onacc:#f7f6f3;--track:rgba(29,29,27,.25);--playbg:#1d1d1b;--playfg:#f7f6f3;--rp-font:\"Helvetica Neue\",Arial,sans-serif;--rp-r:2px;--rp-disc:0;--rp-pr:2px}\n&& :is(#mTitle,.dhead h3,.ghead h2){font-weight:300;letter-spacing:.04em}\n&& #music .disc{border:0;background:var(--ink3)}\n&& #music{padding-inline:8vw}\n";
const dream = "@@{--ink:#170f2e;--ink2:#231847;--ink3:#33245f;--text:#fdf3ff;--dim:#d2bff0;--rule:rgba(201,167,255,.3);--liked:#ff9ad5;--accent:#c9a7ff!important;--onacc:#1a0b3a;--track:rgba(253,243,255,.28);--playbg:#fdf3ff;--playfg:#33245f;--rp-font:system-ui,\"Segoe UI\",sans-serif;--rp-r:16px;--rp-disc:28px;--rp-music-bg:linear-gradient(180deg,#1a1038 0%,#3b1f66 62%,#5a2a63 100%);--rp-shadow:0 0 18px rgba(201,167,255,.35)}\n&& #music::before{content:\"\";display:block!important;position:absolute;left:50%;bottom:-70px;width:220px;height:220px;margin-left:-110px;border-radius:50%;background:radial-gradient(circle,#ff9ad5,rgba(255,154,213,0) 70%);opacity:.5;pointer-events:none;z-index:0}\n&& #music .disc{box-shadow:0 0 30px rgba(201,167,255,.4)}\n";
const noir = "@@{--ink:#000;--ink2:#0f0f0f;--ink3:#1c1c1c;--text:#f2f2f2;--dim:#b5b5b5;--rule:rgba(255,255,255,.3);--liked:#e01b24;--accent:#f2f2f2!important;--onacc:#000;--track:rgba(255,255,255,.3);--playbg:#f2f2f2;--playfg:#000;--rp-font:Georgia,\"Times New Roman\",serif;--rp-r:0;--rp-disc:0;--rp-pr:0;--rp-ls:.02em}\n&& :is(#mTitle,.dhead h3){font-style:italic}\n&& :is(#music .disc,#ggrid .gt img,.item .av){filter:grayscale(1) contrast(1.1)}\n&& #music .disc{border:1px solid #f2f2f2}\n";
const tiktok = "@@{--ink:#000;--ink2:#121212;--ink3:#1f1f1f;--text:#fff;--dim:#c9c9cf;--rule:rgba(255,255,255,.18);--liked:#fe2c55;--accent:#25f4ee!important;--onacc:#000;--track:rgba(255,255,255,.3);--playbg:#fff;--playfg:#000;--rp-font:\"Proxima Nova\",\"Segoe UI\",system-ui,sans-serif;--rp-r:6px;--rp-disc:12px;--rp-shadow:2px 2px 0 #fe2c55,-2px -2px 0 #25f4ee}\n&& :is(#mTitle,.item .nm,.dhead h3){font-weight:800}\n&& #music .disc{border:0}\n&& .item.active{box-shadow:inset 3px 0 0 #fe2c55}\n&& #stage.music #modebar button.active{box-shadow:inset 0 -3px 0 #fe2c55}\n";
const insta = "@@{--ink:#fff;--ink2:#fafafa;--ink3:#efefef;--text:#262626;--dim:#5f5f5f;--rule:#dbdbdb;--liked:#ed4956;--accent:#0074cc!important;--onacc:#fff;--track:rgba(38,38,38,.25);--playbg:#262626;--playfg:#fff;--rp-font:-apple-system,\"Segoe UI\",Roboto,Helvetica,Arial,sans-serif;--rp-r:12px;--rp-disc:16px;--rp-music-bg:#fff}\n&& :is(#mTitle,.dhead h3){font-weight:600}\n&& #music .disc{border:0;box-shadow:0 0 0 3px #fff,0 0 0 6px #dd2a7b}\n&& .item .av{border-radius:50%;box-shadow:0 0 0 2px #fff,0 0 0 4px #dd2a7b}\n&& .item.active{box-shadow:inset 3px 0 0 #dd2a7b}\n";

// sw = [background, text, accent] for the preview card
export const THEMES = [
  { id: "default", name: "Default", tag: "The original dark look", sw: ["#121212", "#e8eaed", "#8ab4f8"] },
  { id: "tiktok", name: "TIKTOK", tag: "Black, pink and cyan", sw: ["#000000", "#ffffff", "#fe2c55"], css: tiktok, font: "Segoe UI,sans-serif" },
  { id: "insta", name: "INSTA", tag: "Clean white, gradient ring", sw: ["#ffffff", "#262626", "#dd2a7b"], css: insta, font: "Segoe UI,sans-serif" },
  { id: "chrome", name: "CHROME", tag: "Brushed silver, glossy", sw: ["#d3d9df", "#14171a", "#1f4e8c"], css: chrome, font: "Segoe UI,system-ui,sans-serif" },
  { id: "archive", name: "ARCHIVE", tag: "Library paper and ink", sw: ["#f1e8d6", "#2b2118", "#7a2e12"], css: archive, font: "Georgia,serif" },
  { id: "press", name: "PRESS", tag: "Newsprint and headlines", sw: ["#fafafa", "#0a0a0a", "#c8102e"], css: press, font: "Georgia,serif" },
  { id: "terminal", name: "TERMINAL", tag: "Green phosphor, monospace", sw: ["#050805", "#8cff8c", "#39ff14"], css: terminal, font: "ui-monospace,Consolas,monospace" },
  { id: "flashback", name: "FLASHBACK CLUB", tag: "Neon VHS night", sw: ["#120a26", "#f4eaff", "#ff3ea5"], css: flashback, font: "Trebuchet MS,sans-serif", upper: 1 },
  { id: "eden", name: "EDEN.exe", tag: "Soft garden, rounded", sw: ["#0e1a14", "#eaf7ee", "#7ee0a0"], css: eden },
  { id: "hardcut", name: "HARD CUT", tag: "Loud, flat, yellow", sw: ["#0d0d0d", "#ffffff", "#ffe600"], css: hardcut, font: "Arial Black,Arial,sans-serif", upper: 1 },
  { id: "still", name: "STILL", tag: "Quiet gallery white", sw: ["#f7f6f3", "#1d1d1b", "#1d1d1b"], css: still },
  { id: "dream", name: "DREAM SIGNAL", tag: "Dusk haze, soft glow", sw: ["#2b1a5c", "#fdf3ff", "#c9a7ff"], css: dream },
  { id: "noir", name: "NOIR 1926", tag: "Black and white cinema", sw: ["#000000", "#f2f2f2", "#f2f2f2"], css: noir, font: "Georgia,serif" },
];

const BASE_CSS = `
/* no grey glow / text shadow on text in videos, music, photos, docs */
body :is(#stage,#music,#gallery,#docsApp,#viewer,#drawer,#sheets,#plsheet) *{text-shadow:none!important}
body :is(#rail,#rail .rbtn,#searchTop,#pausehint,.gt .hrt,.tile .hrt,#modebar button){filter:none!important;text-shadow:none!important}

.themeRow{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;padding:12px 16px;text-align:left;color:var(--text,#e8eaed);background:none;border:0;border-bottom:1px solid var(--rule,rgba(255,255,255,.1))}
.themeRow b{display:block;font-size:14px}.themeRow small{display:block;margin-top:2px;font-size:12px;color:var(--dim,#9aa0a6)}
.themeRow .tdot{flex:none;width:22px;height:22px;border-radius:50%;border:1px solid var(--rule,rgba(255,255,255,.3))}
#themePicker{position:fixed;inset:0;z-index:400;display:none}#themePicker.show{display:block}
#themePicker .tp-bd{position:absolute;inset:0;background:rgba(0,0,0,.55)}
#themePicker .tp-sheet{position:absolute;left:0;right:0;bottom:0;max-height:82vh;overflow:auto;padding:14px 14px calc(18px + env(safe-area-inset-bottom,0px));background:var(--ink2,#1e1e1e);color:var(--text,#e8eaed);border-radius:16px 16px 0 0;box-shadow:0 -6px 30px rgba(0,0,0,.45)}
#themePicker h3{margin:2px 4px 12px;font-size:18px}
#themePicker .tp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
#themePicker .tp-card{padding:0;text-align:left;border:2px solid var(--rule,rgba(255,255,255,.15));border-radius:12px;overflow:hidden;background:var(--ink3,#2a2a2a);color:var(--text,#e8eaed)}
#themePicker .tp-card.on{border-color:var(--accent,#8ab4f8)}
#themePicker .tp-pv{height:62px;padding:10px;display:flex;flex-direction:column;justify-content:space-between}
#themePicker .tp-pv i{display:block;height:6px;width:60%;border-radius:3px}#themePicker .tp-pv b{font-size:15px;line-height:1.1;overflow-wrap:anywhere}
#themePicker .tp-meta{padding:8px 10px}#themePicker .tp-meta strong{display:block;font-size:13px}#themePicker .tp-meta small{display:block;font-size:11px;color:var(--dim,#9aa0a6);margin-top:2px}
`;

let cur = "default";
let settingsRef = null;
let saveRef = null;
const $ = (i) => document.getElementById(i);
const find = (id) => THEMES.find((t) => t.id === id) || THEMES[0];

function themeCss(t) {
  const sel = `html[data-rp-theme="${t.id}"]`;
  const scope = (s, bodyToo) => s.replaceAll("&& ", sel + " body ").replaceAll("@@", bodyToo ? sel : sel);
  return engine.replaceAll("@@", "html[data-rp-theme]") + "\n" + scope(t.css);
}

export function applyTheme(id) {
  const t = find(id);
  cur = t.id;
  const root = document.documentElement;
  let st = $("rpThemeCss");
  if (!t.css) {
    root.removeAttribute("data-rp-theme");
    if (st) st.remove();
  } else {
    if (!st) { st = document.createElement("style"); st.id = "rpThemeCss"; document.head.appendChild(st); }
    st.textContent = themeCss(t);
    root.setAttribute("data-rp-theme", t.id);
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t.sw[0]);
  const lbl = $("themeRowLabel");
  if (lbl) lbl.textContent = t.name;
  const dot = document.querySelector(".themeRow .tdot");
  if (dot) dot.style.background = `linear-gradient(135deg,${t.sw[0]} 50%,${t.sw[2]} 50%)`;
  document.querySelectorAll("#themePicker .tp-card").forEach((c) => c.classList.toggle("on", c.dataset.id === cur));
}

export const themePickerOpen = () => !!($("themePicker") && $("themePicker").classList.contains("show"));
export function closeThemePicker() { const p = $("themePicker"); if (p) p.classList.remove("show"); }
export function openThemePicker() { const p = $("themePicker"); if (p) { applyTheme(cur); p.classList.add("show"); } }

function build() {
  if (!$("rpThemeBase")) {
    const s = document.createElement("style");
    s.id = "rpThemeBase"; s.textContent = BASE_CSS; document.head.appendChild(s);
  }
  const drawer = $("drawer");
  if (drawer && !$("themeBtn")) {
    const row = document.createElement("div");
    row.className = "dsec"; row.style.padding = "0";
    row.innerHTML = `<button class="themeRow" id="themeBtn" aria-haspopup="dialog"><span><b>Theme</b><small id="themeRowLabel">Default</small></span><span class="tdot"></span></button>`;
    drawer.insertBefore(row, $("dlist"));
    $("themeBtn").onclick = openThemePicker;
  }
  if (!$("themePicker")) {
    const p = document.createElement("div");
    p.id = "themePicker"; p.setAttribute("role", "dialog"); p.setAttribute("aria-label", "Themes");
    p.innerHTML = `<div class="tp-bd"></div><div class="tp-sheet"><h3>Themes</h3><div class="tp-grid"></div></div>`;
    const grid = p.querySelector(".tp-grid");
    THEMES.forEach((t) => {
      const b = document.createElement("button");
      b.className = "tp-card"; b.dataset.id = t.id;
      b.innerHTML = `<div class="tp-pv" style="background:${t.sw[0]};color:${t.sw[1]};font-family:${t.font || "inherit"}"><b>${t.upper ? t.name.toUpperCase() : t.name}</b><i style="background:${t.sw[2]}"></i></div><div class="tp-meta"><strong>${t.name}</strong><small>${t.tag}</small></div>`;
      b.onclick = () => { applyTheme(t.id); if (settingsRef) { settingsRef.theme = t.id; saveRef(); } };
      grid.append(b);
    });
    p.querySelector(".tp-bd").onclick = closeThemePicker;
    document.body.appendChild(p);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && themePickerOpen()) { closeThemePicker(); e.stopPropagation(); } }, true);
  }
}

export function initThemes(settings, saveSettings) {
  settingsRef = settings; saveRef = saveSettings;
  const go = () => { build(); applyTheme(settings.theme || "default"); };
  if (document.body) go(); else document.addEventListener("DOMContentLoaded", go);
}
