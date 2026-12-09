// ReelPlay visual system.
// A restrained product UI inspired by Linear, Stripe, and Notion:
// strong type hierarchy, deliberate spacing, quiet surfaces, and clear controls.
// This layer is visual only; playback and library behavior stay untouched.

const LOOK_CSS = `
:root{
  --bg:#0b0c0f;
  --surface:#111318;
  --surface-2:#17191f;
  --surface-3:#1d2027;
  --text:#f5f7fa;
  --text-2:#c5c9d1;
  --muted:#8b919d;
  --line:rgba(255,255,255,.09);
  --line-strong:rgba(255,255,255,.15);
  --accent:#8b5cf6;
  --accent-soft:rgba(139,92,246,.14);
  --liked:#f43f5e;
  --radius:10px;
  --radius-sm:7px;
  --shadow:0 12px 32px rgba(0,0,0,.28);
  --font:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
}

html,body{
  font-family:var(--font)!important;
  background:var(--bg)!important;
  color:var(--text)!important;
  -webkit-font-smoothing:antialiased;
  text-rendering:optimizeLegibility;
}

/* Kill theme-specific decorative treatments. The product has one coherent visual language. */
html[data-theme],html[data-tone]{--accent:#8b5cf6!important}
html[data-theme] body,html[data-tone] body{font-family:var(--font)!important}
html[data-theme] *::before,html[data-theme] *::after,
html[data-tone] *::before,html[data-tone] *::after{
  background-image:none!important;
  text-shadow:none;
}

/* ---------- global surfaces ---------- */
body #music,body #drawer,body #gallery,body #docsApp,body #plsheet,body #empty,body #sheets{
  --card:var(--surface);
  --card2:var(--surface-2);
  --panel:var(--bg);
  --panel2:var(--surface-2);
  --mut:var(--muted);
}

body button,body input,body select{
  font-family:var(--font)!important;
}

body button{
  border-radius:var(--radius-sm);
  transition:background-color .14s ease,border-color .14s ease,color .14s ease,opacity .14s ease,transform .14s ease;
}

body button:hover{filter:none}
body button:active{transform:translateY(1px)}

body .btn:not(.ghost){
  background:var(--accent);
  color:#fff;
  border:1px solid transparent;
  box-shadow:none;
  font-weight:600;
  border-radius:var(--radius-sm);
}
body .btn:not(.ghost):hover{background:#7c4fe0}
body .btn.ghost{
  background:var(--surface-2);
  color:var(--text-2);
  border:1px solid var(--line);
  box-shadow:none;
}
body .btn.ghost:hover{background:var(--surface-3);border-color:var(--line-strong);color:var(--text)}

body #toast{
  background:#181a20;
  color:var(--text);
  border:1px solid var(--line-strong);
  border-radius:var(--radius-sm);
  box-shadow:var(--shadow);
  backdrop-filter:none;
  -webkit-backdrop-filter:none;
  font-size:13px;
  font-weight:500;
}

body #searchIn,body #speedSel,body #sleepSel,body #sortSel{
  background:var(--surface-2)!important;
  color:var(--text)!important;
  border:1px solid var(--line)!important;
  border-radius:var(--radius-sm)!important;
  box-shadow:none!important;
}
body #searchIn:focus,body #speedSel:focus,body #sleepSel:focus,body #sortSel:focus{
  outline:none;
  border-color:rgba(139,92,246,.7)!important;
  box-shadow:0 0 0 3px var(--accent-soft)!important;
}

/* ---------- player ---------- */
body #modebar{
  width:max-content;
  gap:12px;
}
body #modebar.tight{left:16px;transform:none}
body #stage.idle #modebar.tight{transform:translateY(-8px)}

body #info #vav{
  background:rgba(17,19,24,.86);
  color:var(--text);
  border:1px solid var(--line-strong);
  box-shadow:none;
  border-radius:var(--radius-sm);
}

body #stage:not(.music) #bar #seek::-webkit-slider-runnable-track{
  background:linear-gradient(to right,var(--accent) var(--p,0%),rgba(255,255,255,.22) var(--p,0%));
}
body #stage:not(.music) #bar #seek::-webkit-slider-thumb{
  background:#fff;
  box-shadow:0 1px 4px rgba(0,0,0,.45);
}

body #stage:not(.music) #bar #playBtn{
  background:var(--text);
  color:#111318;
  border:0;
  box-shadow:none;
  backdrop-filter:none;
  -webkit-backdrop-filter:none;
}
body #stage:not(.music) #bar #playBtn:hover{background:#fff}

body #heartpop,body #rail #likeBtn.on{color:var(--liked)}
body #rail :is(#randBtn,#autoBtn).on small::after{content:" ✓";font-weight:700;color:var(--accent)}

body :is(#modebar button,#muteBtn,#fsBtn,#bar .mnav,#closeDrawer,#gallery .gbtn,#docsApp .dx-ib,#docsApp .dx-chip,#docsApp .dx-sec button){position:relative}
body :is(#modebar button,#searchTop,#muteBtn,#fsBtn,#bar .mnav,#closeDrawer,#gallery .gbtn,#docsApp .dx-ib,#docsApp .dx-chip,#docsApp .dx-sec button)::before{
  content:"";position:absolute;left:50%;top:50%;width:max(100%,44px);height:max(100%,44px);transform:translate(-50%,-50%);
}
body #drawer #tabs .tab,body #docsApp .rr .rr-b,body #docsApp .dx-btn,body #docsApp .dx-sel,body #docsApp .dx-in,body #drawer #searchIn,body #drawer #sortSel{min-height:44px}
body #docsApp .rr .rr-b{min-width:44px}
body #docsApp .rr input[type=range]{height:44px}

body #stage:is(.music,.photos,.nomedia) :is(#rail,#modebar button,#modebar button svg,#rail .rbtn,#rail .rbtn svg,#rail .rbtn small,#searchTop,#searchTop svg){
  text-shadow:none!important;
  filter:none!important;
}

/* Keep only the minimum contrast layer needed for controls over video. */
body #stage:not(.music):not(.photos):not(.fs):not(.nomedia)::after{
  content:"";
  position:absolute;
  left:0;right:0;bottom:0;height:220px;
  background:linear-gradient(transparent,rgba(0,0,0,.72));
  pointer-events:none;
  z-index:9;
  transition:opacity .2s ease;
}
body #stage.idle::after,body #stage.pip::after{opacity:0}
body #vtitle{font-size:15px;font-weight:600;letter-spacing:-.01em}
body #vsub{font-size:12px;color:#d2d5db;opacity:.8}
body #vtitle,body #vsub{text-shadow:0 1px 3px rgba(0,0,0,.9)}

/* ---------- music ---------- */
body #music{
  background:var(--bg);
  color:var(--text);
}
body #music::before{display:none}
body #music .disc{width:min(58vw,36vh,320px)}
body #music .disc .lbl{color:#fff;text-shadow:0 2px 10px rgba(0,0,0,.35)}
body #mTitle{
  font-size:20px;
  line-height:1.3;
  font-weight:650;
  letter-spacing:-.02em;
  color:var(--text);
  margin-top:24px;
}
body #mArtist{font-size:14px;color:var(--text-2);opacity:1;margin-top:7px}
body #mAlbum{font-size:12px;color:var(--muted);opacity:1;margin-top:4px}
body #mTitle,body #mArtist,body #mAlbum{
  max-width:min(62vw,440px);
  overflow-wrap:anywhere;
}

body .mnav{
  display:none;
  flex:none;
  width:44px;height:44px;
  border-radius:var(--radius-sm);
  align-items:center;justify-content:center;
  color:var(--text-2);
}
body #stage.music .mnav{display:flex}
body .mnav:hover{background:var(--surface-2);color:var(--text)}
body .mnav svg{width:20px;height:20px;fill:currentColor}
body #stage.music #ctrl{gap:6px}
body #stage.music #time{font-size:12px;color:var(--muted);white-space:nowrap}
body #stage.music #bar #muteBtn,body #stage.music #bar #fsBtn{width:38px}
body #stage.music #seek::-webkit-slider-runnable-track{
  height:4px;
  background:linear-gradient(to right,var(--accent) var(--p,0%),rgba(255,255,255,.16) var(--p,0%));
}
body #stage.music #seek::-webkit-slider-thumb{background:#fff;box-shadow:none}
body #stage.music #playBtn{
  width:50px;height:50px;
  background:var(--text);
  color:#111318;
  border:0;
  box-shadow:none;
  backdrop-filter:none;
}

/* ---------- library / sidebar ---------- */
body #drawer{
  background:var(--bg);
  border-right:1px solid var(--line);
  box-shadow:18px 0 40px rgba(0,0,0,.18);
}
body .dsec{
  padding:16px;
  border-bottom:1px solid var(--line);
}
body .dhead h3{
  font-size:19px;
  font-weight:650;
  letter-spacing:-.02em;
  color:var(--text);
}
body .dhead .mark{
  background:var(--surface-2);
  color:var(--text-2);
  box-shadow:none;
  border:1px solid var(--line);
  border-radius:var(--radius-sm);
}
body #closeDrawer{background:transparent;border:0;color:var(--muted)}
body #closeDrawer:hover{background:var(--surface-2);color:var(--text)}

body .tab{
  background:transparent;
  border:1px solid transparent;
  color:var(--muted);
  border-radius:var(--radius-sm);
  font-weight:550;
}
body .tab:hover{background:var(--surface-2);color:var(--text)}
body .tab.active{
  background:var(--accent-soft);
  border-color:rgba(139,92,246,.25);
  color:#ddd3ff;
}

body .item{
  border-radius:var(--radius-sm);
  margin:2px 8px;
  padding:10px;
}
body .item:hover{background:var(--surface)}
body .item .av{
  border-radius:var(--radius-sm);
  background:var(--surface-2);
  color:var(--muted);
  box-shadow:none;
  border:1px solid var(--line);
}
body .item .nm{
  color:var(--text);
  font-weight:520;
  font-size:13px;
}
body .item .fd,body .slbl,body .swrow small,body #clearHist,body .gempty{color:var(--muted)}
body .item.active{
  background:var(--surface-2);
  outline:1px solid var(--line);
}
body .item.active .nm{color:#e8e0ff}
body .item .hrt,body .gt .hrt{color:var(--liked)}
body .item .pb{background:rgba(255,255,255,.1)}
body .item .pb i{background:var(--accent)}
body .swrow{border-bottom:1px solid var(--line);padding:12px 0}
body .sw{background:#3a3e47}
body .sw.on{background:var(--accent)}

/* ---------- photos ---------- */
body #gallery,body .ghead{background:var(--bg)}
body .ghead{
  border-bottom:1px solid var(--line);
}
body .ghead h2{
  font-size:19px;
  font-weight:650;
  letter-spacing:-.02em;
  color:var(--text);
}
body .gbtn{
  background:transparent;
  border:0;
  color:var(--text-2);
  border-radius:var(--radius-sm);
}
body .gbtn:hover{background:var(--surface-2);color:var(--text)}
body #ggrid{gap:4px;padding:8px 8px calc(20px + var(--bot))}
body #ggrid .gt{
  border-radius:var(--radius-sm);
  background:var(--surface);
  box-shadow:none;
  animation:none;
  overflow:hidden;
}

/* ---------- empty state ---------- */
body #empty{background:var(--bg)!important}
body .elogo{
  background:var(--surface-2);
  color:var(--text);
  border:1px solid var(--line);
  border-radius:var(--radius);
  box-shadow:none;
  animation:none;
}
body .etitle{
  font-size:23px;
  font-weight:650;
  letter-spacing:-.02em;
  background:none;
  -webkit-text-fill-color:var(--text);
  color:var(--text);
}
body #emptyText{color:var(--text-2)}
body .esub{color:var(--muted)}

/* ---------- sheets / dialogs ---------- */
body #plsheet{
  background:var(--surface);
  border:1px solid var(--line);
  border-radius:14px 14px 0 0;
  box-shadow:0 -18px 50px rgba(0,0,0,.3);
}
body .plnew input{
  background:var(--surface-2);
  color:var(--text);
  border:1px solid var(--line);
  border-radius:var(--radius-sm);
}
body .plrow .plchk{color:var(--accent)}
body #sheets .sheet{
  background:var(--surface);
  border-top:1px solid var(--line);
}
body .sheet h3{font-weight:650;letter-spacing:-.01em}
body .sheet .grab{background:#555b66}

/* ---------- documents ---------- */
body #docsApp{background:var(--bg);color:var(--text)}
#docsApp .dx-h{border-bottom:1px solid var(--line)}
#docsApp .dx-h .ttl{font-weight:650;font-size:19px;letter-spacing:-.02em}
#docsApp .dx-ib{background:transparent!important;border:0;border-radius:var(--radius-sm)}
#docsApp .dx-ib:hover{background:var(--surface-2)!important}
#docsApp .dx-body{padding-left:20px;padding-right:20px}
#docsApp .dx-search{
  background:var(--surface)!important;
  color:var(--text)!important;
  border:1px solid var(--line)!important;
  border-radius:var(--radius-sm);
}
#docsApp .dx-search:focus{border-color:rgba(139,92,246,.7)!important}
#docsApp .dx-sec{
  margin:22px 0 6px;
  font-size:12px;
  font-weight:600;
  text-transform:none;
  letter-spacing:.01em;
  color:var(--muted);
}
#docsApp .dx-card{
  background:var(--surface);
  border:1px solid var(--line);
  border-radius:var(--radius);
}
#docsApp .dx-row{
  background:transparent;
  border:0;
  border-bottom:1px solid var(--line);
  border-radius:0;
  margin:0;
  padding:14px 0;
  gap:14px;
}
#docsApp .dx-card .dx-row:last-of-type{border-bottom:0}
#docsApp .dx-row:hover{background:var(--surface-2);filter:none}
#docsApp .dx-fmt{
  width:40px;height:40px;
  border-radius:var(--radius-sm);
  background:#343943;
  color:#fff;
  font-size:10px;
  font-weight:700;
  letter-spacing:.01em;
}
#docsApp .dx-nm{font-size:14px;font-weight:550}
#docsApp .dx-sub{color:var(--muted)}
#docsApp .dx-snip,#docsApp .dx-why{color:var(--text-2)}
#docsApp .dx-badge{border-radius:5px;font-weight:600}
#docsApp .dx-grid{grid-template-columns:1fr;gap:0}
#docsApp .dx-cat{
  display:flex;
  justify-content:space-between;
  align-items:center;
  gap:12px;
  background:transparent;
  border:0;
  border-bottom:1px solid var(--line);
  border-radius:0;
  padding:14px 0;
}
#docsApp .dx-cat b{font-weight:550}
#docsApp .dx-cat span{flex:none;color:var(--muted)}
#docsApp .dx-chip{
  background:transparent!important;
  border:1px solid var(--line)!important;
  border-radius:var(--radius-sm);
  color:var(--text-2);
}
#docsApp .dx-chip:hover{background:var(--surface-2)!important}
#docsApp .dx-chip.on{
  background:var(--accent-soft)!important;
  border-color:rgba(139,92,246,.28)!important;
  color:#ddd3ff;
}
#docsApp .dx-btn{
  background:var(--accent)!important;
  color:#fff;
  font-weight:600;
  border-radius:var(--radius-sm);
  box-shadow:none;
}
#docsApp .dx-btn.ghost{
  background:var(--surface-2)!important;
  color:var(--text-2);
  border:1px solid var(--line);
}
#docsApp .dx-btn.danger{background:transparent!important;color:#fb7185}
#docsApp .dx-sel,#docsApp .dx-in{
  background:var(--surface-2);
  color:var(--text);
  border:1px solid var(--line);
  border-radius:var(--radius-sm);
}
#docsApp .dx-empty{display:flex;flex-direction:column;align-items:center;gap:6px;color:var(--muted)}
#docsApp .dx-empty b{font-weight:650;font-size:17px;color:var(--text)}
#docsApp .dx-empty .dx-btn{margin-top:14px!important}
#docsApp .dx-rd{background:var(--bg)}
#docsApp .dx-toast,body .dx-toast{
  background:#181a20;
  color:var(--text);
  border:1px solid var(--line-strong);
  border-radius:var(--radius-sm);
}

/* ---------- playback error ---------- */
body #cantplay{
  position:absolute;
  z-index:30;
  left:50%;top:50%;
  translate:-50% -50%;
  width:min(340px,calc(100% - 40px));
  display:flex;
  flex-direction:column;
  gap:12px;
  padding:20px;
  background:var(--surface);
  color:var(--text);
  border:1px solid var(--line-strong);
  border-radius:var(--radius);
  box-shadow:var(--shadow);
  text-align:center;
}
body #cantplay b{font-size:16px}
body #cantplay span{font-size:13px;color:var(--muted)}
body #cantplay .btn{min-height:44px;margin:0;width:100%}
body #cantplay .btn.ghost{background:transparent;color:var(--text);border:1px solid var(--line)}
/* ---------- review fixes ---------- */
/* music bar: the play button stays a circle; songs have no full-screen button */
body #stage.music #bar #playBtn{flex:none;width:50px;height:50px;border-radius:50%;padding:0}
body #stage.music #bar #fsBtn{display:none}
body #music .mextra{color:rgba(255,255,255,.74)}
body #music .mextra.on{color:#fff}
/* touch screens: the side buttons and title stay while the bottom bar fades */
.android body #stage.idle #rail,.android body #stage.idle #info{opacity:1!important;transform:none!important}
/* short screens (phone sideways, small windows): side buttons in one row above the seek bar */
@media (max-height:560px){
  body #rail{flex-direction:row!important;top:auto!important;bottom:calc(78px + var(--bot,0px))!important;right:10px!important;gap:2px!important;align-items:center}
  body #rail .rbtn{width:46px!important}
  body #rail .rbtn svg,body #rail #likeBtn svg{width:24px!important;height:24px!important}
  body #rail .rbtn small{display:none!important}
  body #info{right:auto!important;max-width:max(40%,calc(100% - 360px));bottom:calc(84px + var(--bot,0px))!important}
}
/* library menu: the list keeps its room when "Playback & tools" is open; the menu scrolls instead */
body #drawer{overflow-y:auto;overscroll-behavior:contain}
body #drawer #dlist{flex:1 0 46vh;min-height:46vh}
body #drawer .tabs{-webkit-mask-image:linear-gradient(to right,#000 82%,transparent);mask-image:linear-gradient(to right,#000 82%,transparent)}
body #drawer #themeBtn,body #drawer #motionBtn{width:auto;box-sizing:border-box;margin:8px 16px 0;border:1px solid var(--line);border-radius:var(--radius)}
body #drawer #motionBtn{margin-bottom:8px}
/* documents: one palette (light or dark, following the phone), no dark boxes on a light page */
html body #docsApp{
  --mi-fill:#ececef;--mi-icon:#36383d;
  --bg:var(--mi-bg);--surface:var(--mi-surface);--surface-2:var(--mi-fill);--surface-3:var(--mi-fill);
  --text:var(--mi-text);--text-2:var(--mi-icon);--muted:var(--mi-muted);--line:var(--mi-line);--line-strong:var(--mi-line);
  --card:var(--mi-surface);--card2:var(--mi-fill);--mut:var(--mi-muted);--panel:var(--mi-bg);--panel2:var(--mi-fill);
  --accent:var(--mi-blue);--accent-soft:color-mix(in srgb,var(--mi-blue) 12%,transparent);
}
@media (prefers-color-scheme:dark){
  html body #docsApp{--mi-bg:#0b0c0f;--mi-surface:#111318;--mi-fill:#1d2027;--mi-line:rgba(255,255,255,.09);--mi-text:#f5f7fa;--mi-muted:#8b919d;--mi-icon:#c5c9d1;--mi-blue:#5b9bff}
}
html body #docsApp .dx-search{background:var(--mi-fill)!important;border-color:transparent!important;color:var(--mi-text)!important}
html body #docsApp .dx-search:focus{border-color:var(--mi-blue)!important}
html body #docsApp .dx-chip{border:0!important;border-radius:0;background:transparent!important;color:var(--mi-muted)!important}
html body #docsApp .dx-chip.on{background:transparent!important;color:var(--mi-blue)!important}
`;

const $id = (i) => document.getElementById(i);
const ICON_PREV = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M6 5h2.2v14H6zM20 5.2v13.6L9.2 12z'/></svg>";
const ICON_NEXT = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M15.8 5H18v14h-2.2zM4 5.2v13.6L14.8 12z'/></svg>";

function navButton(cls, label, svg, key) {
  const b = document.createElement("button");
  b.className = "cbtn mnav " + cls;
  b.setAttribute("aria-label", label);
  b.innerHTML = svg;
  b.addEventListener("click", () => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  return b;
}

function buildMusicExtras() {
  const play = $id("playBtn");
  if (!$id("music") || !play || !play.parentNode || play.parentNode.querySelector(".mnav")) return;
  play.parentNode.insertBefore(navButton("mprev", "Previous song", ICON_PREV, "k"), play);
  play.parentNode.insertBefore(navButton("mnext", "Next song", ICON_NEXT, "j"), play.nextSibling);
}

export function applyLook() {
  if (document.getElementById("lookCss")) return;
  const s = document.createElement("style");
  s.id = "lookCss";
  s.textContent = LOOK_CSS;
  document.head.appendChild(s);
  buildMusicExtras();

  // Themes are loaded by main.js after this module. Re-append once after startup so
  // the product system always wins over decorative theme CSS without changing behavior.
  const reinforce = () => {
    if (s.parentNode) document.head.appendChild(s);
  };
  if (typeof queueMicrotask === "function") queueMicrotask(reinforce);
  setTimeout(reinforce, 0);
}
