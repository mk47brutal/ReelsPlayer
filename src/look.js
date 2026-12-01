// Visual style: plain and native-looking, like a normal Android file manager or gallery.
//
// This file only adds CSS (plus the previous / next song buttons). It never changes how the app works.
//
// Rules to keep it that way:
//  - Neutral greys on black. No tinted surfaces, textures, gradients (except the shade behind text
//    over video), glows or blur.
//  - The phone's own font everywhere.
//  - Lists are flat rows with thin dividers. Corners are small and the same on every side.
//  - One accent colour (the user can change it). Red only for likes; file types have their usual colours.

const LOOK_CSS = `
:root{
  --ink:#121212;--ink2:#1e1e1e;--ink3:#2a2a2a;
  --text:#e8eaed;--dim:#9aa0a6;--rule:rgba(255,255,255,.1);
  --liked:#ff4d5e;
}
#music,#drawer,#gallery,#docsApp,#plsheet,#empty,#sheets{
  --card:var(--ink2);--card2:var(--ink3);--panel:var(--ink);--panel2:var(--ink3);
  --line:var(--rule);--mut:var(--dim);--bg:var(--ink);
}

/* ---------- buttons, toast, inputs ---------- */
body .btn:not(.ghost){background:var(--accent);color:#0b1220;font-weight:600;box-shadow:none;border-radius:8px}
body .btn.ghost{background:var(--ink3);color:var(--text);border-radius:8px}
body #toast{background:#323232;border:0;border-radius:8px;backdrop-filter:none;-webkit-backdrop-filter:none;color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.4)}
body #searchIn,body #speedSel,body #sleepSel,body #sortSel{background:var(--ink2);border:1px solid var(--rule);color:var(--text);border-radius:8px}
body #searchIn:focus,body #speedSel:focus,body #sleepSel:focus,body #sortSel:focus{border-color:var(--accent)}

/* ---------- video screen: colours only; sizes and positions come from main.js ---------- */
body #modebar{width:max-content}
body #modebar.tight{left:10px;transform:none}
body #stage.idle #modebar.tight{transform:translateY(-10px)}
body #info #vav{background:var(--ink3);color:#fff;border:1px solid rgba(255,255,255,.35);box-shadow:none}
body #stage:not(.music) #bar #seek::-webkit-slider-runnable-track{background:linear-gradient(to right,var(--accent) var(--p,0%),rgba(255,255,255,.25) var(--p,0%))}
body #stage:not(.music) #bar #seek::-webkit-slider-thumb{background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.5)}
body #stage:not(.music) #bar #playBtn,body #stage:not(.music) #bar #playBtn:hover{backdrop-filter:none;-webkit-backdrop-filter:none}
body #heartpop,body #rail #likeBtn.on{color:var(--liked)}
/* a tick as well as the colour shows that Random / Auto-next is on */
body #rail :is(#randBtn,#autoBtn).on small::after{content:" ✓";font-weight:700}
/* tap areas of at least 44px; most are invisible, so nothing looks different */
body :is(#modebar button,#muteBtn,#fsBtn,#bar .mnav,#closeDrawer,#gallery .gbtn,#docsApp .dx-ib,#docsApp .dx-chip,#docsApp .dx-sec button){position:relative}
body :is(#modebar button,#searchTop,#muteBtn,#fsBtn,#bar .mnav,#closeDrawer,#gallery .gbtn,#docsApp .dx-ib,#docsApp .dx-chip,#docsApp .dx-sec button)::before{content:"";position:absolute;left:50%;top:50%;width:max(100%,44px);height:max(100%,44px);transform:translate(-50%,-50%)}
/* these sit in scrolling or clipped rows, so they grow for real */
body #drawer #tabs .tab,body #docsApp .rr .rr-b,body #docsApp .dx-btn,body #docsApp .dx-sel,body #docsApp .dx-in,body #drawer #searchIn,body #drawer #sortSel{min-height:44px}
body #docsApp .rr .rr-b{min-width:44px}
body #docsApp .rr input[type=range]{height:44px}
/* no glow where there is no video behind the text (over video the shadows stay, so nothing vanishes) */
body #stage:is(.music,.photos,.nomedia) :is(#rail,#modebar button,#modebar button svg,#rail .rbtn,#rail .rbtn svg,#rail .rbtn small,#searchTop,#searchTop svg){text-shadow:none!important;filter:none!important}
/* a shade along the bottom (like the one behind the tabs) keeps the title readable over bright video */
body #stage:not(.music):not(.photos):not(.fs):not(.nomedia)::after{content:"";position:absolute;left:0;right:0;bottom:0;height:250px;background:linear-gradient(transparent,rgba(0,0,0,.55) 40%,rgba(0,0,0,.75));pointer-events:none;z-index:9;transition:opacity .35s ease}
body #stage.idle::after,body #stage.pip::after{opacity:0}
body #vtitle,body #vsub{text-shadow:0 1px 2px rgba(0,0,0,.95),0 0 8px rgba(0,0,0,.7)}
body #vsub{opacity:1;color:#e6e6e6}

/* ---------- music player ---------- */
body #music{background:var(--ink);color:var(--text)}
body #music::before{display:none}
/* a still, square cover in place of the spinning record */
body #music .disc{width:min(58vw,36vh,300px);border-radius:8px;background:var(--ink2);box-shadow:none;animation:none}
body #music .disc::after,body #music .disc .lbl::after,body #music .eq{display:none}
body #music .disc .lbl{inset:0;border-radius:8px;background:none;box-shadow:none;color:#6f747a;font-size:72px;font-weight:500}
body #music .disc .lbl span{top:0}
body #mTitle{font-weight:600;font-size:20px;line-height:1.3;color:var(--text);margin-top:28px}
body #mArtist{font-size:15px;color:var(--dim);opacity:1;margin-top:8px}
body #mAlbum{font-size:13px;letter-spacing:0;color:var(--dim);opacity:.8;margin-top:4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
body #mTitle,body #mArtist,body #mAlbum{max-width:min(60vw,420px);overflow-wrap:anywhere}

/* controls: previous / play / next */
body .mnav{display:none;flex:none;width:44px;height:44px;border-radius:50%;align-items:center;justify-content:center;color:var(--text)}
body #stage.music .mnav{display:flex}
body .mnav svg{width:22px;height:22px;fill:currentColor}
body .mnav:active{background:rgba(255,255,255,.12)}
body #stage.music #ctrl{gap:2px}
body #stage.music #time{flex:none;min-width:0;margin-left:4px;font-size:12px;white-space:nowrap;color:var(--dim)}
body #stage.music .mnav{width:40px}
body #stage.music #bar #muteBtn,body #stage.music #bar #fsBtn{flex:none;width:38px}
body #stage.music #seek::-webkit-slider-runnable-track{height:4px;background:linear-gradient(to right,var(--accent) var(--p,0%),rgba(255,255,255,.22) var(--p,0%))}
body #stage.music #seek::-webkit-slider-thumb{background:#fff;box-shadow:none}
body #stage.music #playBtn,body #stage.music #playBtn:hover{background:#fff;color:#121212;border:0;width:52px;height:52px;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}

/* ---------- Library drawer ---------- */
body #drawer{background:var(--ink);box-shadow:none;border-right:1px solid var(--rule)}
body .dsec{border-bottom-color:var(--rule)}
body .dhead h3{font-weight:600;font-size:20px;color:var(--text)}
body .dhead .mark{background:var(--ink3);color:var(--text);box-shadow:none;border-radius:8px}
body #closeDrawer{background:none;border:0}
body .tab{background:none;border:1px solid var(--rule);color:var(--text);border-radius:8px}
body .tab.active{background:var(--ink3);border-color:var(--accent);color:#fff}
body .item{border-radius:0}
body .item .av{border-radius:6px;background:var(--ink3);color:var(--dim);box-shadow:none}
body .item .nm{color:var(--text);font-weight:500}
body .item .fd,body .slbl,body .swrow small,body #clearHist,body .gempty{color:var(--dim)}
body .item.active{background:var(--ink2)}
body .item.active .nm{color:var(--accent)}
body .item .hrt,body .gt .hrt{color:var(--liked)}
body .item .pb{background:rgba(255,255,255,.14)}
body .item .pb i{background:var(--accent)}
body .swrow{border-bottom-color:var(--rule)}
body .sw{background:#4a4d51}
body .sw.on{background:var(--accent)}

/* ---------- Photos: an even grid, edge to edge ---------- */
body #gallery,body .ghead{background:var(--ink)}
body .ghead h2{font-weight:600;font-size:20px;letter-spacing:0;color:var(--text)}
body .gbtn{background:none;border:0;color:var(--text);border-radius:50%}
body #ggrid{gap:2px;padding:0 0 calc(20px + var(--bot))}
body #ggrid .gt{border-radius:0;background:var(--ink2);box-shadow:none;animation:none}

/* ---------- first-run / empty screen ---------- */
body #empty{background:var(--ink)!important}
body .elogo{background:var(--ink3);color:var(--text);border-radius:20px;box-shadow:none;animation:none}
body .etitle{font-size:24px;font-weight:600;letter-spacing:0;background:none;-webkit-text-fill-color:var(--text);color:var(--text)}
body #emptyText{color:var(--dim)}
body .esub{color:#7d8288}

/* ---------- playlist sheet and settings sheets ---------- */
body #plsheet{background:var(--ink2);border-radius:16px 16px 0 0}
body .plnew input{background:var(--ink3);color:var(--text)}
body .plrow .plchk{color:var(--accent)}
body #sheets .sheet{background:var(--ink2);border-top:0}
body .sheet h3{font-weight:600;letter-spacing:0}
body .sheet .grab{background:#55585c}

/* ---------- Docs: a plain file list ---------- */
body #docsApp{background:var(--ink);color:var(--text)}
#docsApp .dx-h{border-bottom-color:var(--rule)}
#docsApp .dx-h .ttl{font-weight:600;font-size:20px}
#docsApp .dx-ib{background:none!important;border:0;border-radius:50%}
#docsApp .dx-ib:active{background:var(--ink3)!important}
#docsApp .dx-body{padding-left:16px;padding-right:16px}
#docsApp .dx-search{background:var(--ink2);color:var(--text);border:1px solid transparent;border-radius:8px}
#docsApp .dx-search:focus{border-color:var(--accent)}
#docsApp .dx-sec{margin:20px 0 4px;font-size:13px;font-weight:600;text-transform:none;letter-spacing:0;color:var(--dim)}
#docsApp .dx-card{background:var(--ink2);border:0;border-radius:8px}
#docsApp .dx-row{background:none;border:0;border-bottom:1px solid var(--rule);border-radius:0;margin:0;padding:12px 0;gap:14px}
#docsApp .dx-card .dx-row:last-of-type{border-bottom:0}
#docsApp .dx-row:active{background:var(--ink2);filter:none}
#docsApp .dx-fmt{width:40px;height:40px;border-radius:6px;background:#5f6368;color:#fff;font-size:10px;font-weight:700;letter-spacing:0}
#docsApp .dx-fmt[data-f=pdf]{background:#b3362d}
#docsApp .dx-fmt[data-f=docx]{background:#2b579a}
#docsApp .dx-fmt[data-f=xlsx],#docsApp .dx-fmt[data-f=csv]{background:#1e7145}
#docsApp .dx-fmt[data-f=pptx]{background:#b7471f}
#docsApp .dx-fmt[data-f=epub]{background:#6a4c93}
#docsApp .dx-nm{font-size:14.5px;font-weight:500}
#docsApp .dx-sub{color:var(--dim)}
#docsApp .dx-snip,#docsApp .dx-why{color:#bdc1c6}
#docsApp .dx-badge{border-radius:4px;font-weight:600}
#docsApp .dx-grid{grid-template-columns:1fr;gap:0}
#docsApp .dx-cat{display:flex;justify-content:space-between;align-items:center;gap:12px;background:none;border:0;border-bottom:1px solid var(--rule);border-radius:0;padding:14px 0}
#docsApp .dx-cat b{font-weight:500}
#docsApp .dx-cat span{flex:none;color:var(--dim)}
#docsApp .dx-chip{background:none!important;border:1px solid var(--rule)!important;border-radius:8px;color:var(--text)}
#docsApp .dx-chip.on{background:var(--ink3)!important;border-color:var(--accent)!important}
#docsApp .dx-btn{background:var(--accent)!important;color:#0b1220;font-weight:600;border-radius:8px}
#docsApp .dx-btn.ghost{background:var(--ink3)!important;color:var(--text)}
#docsApp .dx-btn.danger{background:none!important;color:#ff8a80}
#docsApp .dx-sel,#docsApp .dx-in{background:var(--ink3);color:var(--text);border-radius:8px}
#docsApp .dx-empty{display:flex;flex-direction:column;align-items:center;gap:6px;color:var(--dim)}
#docsApp .dx-empty b{font-weight:600;font-size:17px;color:var(--text)}
#docsApp .dx-empty .dx-btn{margin-top:14px!important}
#docsApp .dx-rd{background:var(--ink)}
#docsApp .dx-toast,body .dx-toast{background:#323232;color:#fff;border:0;border-radius:8px}

/* a file this player can't play */
body #cantplay{position:absolute;z-index:30;left:50%;top:50%;translate:-50% -50%;width:min(320px,calc(100% - 40px));display:flex;flex-direction:column;gap:10px;padding:18px;background:#1c1c1f;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:14px;text-align:center}
body #cantplay b{font-size:16px}
body #cantplay span{font-size:13px;opacity:.75}
body #cantplay .btn{min-height:46px;margin:0;width:100%}
body #cantplay .btn.ghost{background:transparent;color:#fff;border:1px solid rgba(255,255,255,.22)}
`;


/* ---------- previous / next buttons ---------- */
const $id = (i) => document.getElementById(i);
const ICON_PREV = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M6 5h2.2v14H6zM20 5.2v13.6L9.2 12z'/></svg>";
const ICON_NEXT = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M15.8 5H18v14h-2.2zM4 5.2v13.6L14.8 12z'/></svg>";

function navButton(cls, label, svg, key) {
  const b = document.createElement("button");
  b.className = "cbtn mnav " + cls;
  b.setAttribute("aria-label", label);
  b.innerHTML = svg;
  // the app already moves between songs with the J / K keys, so reuse exactly that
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
}
